#!/usr/bin/env bash
# ============================================
# 拾绘 Inkglean · 服务器运维菜单
# 用法：sudo bash scripts/menu.sh          （交互菜单）
#       bash scripts/menu.sh status        （非交互，给脚本/监控用）
# ============================================
# 定位：本脚本**不重新发明任何操作**，只做「菜单 + 二次确认 + 调已有脚本」。
#   更新      -> scripts/update.sh
#   备份      -> scripts/server-backup.sh
#   校验备份  -> server/scripts/verify-backup.mjs
#   恢复      -> server/scripts/restore-db.ts
#   开 swap   -> scripts/server-swap.sh
# 每个动作都保留原脚本的完整输出，本脚本不吞日志、不掩盖失败。
#
# 纪律：
#   - 破坏性操作（恢复数据库、删备份、重置容器）一律二次确认，必须逐字输入 yes
#   - 任何失败原样透出退出码，不假装成功
#   - 无参数且非终端时直接拒绝，避免被 cron/CI 误触发
set -uo pipefail

cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)" || { echo "无法定位项目根目录"; exit 1; }
ROOT=$(pwd)

# ─── 颜色（非终端自动关闭；尊重 NO_COLOR）───
C_RED=''; C_GRN=''; C_YEL=''; C_CYA=''; C_GRY=''; C_BLD=''; C_OFF=''
# 用 ANSI 转义而非 tput：实测 tput 在某些 TERM（如 xterm-256color 走 ncurses）下会输出
# "ESC(B" 这类字符集切换序列，按行渲染时残留在行尾变成可见的 "(B"。ANSI 序列更可控。
if [ -t 1 ] && [ "${TERM:-dumb}" != "dumb" ] && [ -z "${NO_COLOR:-}" ]; then
  C_RED=$'\033[31m'
  C_GRN=$'\033[32m'
  C_YEL=$'\033[33m'
  C_CYA=$'\033[36m'
  C_GRY=$'\033[90m'
  C_BLD=$'\033[1m'
  C_OFF=$'\033[0m'
fi

ok()   { printf '  %s✓%s %s\n' "$C_GRN" "$C_OFF" "$1"; }
warn() { printf '  %s!%s %s\n' "$C_YEL" "$C_OFF" "$1"; }
bad()  { printf '  %sx%s %s\n' "$C_RED" "$C_OFF" "$1"; }
info() { printf '  %s·%s %s\n' "$C_GRY" "$C_OFF" "$1"; }
title() { printf '\n%s%s== %s ==%s\n' "$C_CYA" "$C_BLD" "$1" "$C_OFF"; }
sep()  { printf '%s--------------------------------------------%s\n' "$C_CYA" "$C_OFF"; }
item() { printf '  %s%s)%s %s\n' "$C_CYA" "$1" "$C_OFF" "$2"; }
item_danger() { printf '  %s%s)%s %s%s%s\n' "$C_RED" "$1" "$C_OFF" "$C_RED" "$2" "$C_OFF"; }

need_root() {
  [ "$(id -u)" = "0" ] && return 0
  # 仅测试钩子：开发机（Windows/非 root）验证菜单渲染时用。生产环境不要设这个变量。
  # 之所以敢留：本脚本所有写操作都靠 docker compose，非 root 本来就调不动，钩子不放大权限。
  [ "${INKGLEAN_MENU_ALLOW_NONROOT:-}" = "1" ] && return 0
  bad "需要 root：请用 sudo bash scripts/menu.sh"
  exit 1
}
# docker 可用性判据的**单一事实源**。
# 为什么不能只判 PATH：WSL 实测 docker 二进制在 /mnt/c/... 但执行报
# "The command docker could not be found in this WSL 2 distro"，且把该错误打到 stdout。
# 曾经两处判据不一致，导致状态栏说「docker 不可用」而自检说「docker 可用」。
has_docker() {
  command -v docker >/dev/null 2>&1 && docker version >/dev/null 2>&1
}

need_docker() {
  has_docker && return 0
  bad "docker 不可用：请确认 docker 已安装且当前用户能连上 daemon"
  return 1
}

# 危险操作二次确认：必须逐字输入 yes
confirm_danger() {
  printf '\n  %s! 危险操作：%s%s\n' "$C_RED" "$1" "$C_OFF"
  printf '  %s%s%s\n' "$C_YEL" "$2" "$C_OFF"
  printf '  确认请输入 %syes%s（其它任意输入取消）：' "$C_BLD" "$C_OFF"
  local ans
  read -r ans
  [ "$ans" = "yes" ]
}

# ─── 状态采集（纯只读）───
collect_status() {
  local cid state health
  # 先确认 docker 本身可用：不可用时下面每一句都会把 docker 的报错当数据吞进状态栏
  # （WSL 实测：会显示成「迁移 vThe command 'docker' could not be found...」）
  # 判据统一走 has_docker()（见其定义处的说明）
  if ! has_docker; then
    STATUS_STATE="docker 不可用"; STATUS_HEALTH="-"; STATUS_DB="?"
    STATUS_IMG="-"; STATUS_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "?")
    STATUS_MEM=$(awk '/MemTotal/ {printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 0)
    STATUS_SWAP=$(awk '/SwapTotal/ {printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 0)
    STATUS_NO_DOCKER=1
    return 0
  fi
  STATUS_NO_DOCKER=0
  cid=$(docker compose ps -q web 2>/dev/null | head -1 || true)
  if [ -n "$cid" ]; then
    state=$(docker inspect --format '{{.State.Status}}' "$cid" 2>/dev/null || echo unknown)
    health=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$cid" 2>/dev/null || echo unknown)
  else
    state="未创建"; health="-"
  fi
  STATUS_STATE=$state
  STATUS_HEALTH=$health
  STATUS_MEM=$(awk '/MemTotal/ {printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 0)
  STATUS_SWAP=$(awk '/SwapTotal/ {printf "%d", $2/1024}' /proc/meminfo 2>/dev/null || echo 0)
  # 注意：这里必须显式传 readonly 并把结果 echo 出来。实测过「链式调用直接当表达式」的写法
  # 在容器里会不报错地返回空（better-sqlite3 打开失败时的行为），导致状态栏显示 v 后面空一格。
  STATUS_DB=$(docker compose exec -T -w /app/server web node -e \
    "const D=require('better-sqlite3');const db=new D('/app/data/commission.db',{readonly:true});process.stdout.write(String(db.prepare('SELECT MAX(version) v FROM schema_migrations').get().v))" \
    2>/dev/null | tr -d '\r\n')
  if [ -z "$STATUS_DB" ]; then STATUS_DB="?"; fi
  STATUS_COMMIT=$(git rev-parse --short HEAD 2>/dev/null || echo "?")
  STATUS_IMG=$(docker inspect --format '{{.Config.Image}}' "$cid" 2>/dev/null || echo "-")
}

# ─── 菜单动作 ───

act_status() {
  title "当前状态"
  collect_status
  sep
  if [ "${STATUS_NO_DOCKER:-0}" = "1" ]; then
    warn "docker 不可用：容器/数据库状态读不到（其余信息仍准确）"
  fi
  printf '  代码版本   %s%s%s\n' "$C_BLD" "$STATUS_COMMIT" "$C_OFF"
  printf '  运行镜像   %s\n' "$STATUS_IMG"
  printf '  容器状态   %s / 健康 %s\n' "$STATUS_STATE" "$STATUS_HEALTH"
  printf '  数据库迁移 v%s\n' "$STATUS_DB"
  printf '  内存       %s MB\n' "$STATUS_MEM"
  if [ "${STATUS_SWAP:-0}" -gt 0 ]; then
    printf '  Swap       %s MB\n' "$STATUS_SWAP"
  else
    printf '  Swap       %s0 MB（未开启）%s\n' "$C_YEL" "$C_OFF"
  fi
  sep
  # 判据修正（2026-12-03 生产实测）：原来是「内存<2560 且 swap<512」才警告，
  # 但用户的机器是 1727MB + 1023MB swap —— 不满足旧条件所以静默通过，
  # 而实测 vite build 峰值 anon 1132MB、进程树 1261MB：1GB swap 挡不住，只会从「立刻崩」变成「卡很久再崩」。
  # 新判据：只要「内存 < 2560」就提示，swap 只影响措辞（够大算缓解，不够就直说没用）。
  if [ "${STATUS_MEM:-0}" -lt 2560 ]; then
    if [ "${STATUS_SWAP:-0}" -ge 2048 ]; then
      warn "内存 ${STATUS_MEM}MB：本机构建有 OOM 风险（swap ${STATUS_SWAP}MB 能缓解但会明显变慢）"
    else
      warn "内存 ${STATUS_MEM}MB / swap ${STATUS_SWAP}MB：本机构建很可能被 OOM 杀掉（swap 不够挡）"
    fi
    info "建议：改用预构建镜像（最省内存）—— 在 .env 加一行 INKGLEAN_IMAGE=ghcr.io/axelbeary/inkglean:latest"
  fi
}

act_update() {
  title "更新到最新版本"
  need_docker || return 1
  [ -f scripts/update.sh ] || { bad "找不到 scripts/update.sh"; return 1; }
  info "将执行：拉代码 -> 停旧容器 -> 重建 -> 等健康 -> 体检"
  info "内存不足时会自动先停旧容器腾内存；构建失败会自动把旧容器拉回来"
  printf '  继续？(y/N) '
  local ans; read -r ans
  case "$ans" in y|Y|yes) ;; *) info "已取消"; return 0 ;; esac
  bash scripts/update.sh
  local rc=$?
  if [ $rc -eq 0 ]; then ok "更新完成"; else bad "更新失败（退出码 $rc），详见上方日志"; fi
  return $rc
}

act_backup() {
  title "立即备份"
  need_docker || return 1
  [ -f scripts/server-backup.sh ] || { bad "找不到 scripts/server-backup.sh"; return 1; }
  bash scripts/server-backup.sh
  local rc=$?
  if [ $rc -eq 0 ]; then ok "备份完成"; else bad "备份失败（退出码 $rc）"; fi
  return $rc
}

act_list_backups() {
  title "现有备份"
  local dir="data/backups"
  [ -d "$dir" ] || { warn "备份目录不存在：$dir"; return 0; }
  local found=0
  while IFS= read -r f; do
    [ -z "$f" ] && continue
    found=1
    printf '  %-58s %s\n' "$(basename "$f")" "$(du -h "$f" 2>/dev/null | cut -f1)"
  done < <(ls -t "$dir"/commission.db.bak-* "$dir"/uploads-*.tar.gz 2>/dev/null | head -20)
  [ $found -eq 0 ] && warn "没有找到备份文件"
  echo
  info "恢复入口在菜单 7；恢复只认 commission.db.bak-<ISO 时间戳> 命名"
}

act_verify_backup() {
  title "校验备份有效性"
  local dir="data/backups"
  local latest
  latest=$(ls -t "$dir"/commission.db.bak-* 2>/dev/null | grep -vE 'bak-pre-update-|bak-weekly-|bak-daily-|bak-pre-restore-' | head -1 || true)
  if [ -z "$latest" ]; then
    warn "没有找到每日档正式备份（命名 commission.db.bak-<ISO 时间戳>）"
    info "先跑菜单 2（立即备份），或检查 server-backup.sh 的产物命名"
    return 1
  fi
  info "校验：$(basename "$latest")"
  # 优先用宿主机 node 直读文件（不需要 docker，也不动容器）；宿主机没有 node 才退到容器内。
  if command -v node >/dev/null 2>&1; then
    node scripts/verify-backup.mjs "$latest"
  elif has_docker; then
    warn "宿主机没有 node，改用容器内 node 校验"
    # ⚠️ 不能用 scripts/verify-backup.mjs：新镜像只带编译产物，没有 /app/server/scripts/（实测 2026-12-03）。
    # 改成内联 node -e，与 server-backup.sh 同源，不依赖任何脚本文件存在。
    local cpath="/app/$latest"
    local probe
    probe='const D=require("better-sqlite3");const db=new D(process.argv[1],{readonly:true});const a=db.pragma("integrity_check");const b=db.pragma("foreign_key_check");const ok=(a[0].integrity_check==="ok")&&Array.isArray(b)&&b.length===0;console.log(ok?"VERIFY_OK":"VERIFY_FAILED");process.exit(ok?0:1)'
    docker compose exec -T -w /app/server web node -e "$probe" "$cpath"
  else
    bad "既没有 node 也没有可用 docker，无法校验"
    return 1
  fi
  local rc=$?
  if [ $rc -eq 0 ]; then ok "备份有效"; else bad "备份校验失败（退出码 $rc）"; fi
  return $rc
}

act_restore() {
  title "从备份恢复数据库"
  need_docker || return 1
  bad "这会停止运行中的 web 并用备份覆盖当前数据库"
  info "恢复失败时请先核对回滚结果，再手动启动 web"
  local dir="data/backups"
  local list
  list=$(ls -t "$dir"/commission.db.bak-* 2>/dev/null | grep -vE 'bak-pre-update-|bak-weekly-' | head -8 || true)
  if [ -z "$list" ]; then warn "没有可恢复的备份"; return 1; fi
  echo
  info "可用备份（新 -> 旧）："
  local i=1
  local -a arr=()
  while IFS= read -r f; do
    [ -z "$f" ] && continue
    arr+=("$f")
    printf '    %s) %s\n' "$i" "$(basename "$f")"
    i=$((i+1))
  done <<< "$list"
  echo
  printf '  选择序号（直接回车取消）：'
  local sel; read -r sel
  case "$sel" in ''|*[!0-9]*) info "已取消"; return 0 ;; esac
  local idx=$((sel-1))
  if [ "$idx" -lt 0 ] || [ "$idx" -ge "${#arr[@]}" ]; then bad "序号超出范围"; return 1; fi
  local target="${arr[$idx]}"
  local base; base=$(basename "$target")
  if ! confirm_danger "用 $base 覆盖当前数据库" "原库会移到 pre-restore 留存，复制或校验失败时尝试自动回滚"; then
    info "已取消"
    return 0
  fi
  # 本部署为单 web 实例。无容器、多个实例或状态不明时都不能确认离线。
  local cid state rc
  if ! cid=$(docker compose ps -aq web) || [ -z "$cid" ] || [[ "$cid" == *$'\n'* ]]; then
    bad "无法确认唯一的 web 容器，已中止恢复"
    return 1
  fi
  state=$(docker inspect --format '{{.State.Status}}' "$cid") || { bad "无法确认 web 状态"; return 1; }
  case "$state" in
    running)
      docker compose stop web || { bad "停止 web 失败，已中止恢复"; return 1; }
      ;;
    exited|created) ;;
    *) bad "web 状态为 $state，已中止恢复"; return 1 ;;
  esac
  local current
  if ! current=$(docker compose ps -aq web) || [ "$current" != "$cid" ] ||
     ! current=$(docker inspect --format '{{.State.Status}}' "$cid") ||
     [[ "$current" != exited && "$current" != created ]]; then
    bad "无法确认 web 已停止，已中止恢复"
    return 1
  fi

  # 绕过默认启动入口。仅缺少编译产物时选择 TS，恢复执行失败绝不换入口重试。
  docker compose run --rm --no-deps --pull never -T -w /app/server --entrypoint sh web -c '
    if [ -f dist/scripts/restore-db.js ]; then
      exec node dist/scripts/restore-db.js "$1"
    fi
    exec ./node_modules/.bin/tsx scripts/restore-db.ts "$1"
  ' restore "/app/$target"
  rc=$?
  if [ "$rc" -ne 0 ]; then
    bad "恢复失败（退出码 $rc），未启动 web，请核对原库和回滚结果"
    return "$rc"
  fi
  if [ "$state" = running ]; then
    docker compose start web || { bad "数据库已恢复，但 web 启动失败"; return 1; }
    ok "数据库已恢复，已执行 web 启动命令"
  else
    ok "数据库已恢复，web 保持停机"
  fi
}

act_swap() {
  title "开启 Swap"
  [ -f scripts/server-swap.sh ] || { bad "找不到 scripts/server-swap.sh"; return 1; }
  collect_status
  info "当前内存 ${STATUS_MEM}MB / swap ${STATUS_SWAP}MB"
  printf '  建多大 swap？单位 MB（直接回车用 2048）：'
  local sz; read -r sz
  [ -z "$sz" ] && sz=2048
  case "$sz" in ''|*[!0-9]*) bad "请输入数字"; return 1 ;; esac
  bash scripts/server-swap.sh "$sz"
}

act_logs_n() {
  need_docker || return 1
  local n="${1:-80}"
  case "$n" in ''|*[!0-9]*) n=80 ;; esac
  docker compose logs --tail "$n" web 2>&1
}

act_logs() {
  title "查看容器日志"
  printf '  看多少行？(回车 80)：'
  local n; read -r n
  [ -z "$n" ] && n=80
  act_logs_n "$n"
}

act_restart() {
  title "重启容器（不重建）"
  need_docker || return 1
  docker compose restart web
  local rc=$?
  if [ $rc -eq 0 ]; then ok "已重启"; else bad "重启失败（退出码 $rc）"; fi
  return $rc
}

act_doctor() {
  title "自检（只读）"
  local fail=0
  # 先采集状态：下面多处引用 STATUS_MEM 等变量，set -u 下未初始化会直接崩（实测踩过）。
  collect_status
  if has_docker; then ok "docker 可用"; else bad "docker 不可用（daemon 未运行或无权限）"; fail=1; fi
  if docker compose version >/dev/null 2>&1; then ok "docker compose 可用"; else bad "docker compose 不可用"; fail=1; fi
  if [ -f .env ]; then ok ".env 存在"; else warn ".env 不存在（首次部署需要）"; fi
  if grep -qs '^DOMAIN=' .env 2>/dev/null; then ok ".env 里 DOMAIN 已设置"; else warn ".env 里 DOMAIN 为空（Caddy 与 WebAuthn 需要）"; fi
  # 构建模式：小内存机上「本机构建」是明确风险（实测 vite build 峰值 anon 1132MB / 进程树 1261MB），
  # 不是中性信息 —— 之前用 info(·) 显示，用户不会注意；改成 warn 并直接给命令。
  if grep -qs '^INKGLEAN_IMAGE=' .env 2>/dev/null; then
    ok "使用预构建镜像（重建时不本机构建，最省内存）"
  else
    if [ "${STATUS_MEM:-0}" -lt 2560 ]; then
      warn "本机构建模式 + 内存 ${STATUS_MEM}MB：重建时有 OOM 风险（实测峰值约 1.1~1.25GB）"
      info "  想避开就改用预构建镜像："
      info "    echo 'INKGLEAN_IMAGE=ghcr.io/axelbeary/inkglean:latest' >> .env"
      info "  或至少确保 swap 够大（菜单 4）"
    else
      info "本机构建模式（内存 ${STATUS_MEM}MB，够用）"
    fi
  fi
  if grep -qs '^ADMIN_QQ=' .env 2>/dev/null; then warn "注意：管理员真值是数据库 platform_config.admin_qq，不是这个变量"; fi
  if [ "${STATUS_NO_DOCKER:-0}" = "1" ]; then
    bad "docker 不可用，容器检查跳过"
    return $fail
  fi
  if [ "$STATUS_STATE" = "running" ] && [ "$STATUS_HEALTH" = "healthy" ]; then
    ok "web 容器健康"
  else
    bad "web 容器状态 $STATUS_STATE / 健康 $STATUS_HEALTH"; fail=1
  fi
  if [ "$STATUS_DB" = "?" ]; then bad "读不到数据库版本（容器可能没起来）"; fail=1
  else ok "数据库迁移 v$STATUS_DB"; fi
  if [ "${STATUS_SWAP:-0}" -lt 512 ] && [ "${STATUS_MEM:-0}" -lt 2560 ]; then
    warn "内存小且没开 swap：本机构建会 OOM（见菜单 4）"
  fi
  echo
  if [ $fail -eq 0 ]; then ok "自检通过"; else bad "自检发现 $fail 类问题"; fi
  return $fail
}
# ─── 主菜单 ───
show_menu() {
  clear 2>/dev/null || true
  printf '%s%s' "$C_CYA" "$C_BLD"
  echo '  ╔══════════════════════════════════════════════╗'
  echo '  ║        拾绘 Inkglean · 服务器运维            ║'
  echo '  ╚══════════════════════════════════════════════╝'
  printf '%s' "$C_OFF"
  collect_status
  if [ "${STATUS_NO_DOCKER:-0}" = "1" ]; then
    printf '  版本 %s  %s%s%s  内存 %sMB\n' "$STATUS_COMMIT" "$C_YEL" "$STATUS_STATE" "$C_OFF" "$STATUS_MEM"
    printf '  %s提示：本机没有 docker，除「查看备份」外的操作都无法执行%s\n' "$C_GRY" "$C_OFF"
  else
    printf '  版本 %s  容器 %s/%s  迁移 v%s  内存 %sMB%s\n' \
      "$STATUS_COMMIT" "$STATUS_STATE" "$STATUS_HEALTH" "$STATUS_DB" "$STATUS_MEM" \
      "$([ "${STATUS_SWAP:-0}" -gt 0 ] && echo " swap ${STATUS_SWAP}MB" || echo '')  "
  fi
  echo
  item 1 '查看状态详情'
  item 2 '立即备份'
  item 3 '更新到最新版本'
  item 4 '开启 Swap（小内存机必做）'
  echo
  item 5 '查看现有备份'
  item 6 '校验最新备份有效性'
  item_danger 7 '从备份恢复数据库'
  echo
  item 8 '查看容器日志'
  item 9 '重启容器（不重建）'
  item 10 '自检（只读）'
  echo
  item 0 '退出'
  echo
}

main_loop() {
  while true; do
    show_menu
    printf '  %s请选择：%s' "$C_BLD" "$C_OFF"
    local choice
    read -r choice || break
    case "$choice" in
      1) act_status ; press_enter ;;
      2) act_backup ; press_enter ;;
      3) act_update ; press_enter ;;
      4) act_swap ; press_enter ;;
      5) act_list_backups ; press_enter ;;
      6) act_verify_backup ; press_enter ;;
      7) act_restore ; press_enter ;;
      8) act_logs ; press_enter ;;
      9) act_restart ; press_enter ;;
      10) act_doctor ; press_enter ;;
      0|q|Q) echo '  再见。'; exit 0 ;;
      '') : ;;
      *) bad '无效选项' ; sleep 1 ;;
    esac
  done
}

press_enter() {
  echo
  printf '  按回车返回菜单…'
  read -r _ || true
}

# ─── 入口 ───
case "${1:-}" in
  # 子命令：给自动化/监控/测试用，都不进菜单、都不需要交互
  # status 故意不要求 docker：很多机器上就是为了「先看看环境」才跑它，
  # 没有 docker 也要能打印出代码版本/内存/swap，并明确说清容器状态读不到。
  status)  act_status; exit 0 ;;
  doctor)  act_doctor; exit $? ;;
  backup)  act_backup; exit $? ;;
  backups) act_list_backups; exit 0 ;;
  verify)  act_verify_backup; exit $? ;;
  logs)    act_logs_n "${2:-80}"; exit 0 ;;
  "")
    # 无参数：必须 root + 交互终端，否则拒绝（防 cron/CI 误触发）
    need_root
    # 这里**不**强制要求 docker：先让用户看到菜单和状态（内存/swap/代码版本都还能读），
    # 真要执行容器操作时由各动作自己 need_docker 拦截。误在无 docker 机器上开菜单
    # 只会看到一条提示，不会有副作用。
    if ! has_docker; then
      warn "docker 不可用：可以查看状态与备份，但更新/备份/恢复等操作会失败"
    fi
    if [ ! -t 0 ] && [ "${INKGLEAN_MENU_ALLOW_NONROOT:-}" != "1" ]; then
      bad '非交互环境：请明确指定子命令（status / doctor / backup）'
      exit 2
    fi
    main_loop
    ;;
  *)
    echo '用法：'
    echo '  sudo bash scripts/menu.sh            交互菜单'
    echo '  sudo ink                             （装过快捷命令后等价）'
    echo '  bash scripts/menu.sh status          打印状态（非交互）'
    echo '  bash scripts/menu.sh doctor          自检（非交互）'
    echo '  bash scripts/menu.sh backup          立即备份（非交互）'
    echo ''
    echo '  想少打字？装个全局命令：sudo bash scripts/install-shortcut.sh'
    case "${1:-}" in -h|--help) exit 0 ;; *) exit 2 ;; esac
    ;;
esac