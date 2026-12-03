#!/usr/bin/env bash
# ============================================
# 拾绘 Inkglean · 服务器每日备份（Linux，配合 crontab 使用）
# 备份内容：数据库（VACUUM INTO 安全快照，留 7 份）+ uploads 目录（tar.gz，留 2 份）
# crontab 示例（每天 03:30）：
#   30 3 * * * /root/inkglean-git/scripts/server-backup.sh >> /root/inkglean-git/data/backups/cron.log 2>&1
# ============================================
set -uo pipefail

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
if docker compose exec -T -w /app/server web node -e "require('better-sqlite3')('/app/data/commission.db').prepare('VACUUM INTO ?').run('/app/data/backups/commission.db.bak-$TS')"; then
  echo "[$TS] OK DB 备份：commission.db.bak-$TS（可被 restore-db 识别）"
else
  echo "[$TS] FAIL DB 备份失败"
  exit 1
fi
# 轮转：每日档留 7 份（同时清理历史 bak-daily-* 遗留，避免越积越多）
ls -t "$BK"/commission.db.bak-2* 2>/dev/null | grep -vE 'bak-weekly-|bak-pre-update-|bak-pre-restore-' | tail -n +8 | xargs -r rm -f
ls -t "$BK"/commission.db.bak-daily-* 2>/dev/null | tail -n +8 | xargs -r rm -f

# 2) uploads 目录（留 2 份；失败不视为致命，DB 已保住）
if tar -czf "$BK/uploads-$TS.tar.gz" uploads 2>/dev/null; then
  echo "[$TS] OK uploads 备份：uploads-$TS.tar.gz"
  ls -t "$BK"/uploads-*.tar.gz 2>/dev/null | tail -n +3 | xargs -r rm -f
else
  echo "[$TS] WARN uploads 备份失败（DB 已保住，uploads 请人工查看）"
fi
