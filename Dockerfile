# ============================================
# 多阶段构建：减小最终镜像体积
# ============================================

# ─── Stage 1: 构建前端 ───
FROM node:22-slim AS frontend-build
WORKDIR /app/web
# 构建期 V8 堆上限。实测（2026-12-03）：vite build 的 anon 峰值 1132MB / 进程树 RSS 1261MB，
# 是整次重建的唯一硬瓶颈。896 是实测能过的最小档；调低只会更早 OOM（768 → exit 134）。
# 小内存服务器必须走「先停旧容器」或「只 pull 预构建镜像」，见 docs/维护说明书.md。
ARG NODE_OPTIONS=--max-old-space-size=896
ENV NODE_OPTIONS=$NODE_OPTIONS
# 825 修复：web 依赖 @inkglean/shared 走 file:../shared 直导源码——
# npm ci 需 shared/package.json 可读才能解 file: 依赖
COPY web/package.json web/package-lock.json* ./
COPY shared/package.json ../shared/
RUN npm ci
COPY web/ ./
COPY shared/ ../shared/
# v0.21: 前端 Sentry DSN（构建时注入，留空=禁用）
ARG VITE_SENTRY_DSN=
ENV VITE_SENTRY_DSN=$VITE_SENTRY_DSN
RUN npm run build && touch /tmp/.frontend-done

# ─── Stage 2: 预编译后端（需要 devDependencies 里的 typescript）───
# 为什么要预编译而不是运行时 tsx：2026-12-03 实测，同一镜像同样参数下，
#   npx tsx 起服 → 50 个进程 / cgroup current 211.9MB / anon 187.8MB
#   node dist/index.js → 27 个进程 / cgroup current 170.6MB / anon 152.2MB
# 省下的 41MB 全来自 npm exec 包装（81MB 进程）与 tsx loader（57MB 进程）——纯启动开销。
FROM node:22-slim AS server-build
WORKDIR /app/server
# ⚠️ 串行化护栏（2026-12-03 实测踩到）：buildkit 会并行调度互不依赖的阶段。
# 没有这一行时，本阶段的 npm ci + tsc 会与 Stage 1 的 vite build 同时跑（实测日志里
# #19 vite build 与 #22 npm ci 时间线重叠），两个 node 抢内存——1.6GB 机器上就是被内核 kill。
# 拷一个 0 字节标记文件建立依赖边：本阶段必须等前端构建**全部**完成才开始。
COPY --from=frontend-build /tmp/.frontend-done /tmp/.frontend-done
COPY server/package.json server/package-lock.json* ./
# 这里要装 devDeps（typescript），所以不能 --omit=dev
RUN npm ci --no-audit --no-fund
COPY server/ ./
# 只编译不类型检查：类型检查已由 CI / accept.ps1 的 npm run typecheck 覆盖（tsc --noEmit），
# 构建期再跑一遍是重复劳动。--noCheck 正是为此存在（TS 5.6+）。
# 能直接跑的原因：源里 729 个相对 import 全部带 .js 后缀、tsconfig 用 bundler 解析，
# 产物的 import 路径与源码一一对应，node 原生可执行（已实测：起服 + 迁移链全跑通）。
RUN npx tsc --outDir build --rootDir src --noEmit false --declaration false --noCheck
# 运行时脚本（entrypoint 里的 DB 自愈探测）单独编到 build/scripts。
# 必须显式 -p tsconfig.scripts.json：否则 tsc 会读默认 tsconfig 的 include（src/**），
# 与 --rootDir scripts 冲突报 TS6059。
RUN npx tsc -p tsconfig.scripts.json --outDir build/scripts --rootDir scripts \
      --noEmit false --declaration false --noCheck

# ─── Stage 3: 生产运行 ───
FROM node:22-slim
WORKDIR /app

# ⚠️ 小内存机顺序纪律：把前端产物**先**拷进来，再装后端依赖。
# buildkit（日志里的 bake）会并行调度互不依赖的阶段与步骤，前端 vite 构建
# 与后端 npm ci 一旦重叠，两个 node 进程会同时抢内存——1.6GB 的机器上
# 这就是「构建到一半被内核 kill」（failed to execute bake: signal: killed）。
# 这一行 COPY 建立了「Stage 1 全部完成」的依赖边，代价只是把产物提前搬进来（本来也要搬）。
COPY --from=frontend-build /app/web/dist ./web/dist

# 后端依赖（仅 production）
COPY server/package.json server/package-lock.json* ./server/
RUN cd server && npm ci --omit=dev --no-audit --no-fund

# 后端编译产物（不含 TypeScript 源码、不含 devDependencies）
COPY --from=server-build /app/server/build ./server/dist

# 启动脚本
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

# 安全加固批 F6: 非 root 运行
RUN mkdir -p /app/data /app/uploads && chown -R node:node /app/data /app/uploads

EXPOSE 3000
USER node
ENTRYPOINT ["/entrypoint.sh"]
