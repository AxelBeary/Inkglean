#!/bin/sh
# ============================================
# patrol.sh —— 服务器每日巡检（纯脚本，零 AI，供 cron 调用）
# 部署到海外服务器后：crontab 加一行
#   30 3 * * * /opt/inkglean/server/scripts/patrol.sh >> /opt/inkglean/data/backups/patrol.log 2>&1
# 检查六件事：容器健康 / 备份新鲜度 / 磁盘余量 / 登录页可达 / uploads 目录存在性 / 迁移自动备份计数
# 任何一项异常写 PATROL_ALERT 行（将来接通知渠道时 grep 这一行即可）
# 可选：HEALTHCHECK_PING_URL=https://hc-ping.com/<uuid> 接死人开关（见文末；不配则完全静默）
# ============================================
cd "$(dirname "$0")/../.." || exit 1
STAMP=$(date '+%F %T')
ALERT=0

# 1. 容器健康
STATUS=$(docker inspect --format '{{.State.Health.Status}}' commission-web 2>/dev/null)
if [ "$STATUS" != "healthy" ]; then
  echo "$STAMP PATROL_ALERT container: commission-web=$STATUS"
  ALERT=1
else
  echo "$STAMP OK container: healthy"
fi

# 2. 备份新鲜度：最新每日档正式备份必须是 36 小时内
# 只匹配 commission.db.bak-<YYYY-MM-DDTHH-MM-SS-mmmZ>（与 restore-db.ts 同口径），
# 不把 deploy/weekly 档或异名备份误当每日档候选。
NEWEST=$(ls -t data/backups/commission.db.bak-????-??-??T??-??-??-???Z 2>/dev/null | head -n 1)
if [ -z "$NEWEST" ]; then
  echo "$STAMP PATROL_ALERT backup: 没有任何 DB 备份"
  ALERT=1
else
  AGE_H=$(( ($(date +%s) - $(date -r "$NEWEST" +%s)) / 3600 ))
  if [ "$AGE_H" -gt 36 ]; then
    echo "$STAMP PATROL_ALERT backup: 最新备份已 ${AGE_H}h 未更新 ($NEWEST)"
    ALERT=1
  else
    echo "$STAMP OK backup: ${NEWEST} (${AGE_H}h)"
  fi
fi

# 3. 磁盘余量：<15% 告警
USE=$(df -P . | awk 'NR==2 {gsub("%","",$5); print $5}')
if [ "$USE" -gt 85 ]; then
  echo "$STAMP PATROL_ALERT disk: 使用率 ${USE}%"
  ALERT=1
else
  echo "$STAMP OK disk: ${USE}%"
fi

# 4. 登录页可达（容器内环回，不依赖证书/域名）
if docker compose exec -T web node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1; then
  echo "$STAMP OK health: /api/health 200"
else
  echo "$STAMP PATROL_ALERT health: /api/health 不可达"
  ALERT=1
fi

# 5. uploads 目录存在性（uploads 与 DB 同为完整备份的必要一半，目录缺失即告警）
if [ ! -d "uploads" ]; then
  echo "$STAMP PATROL_ALERT uploads: uploads 目录不存在"
  ALERT=1
else
  echo "$STAMP OK uploads: 目录存在"
fi

# 6. 迁移自动备份计数（data/commission.db.bak.vN 无清理机制，随迁移数增长；当前约 16 份）
VBAK_COUNT=$(find data -maxdepth 1 -name 'commission.db.bak.v*' 2>/dev/null | wc -l)
if [ "$VBAK_COUNT" -gt 24 ]; then
  echo "$STAMP PATROL_ALERT bakv: 迁移自动备份已积压 ${VBAK_COUNT} 份（>24），建议人工归档/清理"
  ALERT=1
else
  echo "$STAMP OK bakv: ${VBAK_COUNT} 份迁移自动备份"
fi

# 死人开关（可选）：HEALTHCHECK_PING_URL 未配时整段静默，既有输出行一个字都不改。
# 约定（healthchecks.io）：ALERT=0 → ping 原 URL；ALERT=1 → ping <URL>/fail。
# 为什么必须有它：本脚本只往 patrol.log 写行，没人看日志时告警就等于没发生
# （曾静默断档 5 天，日志里连失败行都没有——因为脚本根本没跑）。
# ping 失败一律吞掉、不参与退出码：退出码留给 ALERT，别让网络抖动伪装成巡检失败。
# curl/wget 都没有时静默跳过，不为此新增依赖。
if [ -n "${HEALTHCHECK_PING_URL:-}" ]; then
  HC_URL="${HEALTHCHECK_PING_URL%/}"
  [ "$ALERT" -eq 0 ] || HC_URL="$HC_URL/fail"
  if command -v curl >/dev/null 2>&1; then
    curl -fsS -m 10 -o /dev/null "$HC_URL" >/dev/null 2>&1 || true
  elif command -v wget >/dev/null 2>&1; then
    wget -q -T 10 -O /dev/null "$HC_URL" >/dev/null 2>&1 || true
  fi
fi

[ "$ALERT" -eq 0 ] && echo "$STAMP PATROL_ALL_OK"
exit $ALERT
