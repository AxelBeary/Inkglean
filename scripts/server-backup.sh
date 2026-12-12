#!/usr/bin/env bash
# ============================================
# 拾绘 Inkglean · 服务器每日备份（Linux，配合 crontab 使用）
# 备份内容：数据库（VACUUM INTO 安全快照，留 7 份）+ uploads 目录（tar.gz，留 2 份）
# 可选增配（三个变量都不设 = 行为与旧版逐字节一致，且不输出任何多余行）：
#   RCLONE_REMOTE=r2:inkglean-backup   本次产出（DB 快照 + uploads 包）再复制一份到异地
#   RCLONE_KEEP_DAYS=30                远端只留 N 天内（需 ≥1；默认一份不删）
#   HEALTHCHECK_PING_URL=https://hc-ping.com/<uuid>   死人开关：本次成败 ping 一次
# crontab 示例（每天 03:30）：
#   30 3 * * * cd "<INSTALL_DIR>" && bash scripts/server-backup.sh >> "<LOG_FILE>" 2>&1
# ============================================
set -uo pipefail

# ── 死人开关（可选；未配 HEALTHCHECK_PING_URL 时整段静默，一个字节都不输出）──
# 约定（healthchecks.io）：成功 ping 原 URL，失败 ping <URL>/fail。
# 为什么挂 EXIT trap 而不是在每个 exit 前手调：本脚本有多处早退（定位根目录失败、
# 容器未运行、DB 备份失败），日后还会加；逐点手调漏一处，效果就是「该报失败时没报」，
# 而 healthchecks 分不清「没 ping」和「还在跑」——只能等宽限期超时才亮红，正好把最该
# 告警的「脚本压根没跑完」变成延迟告警。trap 跟进程退出走，天然覆盖所有路径。
# ping 自身失败一律吞掉：告警通道不能反过来改写备份结论。
hc_ping() {
  _hc_rc=$?
  [ -n "${HEALTHCHECK_PING_URL:-}" ] || return 0
  _hc_url="${HEALTHCHECK_PING_URL%/}"
  [ "$_hc_rc" -eq 0 ] || _hc_url="$_hc_url/fail"
  # 有 curl 用 curl（-m 10 总超时），没有退到 wget（-T 10）；两个都没有就静默跳过——
  # 宁可没有外部告警，也不要为了 ping 让备份脚本依赖某个网络工具。
  if command -v curl >/dev/null 2>&1; then
    curl -fsS -m 10 -o /dev/null "$_hc_url" >/dev/null 2>&1 || true
  elif command -v wget >/dev/null 2>&1; then
    wget -q -T 10 -O /dev/null "$_hc_url" >/dev/null 2>&1 || true
  fi
  return 0
}
trap hc_ping EXIT

cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)" || { echo "无法定位项目根目录"; exit 1; }

# 时间戳格式必须与 server/scripts/restore-db.ts 的 OFFICIAL_BACKUP_RE 对齐：
#   commission.db.bak-<YYYY-MM-DDTHH-MM-SS-mmmZ>（冒号/点换成 -）
# 历史上这里用过 bak-daily-<YYYYmmdd-HHMMSS>，restore 端只认 ISO 命名 →
# 「用本脚本备份成功、恢复时却找不到」的静默坑（2026-12-03 修复）。
TS=$(date -u +%Y-%m-%dT%H-%M-%S-%3NZ)
BK=data/backups
mkdir -p "$BK"
# 属主必须是容器运行用户（uid 1000）：root 建的目录容器内 node 用户写不进（SQLITE_CANTOPEN，首装同款坑）
chown 1000:1000 "$BK" 2>/dev/null || true

CID=$(docker compose ps -q web 2>/dev/null || true)
if [ -z "$CID" ] || ! docker inspect --format '{{.State.Running}}' "$CID" 2>/dev/null | grep -q true; then
  echo "[$TS] FAIL 容器未在运行，跳过本次备份"
  exit 1
fi

# 1) 数据库：VACUUM INTO 一致性快照（不停服安全；产物经 bind mount 落在宿主机 data/backups/）
# 注：-w /app/server 必须带——better-sqlite3 装在 /app/server/node_modules，默认工作目录 /app 找不到模块
if docker compose exec -T -w /app/server web node - /app/data/commission.db "/app/data/backups/commission.db.bak-$TS" < scripts/db-snapshot.cjs; then
  echo "[$TS] OK DB 备份：commission.db.bak-$TS（可被 restore-db 识别）"
else
  echo "[$TS] FAIL DB 备份失败"
  exit 1
fi
# 轮转：每日档留 7 份（同时清理历史 bak-daily-* 遗留，避免越积越多）
ls -t "$BK"/commission.db.bak-2*Z 2>/dev/null | grep -vE 'bak-weekly-|bak-pre-update-|bak-pre-restore-' | tail -n +8 | xargs -r rm -f
ls -t "$BK"/commission.db.bak-daily-* 2>/dev/null | tail -n +8 | xargs -r rm -f

# 2) uploads 目录（留 2 份；失败不视为致命，DB 已保住）
UP_OK=0
if UP_TMP=$(mktemp "$BK/.uploads-$TS.XXXXXX") && tar -czf "$UP_TMP" uploads 2>/dev/null && mv -n "$UP_TMP" "$BK/uploads-$TS.tar.gz" && [ ! -e "$UP_TMP" ]; then
  UP_OK=1   # 只有打包成功才传异地：半个 tar 传上去 = 远端"有档"但恢复不出来，比没档更坏
  echo "[$TS] OK uploads 备份：uploads-$TS.tar.gz"
  ls -t "$BK"/uploads-*.tar.gz 2>/dev/null | tail -n +3 | xargs -r rm -f
else
  [ -z "$UP_TMP" ] || rm -f -- "$UP_TMP"
  echo "[$TS] WARN uploads 备份失败（DB 已保住，uploads 请人工查看）"
fi

# 3) 异地副本（可选）：RCLONE_REMOTE 未配置时整段静默跳过，本段任何结果都不影响退出码
#    用 copy 不用 sync：sync 会把本地轮转的删除结果镜像到远端——本地「只留 7 份」一生效，
#    远端第 8 份及更早的历史档同步消失，异地副本恰恰就失去了「本地被误删/盘坏了还能捞回来」
#    这个唯一意义。copy 只增不删，远端自然长成全量历史。
#    远端保留策略：默认一份不删（对象存储按量计费，历史档就是恢复兜底）；要回收空间时显式
#    设 RCLONE_KEEP_DAYS（天，需 ≥1），脚本才对远端两个目录做 rclone delete --min-age，
#    仍然不碰本地任何文件。
#    取舍（重要）：异地失败只 WARN、退出码仍只由本地 DB 成败决定。本地 DB 成功就是本次备份
#    的主要目的；若让一次网络抖动把退出码改成 1，cron 会把「本地已有可用备份的一晚」记成
#    失败夜，长期噪声反而掩盖真正的备份失败。异地链路健康由 rclone 自身告警/日志另行看守。
if [ -n "${RCLONE_REMOTE:-}" ]; then
  REMOTE="${RCLONE_REMOTE%/}"
  if ! command -v rclone >/dev/null 2>&1; then
    echo "[$TS] WARN 异地同步失败：PATH 里没有 rclone（RCLONE_REMOTE=$RCLONE_REMOTE）"
  else
    RCLONE_ERR="${TMPDIR:-/tmp}/inkglean-rclone.$$"
    SYNC_RC=0
    rclone copy "$BK/commission.db.bak-$TS" "$REMOTE/db/" 2>"$RCLONE_ERR" || SYNC_RC=$?
    if [ "$UP_OK" -eq 1 ]; then
      rclone copy "$BK/uploads-$TS.tar.gz" "$REMOTE/uploads/" 2>>"$RCLONE_ERR" || SYNC_RC=$?
    fi
    if [ "$SYNC_RC" -eq 0 ]; then
      if [ "$UP_OK" -eq 1 ]; then
        echo "[$TS] OK 异地同步：db+uploads -> $REMOTE"
      else
        echo "[$TS] OK 异地同步：db -> $REMOTE（uploads 本次打包失败，未传）"
      fi
    else
      # 只取错误输出最后一行（rclone 把致命原因放最后），并截断，避免把整段重试刷进 cron.log
      REASON=$(tail -n 1 "$RCLONE_ERR" 2>/dev/null | tr -d '\r' | cut -c1-200)
      echo "[$TS] WARN 异地同步失败（rc=$SYNC_RC）：${REASON:-无错误输出}"
    fi
    # 远端轮转：仅在显式配置时动手，且只删"远端 N 天前的档"
    if [ -n "${RCLONE_KEEP_DAYS:-}" ]; then
      case "$RCLONE_KEEP_DAYS" in
        0|*[!0-9]*)
          echo "[$TS] WARN 异地轮转跳过：RCLONE_KEEP_DAYS 需为 ≥1 的整数（当前 '$RCLONE_KEEP_DAYS'），远端一份未删"
          ;;
        *)
          rclone delete "$REMOTE/db/" --min-age "${RCLONE_KEEP_DAYS}d" 2>"$RCLONE_ERR" \
            || echo "[$TS] WARN 异地轮转失败（db）：$(tail -n 1 "$RCLONE_ERR" 2>/dev/null | tr -d '\r' | cut -c1-200)"
          rclone delete "$REMOTE/uploads/" --min-age "${RCLONE_KEEP_DAYS}d" 2>"$RCLONE_ERR" \
            || echo "[$TS] WARN 异地轮转失败（uploads）：$(tail -n 1 "$RCLONE_ERR" 2>/dev/null | tr -d '\r' | cut -c1-200)"
          ;;
      esac
    fi
    rm -f "$RCLONE_ERR"
  fi
fi

# 显式 0：走到这里 = DB 快照已成功，这就是本脚本唯一判定成功的口径（与旧版隐式一致）
exit 0
