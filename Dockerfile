# ============================================
# 多阶段构建：减小最终镜像体积
# ============================================

# ─── Stage 1: 构建前端 ───
FROM node:22-slim AS frontend-build
WORKDIR /app/web
# 构建期 V8 堆上限。实测（2026-12-03，本仓 master，vite 6.4 / rollup 4.62）：
#   · 堆上限 768MB  → exit 134（V8 OOM），峰值 RSS 950MB
#   · 堆上限 896MB  → 通过，峰值 RSS 1124MB
#   · 堆上限 1024MB → 通过，峰值 RSS 1234MB
# 默认取 896（实测能过的最小档，峰值 RSS 1124MB）。**堆上限只是「V8 允许用到多少」，不是实际用量**：
# 真正峰值与上限同阶——1.6GB 的机器单跑这个构建就会把内核逼到 OOM。
# 所以小内存服务器**必须**先开 swap（scripts/server-swap.sh），否则 buildkit 会报
# 「failed to execute bake: signal: killed」或 node exit 134/137。
# 大内存机器可用 docker build --build-arg NODE_OPTIONS=--max-old-space-size=4096 覆盖。
ARG NODE_OPTIONS=--max-old-space-size=896
ENV NODE_OPTIONS=$NODE_OPTIONS
# 825 修复：web 依赖 @inkglean/shared 走 file:../shared 直导源码——
# npm ci 需 shared/package.json 可读才能解 file: 依赖；构建前再把全量源码补齐（哑组件无构建产物，宿主直接吃 TS 源码）
COPY web/package.json web/package-lock.json* ./
COPY shared/package.json ../shared/
RUN npm ci
COPY web/ ./
COPY shared/ ../shared/
# v0.21: 前端 Sentry DSN（构建时注入，留空=禁用）
ARG VITE_SENTRY_DSN=
ENV VITE_SENTRY_DSN=$VITE_SENTRY_DSN
RUN npm run build

# ─── Stage 2: 生产运行 ───
FROM node:22-slim
WORKDIR /app

# ⚠️ 小内存机顺序纪律（2026-12-03）：把前端产物**先**拷进来，再装后端依赖。
# buildkit（日志里的 bake）会并行调度互不依赖的阶段与步骤，Stage 1 的 vite 构建
# 与 Stage 2 的 npm ci 一旦重叠，两个 node 进程会同时抢内存——1.6GB 的机器上
# 这就是「构建到一半被内核 kill」（failed to execute bake: signal: killed）。
# 这一行 COPY 建立了「Stage 1 全部完成」的依赖边，代价只是把产物提前搬进来（本来也要搬）。
COPY --from=frontend-build /app/web/dist ./web/dist

# 后端依赖（仅 production）
COPY server/package.json server/package-lock.json* ./server/
RUN cd server && npm ci --omit=dev

# CVE 修复：升级 npm 工具链（消除 tar/brace-expansion/picomatch/sigstore 已知漏洞）
# F1 可复现构建：npm@latest 每次构建浮动；pin 到 npm 10.x 最新补丁 10.9.9（与 node:22-slim
# 自带 npm 同主版本，npm ci / npx 兼容不变），既保留上述修复又保证每次构建取同一版本。
RUN npm install -g npm@10.9.9

# 后端源码
COPY server/ ./server/

# 启动脚本
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

# 安全加固批 F6: 非 root 运行——node:22-slim 默认 uid 0，若应用/依赖出现 RCE 即容器内 root。
# 数据卷（SQLite DB + 上传目录）显式 chown 给 node 用户，保证可写。
RUN mkdir -p /app/data /app/uploads && chown -R node:node /app/data /app/uploads

EXPOSE 3000
USER node
ENTRYPOINT ["/entrypoint.sh"]
