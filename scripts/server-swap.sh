#!/usr/bin/env bash
# ============================================
# 拾绘 Inkglean · 小内存服务器 swap 开通脚本
# 用法：sudo bash scripts/server-swap.sh [大小MB，默认 2048]
#       sudo SWAPFILE=/swapfile2 bash scripts/server-swap.sh 4096
# 幂等：已有同名 swap 则跳过；fstab 条目已存在则不重复写。
# 为什么需要它：docker 重建要在**本机**跑 vite 构建，实测峰值 RSS 约 1.1 GB；
#   1.6 GB 的机器再算上正在跑的容器/系统，内核会 OOM kill（buildkit 报
#   "failed to execute bake: signal: killed"，或 node 报 exit 134/137）。
#   swap 不让构建变快，但能把「死机」变成「慢一点但跑完」。
# ============================================
set -euo pipefail

SIZE_MB="${1:-2048}"
SWAPFILE="${SWAPFILE:-/swapfile}"

ok()   { echo "  ✓ $1"; }
warn() { echo "  ⚠ $1"; }
fail() { echo "  ✗ $1"; exit 1; }

[ "$(id -u)" = "0" ] || fail "需要 root：请用 sudo 运行"

echo "══ 服务器 swap 开通（目标 ${SIZE_MB} MB） ══"

# ── 1) 已有 swap 情况 ──
echo "  当前 swap："
free -h | awk 'NR<=3'
EXISTING=$(swapon --show=NAME --noheadings 2>/dev/null | tr -d ' ' | grep -Fx "$SWAPFILE" || true)
if [ -n "$EXISTING" ]; then
  ok "$SWAPFILE 已启用，无需重复操作"
  free -h | awk 'NR==1||/Swap/'
  exit 0
fi

# ── 2) 磁盘余量检查（swap 文件本身 + 构建缓存至少留 1 GB）──
mkdir -p "$(dirname "$SWAPFILE")"
AVAIL_MB=$(df -Pm "$(dirname "$SWAPFILE")" | awk 'NR==2 {print $4}')
NEED_MB=$((SIZE_MB + 1024))
echo "  $(dirname "$SWAPFILE") 可用：${AVAIL_MB} MB（本次需要约 ${NEED_MB} MB）"
if [ "$AVAIL_MB" -lt "$NEED_MB" ]; then
  fail "磁盘不足：可用 ${AVAIL_MB} MB < 需要 ${NEED_MB} MB。先清理（docker system prune -af 只删未用镜像）或把 SWAPFILE 指到大盘：sudo SWAPFILE=/data/swapfile bash scripts/server-swap.sh ${SIZE_MB}"
fi

# ── 3) 建文件 ──
if [ -f "$SWAPFILE" ]; then
  warn "$SWAPFILE 已存在但未启用，按现有文件启用（不重建）"
else
  echo "  创建 $SWAPFILE（${SIZE_MB} MB）…"
  if ! fallocate -l "${SIZE_MB}M" "$SWAPFILE" 2>/dev/null; then
    warn "fallocate 不支持（多为 ext3/overlay），改用 dd（较慢）"
    dd if=/dev/zero of="$SWAPFILE" bs=1M count="$SIZE_MB" status=progress
  fi
fi
chmod 600 "$SWAPFILE"
mkswap "$SWAPFILE" >/dev/null
swapon "$SWAPFILE"

# ── 4) 开机自动挂载（幂等）──
if grep -qsE "^[[:space:]]*$SWAPFILE[[:space:]]" /etc/fstab; then
  ok "fstab 已有 $SWAPFILE 条目"
else
  printf '%s none swap sw 0 0\n' "$SWAPFILE" >> /etc/fstab
  ok "已写入 /etc/fstab（重启后自动启用）"
fi

# ── 5) 构建期不宜过早回收（默认 60，小内存机取 10 让内核更愿意用 swap）──
if [ -w /etc/sysctl.d ]; then
  echo "vm.swappiness=10" > /etc/sysctl.d/99-inkglean-swap.conf
  sysctl -q -w vm.swappiness=10
  ok "vm.swappiness=10（写 /etc/sysctl.d/99-inkglean-swap.conf）"
fi

echo ""
ok "swap 已启用"
free -h | awk 'NR==1||/Swap/'
echo ""
echo "  下次重建（bash scripts/update.sh）即可避免内核 OOM kill；构建会比之前慢一些，属正常。"
echo "  如需取消：sudo swapoff $SWAPFILE && sudo sed -i '\\#^$SWAPFILE[[:space:]]#d' /etc/fstab && sudo rm -f $SWAPFILE"
