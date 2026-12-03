#!/bin/sh
# 启动服务（initDatabase 已在 app.js 中自动执行，无需重复调用）
#
# ⚠️ 2026-12-03 起改为「预编译 JS + 直接 node 执行」，不再用 npx tsx：
#   镜像里预编译好 dist/，运行时零转译。实测收益（同一镜像、同样参数）：
#     进程数 50 → 27，常驻内存 cgroup current 211.9MB → 170.6MB（anon 187.8 → 152.2MB）
#   省下来的主要是 npm exec 包装进程（81MB）与 tsx loader（57MB）——纯启动开销。
#   同时去掉一层 npm 依赖：npx 找不到包时会尝试联网下载，弱网/无网环境会卡启动。
cd /app/server

# R-6（审计批E）：DB 损坏自愈——起服前探测可打开性 + integrity_check。
# 背景：initDatabase 抛错 → 进程退出 → restart: unless-stopped 崩溃循环，Caddy 的
# depends_on service_healthy 永远等不到健康实例，全站宕机。探测失败 → 用 restore-db 自动恢复；
# 恢复失败才退出（宁可退出告警，也不带坏库继续跑）。
# 仅当 DB 文件存在时探测：全新部署无文件 = 首启建库（initDatabase 负责），
# 避免无备份可恢复时误退出。
if [ -n "$DB_PATH" ] && [ -f "$DB_PATH" ]; then
  if ! node dist/scripts/check-db.js; then
    echo "SELF-HEAL: 数据库损坏或不可打开（$DB_PATH），尝试从最近备份恢复..." >&2
    if ! node dist/scripts/restore-db.js; then
      echo "SELF-HEAL: 备份恢复失败，启动中止（避免 DB 损坏下崩溃循环）" >&2
      exit 1
    fi
    echo "SELF-HEAL: 已从备份恢复，继续启动"
  fi
fi
exec node dist/src/index.js