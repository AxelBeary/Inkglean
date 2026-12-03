#!/usr/bin/env bash
# ============================================
# 拾绘 Inkglean · 安装全局快捷命令（默认 ink）
# ============================================
# 用法：
#   sudo bash scripts/install-shortcut.sh              # 安装 ink
#   sudo bash scripts/install-shortcut.sh inkpanel     # 装成别的名字
#   sudo bash scripts/install-shortcut.sh --uninstall  # 卸载 ink
#   sudo bash scripts/install-shortcut.sh --status     # 看装了没
#
# 装完之后：直接敲 `sudo ink` 就进运维菜单（子命令同样可用：sudo ink status）。
#
# 安全性：只写 /usr/local/bin/<名字> 这一个文件；不碰 .bashrc、不改 PATH、不动 rc 文件。
#   /usr/local/bin 在绝大多数发行版的默认 PATH 里，因此无需改环境变量。
set -uo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
CMD_NAME="ink"
ACTION=install

usage() {
  sed -n "4,12p" "${BASH_SOURCE[0]}" | sed "s/^# \{0,1\}//"
}

for arg in "$@"; do
  case "$arg" in
    --uninstall) ACTION=uninstall ;;
    --status)    ACTION=status ;;
    -h|--help)   usage; exit 0 ;;
    -*)          echo "未知参数：$arg" >&2; usage; exit 2 ;;
    *)           CMD_NAME="$arg" ;;
  esac
done

case "$CMD_NAME" in
  *[!A-Za-z0-9_-]*) echo "命令名只能包含字母、数字、- 和 _：$CMD_NAME" >&2; exit 2 ;;
  "") echo "命令名不能为空" >&2; exit 2 ;;
esac

TARGET="/usr/local/bin/$CMD_NAME"
# 机器可读标记：包装脚本第 2 行固定写这一串。
# 用 ASCII 标记而不是中文注释，避免 heredoc/编码/本地化带来的匹配失败
# （实测踩过：注释里写 $MARKER 字面量 → grep 匹配不上 → 把自己认成别人的文件、拒绝覆盖）。
MARKER="INKGLEAN-MANAGED-SHORTCUT"

do_status() {
  if [ -f "$TARGET" ]; then
    local r
    r=$(sed -n 's/^REPO="\(.*\)"$/\1/p' "$TARGET" | head -1)
    printf '  ✓ 已安装：%s\n' "$TARGET"
    printf '    指向仓库：%s\n' "${r:-<解析不出>}"
    if [ -n "$r" ] && [ -f "$r/scripts/menu.sh" ]; then
      printf '    状态：可用\n'
    else
      printf '    状态：失效（仓库已移动？请重装）\n'
    fi
  else
    printf '  未安装：%s 不存在\n' "$TARGET"
  fi
}

do_uninstall() {
  [ "$(id -u)" = "0" ] || { echo "需要 root：请用 sudo" >&2; exit 1; }
  if [ ! -f "$TARGET" ]; then
    echo "  未安装，无需卸载：$TARGET"
    exit 0
  fi
  # 只删自己写的文件：认标记，防误删别人的同名命令
  if ! grep -q "$MARKER" "$TARGET" 2>/dev/null; then
    echo "  拒绝卸载：$TARGET 不是本脚本生成的（内容里没有拾绘标记）" >&2
    echo "  如确认要删，请自行 rm" >&2
    exit 1
  fi
  rm -f "$TARGET"
  echo "  ✓ 已卸载：$TARGET"
  echo "  （菜单本体 scripts/menu.sh 未动，随时可用 sudo bash scripts/menu.sh 启动）"
}

do_install() {
  [ "$(id -u)" = "0" ] || { echo "需要 root：请用 sudo bash scripts/install-shortcut.sh" >&2; exit 1; }
  # 用 -f 而不是 -x：菜单是通过 `bash menu.sh` 调起的，不需要执行位。
  # 实测踩过（2026-12-03 生产）：仓库里所有 .sh 的 git 权限位都是 644，
  # 全新 clone 出来的 menu.sh 没有 x 位 → 这里判 -x 直接失败，用户看到「找不到可执行的」。
  # 同时尽力补一次 x 位（git 已改成 755，但老 clone / ZIP 包解出来的可能还是 644）。
  if [ ! -f "$ROOT/scripts/menu.sh" ]; then
    # 分两种原因给不同指引（原先笼统报「找不到可执行的」，实际多是代码太旧）
    echo "找不到 $ROOT/scripts/menu.sh" >&2
    echo "" >&2
    echo "  当前仓库根：$ROOT（git 版本：$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo "非 git 仓库")）" >&2
    echo "" >&2
    echo "  最常见原因：本地代码太旧。运维菜单是 2026-12-03 才加的，先更新再装：" >&2
    echo "      bash scripts/update.sh        # 拉最新代码并重建" >&2
    echo "      sudo bash scripts/install-shortcut.sh" >&2
    echo "" >&2
    echo "  若确认代码已最新仍报这条，请检查仓库是否完整（scripts/ 目录被误删？）" >&2
    exit 1
  fi
  [ -x "$ROOT/scripts/menu.sh" ] || chmod +x "$ROOT/scripts/menu.sh" 2>/dev/null || true
  if [ -f "$TARGET" ] && ! grep -q "$MARKER" "$TARGET" 2>/dev/null; then
    echo "冲突：$TARGET 已存在且不是本脚本生成的" >&2
    echo "  换一个名字：sudo bash scripts/install-shortcut.sh inkglean" >&2
    exit 1
  fi

  local tmp
  tmp=$(mktemp) || exit 1
  # heredoc 用单引号 'WRAPPER' 防止提前展开：不加引号时 shell 会先把 $ROOT / $REPO 展开，
  # 导致写出的包装脚本里 REPO 变成空串（实测踩过：报 REPO: unbound variable，
  # 而且 mv 失败后仍打印「已安装」，是假成功）。仓库路径改用 sed 单独替换。
  cat > "$tmp" <<'WRAPPER'
#!/usr/bin/env bash
# INKGLEAN-MANAGED-SHORTCUT · 拾绘全局入口（由 scripts/install-shortcut.sh 生成，勿手工编辑）
#
# 为什么是包装脚本而不是把主脚本拷进来（像 kejilion 的 k）：
#   本菜单必须知道仓库在哪（它要调 scripts/update.sh、读 data/backups、跑 git）。
#   实测软链：BASH_SOURCE 会解析到 /usr/local/bin，找不到仓库根，状态栏里代码版本变成 ?。
#   kejilion 能直接拷是因为它的脚本自带全部逻辑、不依赖项目目录，我们不是那种形态。
#
# 仓库搬家后此文件失效，重装即可：cd <repo> && sudo bash scripts/install-shortcut.sh
set -uo pipefail
REPO="__REPO_PLACEHOLDER__"
# 用 -f 判断：通过 `bash menu.sh` 调用，不依赖执行位（生产上踩过 644 权限位的坑）
if [ ! -f "$REPO/scripts/menu.sh" ]; then
  echo "快捷方式失效：找不到 $REPO/scripts/menu.sh" >&2
  echo "  仓库可能被移动或删除。请在仓库内重新执行：sudo bash scripts/install-shortcut.sh" >&2
  exit 1
fi
# exec：不留额外 bash 进程，退出码与 Ctrl+C 原样传导
exec bash "$REPO/scripts/menu.sh" "$@"
WRAPPER
  # 把占位符换成真实仓库路径（用 | 作分隔符，避免路径里的 / 冲突）
  sed -i "s|__REPO_PLACEHOLDER__|$ROOT|" "$tmp" || { rm -f "$tmp"; echo "包装脚本生成失败" >&2; exit 1; }
  chmod 755 "$tmp"
  # 真检查：mv 失败就不能说「已安装」（上次就是这里假成功）
  mkdir -p "$(dirname "$TARGET")" || { rm -f "$tmp"; echo "安装失败：无法创建 $(dirname "$TARGET")" >&2; exit 1; }
  if ! mv -f "$tmp" "$TARGET"; then
    rm -f "$tmp"
    echo "安装失败：无法写入 $TARGET" >&2
    exit 1
  fi
  chown root:root "$TARGET" 2>/dev/null || true

  echo "  ✓ 已安装：$TARGET"
  echo "    指向仓库：$ROOT"
  echo ""
  echo "  现在可以直接用："
  echo "    sudo $CMD_NAME               # 进运维菜单"
  echo "    sudo $CMD_NAME status        # 打印状态"
  echo "    sudo $CMD_NAME doctor        # 自检"
  echo ""
  echo "  卸载：sudo bash scripts/install-shortcut.sh --uninstall $CMD_NAME"
}

case "$ACTION" in
  install)   do_install ;;
  uninstall) do_uninstall ;;
  status)    do_status ;;
esac