# ============================================
# 多阶段构建：减小最终镜像体积
# ============================================

# ─── Stage 1: 构建前端 ───
FROM node:22-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS frontend-build
WORKDIR /app/web
# 仅前端构建阶段。旧上限 896 MiB 已会触发 V8 堆耗尽，可用构建参数覆盖。
# 小内存服务器优先拉取预构建镜像，见 docs/运维手册-日常与故障.md。
ARG NODE_OPTIONS=--max-old-space-size=1152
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
FROM node:22-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS server-build
WORKDIR /app/server
# ⚠️ 串行化护栏（2026-12-03 实测踩到）：buildkit 会并行调度互不依赖的阶段。
# 没有这一行时，本阶段的 npm ci + tsc 会与 Stage 1 的 vite build 同时跑（实测日志里
# #19 vite build 与 #22 npm ci 时间线重叠），两个 node 抢内存——1.6GB 机器上就是被内核 kill。
# 拷一个 0 字节标记文件建立依赖边：本阶段必须等前端构建**全部**完成才开始。
COPY --from=frontend-build /tmp/.frontend-done /tmp/.frontend-done
COPY server/package.json server/package-lock.json* ./
# 这里要装 devDeps（typescript），所以不能 --omit=dev；
# better-sqlite3@13 自带 8 平台 prebuilds（gypfile: false），但 node:22-slim 内置 npm 10 仍会因 binding.gyp 触发 node-gyp rebuild，
# 加 --ignore-scripts 直接使用随包预编译产物并收窄构建期供应链攻击面。
RUN npm ci --no-audit --no-fund --ignore-scripts
COPY server/ ./
# 一次编译整个 server（src + scripts），输出 build/src 与 build/scripts 同级。
# 为什么必须同级：scripts/*.ts 里有 `import ... from '../src/shared/backup-paths.js'` 这类
# 跨目录引用。若把 src 编到 build/、scripts 编到 build/scripts/，相对路径就变成
# build/src/...（找不到）——实测报 ERR_MODULE_NOT_FOUND，backup-db / totp-rebind / demo-data
# 三个脚本全废。rootDir=. 保持源码树的相对层级，问题消失。
# --noCheck：类型检查已由 CI / accept.ps1 的 npm run typecheck 覆盖，构建期再跑是重复劳动。
RUN npx tsc -p tsconfig.build.json --outDir build

# ─── Stage 3: 生产运行 ───
FROM node:22-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e
WORKDIR /app

# ⚠️ 小内存机顺序纪律：把前端产物**先**拷进来，再装后端依赖。
# buildkit（日志里的 bake）会并行调度互不依赖的阶段与步骤，前端 vite 构建
# 与后端 npm ci 一旦重叠，两个 node 进程会同时抢内存——1.6GB 的机器上
# 这就是「构建到一半被内核 kill」（failed to execute bake: signal: killed）。
# 这一行 COPY 建立了「Stage 1 全部完成」的依赖边，代价只是把产物提前搬进来（本来也要搬）。
COPY --from=frontend-build /app/web/dist ./web/dist

# 后端依赖（仅 production；better-sqlite3@13 与 sharp 均自带预编译二进制，禁执行任意 install script）
COPY server/package.json server/package-lock.json* ./server/
RUN cd server && npm ci --omit=dev --no-audit --no-fund --ignore-scripts

# 后端编译产物（不含 TypeScript 源码、不含 devDependencies）
COPY --from=server-build /app/server/build ./server/dist

# 启动脚本
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

# 安全加固批 F6: 非 root 运行
RUN mkdir -p /app/data /app/uploads && chown -R node:node /app/data /app/uploads

# 镜像瘦身 + 攻击面收窄（2026-12-05 漏洞扫描批）：
# 删掉基础镜像自带的 npm / corepack / yarn。依据三条实测：
#   1) 运行链只用 node——entrypoint.sh 结尾 exec node dist/src/index.js，healthcheck 也是 node -e；
#      构建期需要的 npm 只活在 stage1/2，最终镜像里的 19MB npm CLI 从不执行。
#   2) Scout 实测 commission-web:latest 的 126 条 CVE 里，46 条落在
#      /usr/local/lib/node_modules/npm/node_modules/*，其中包含全镜像唯一 1 个 critical（cross-spawn）；
#      删掉后 103 → 58 条、critical 6 → 0（原始 sarif 见 AGENTS/scan-20261205/）。
#   3) 这 46 条没有一条能被"升级应用依赖"消除——它们属于包管理器自身，只有删或换 base 两条路。
# 代价（已同步文档）：容器内不再有 npm/npx，手工运维命令从
#   docker exec ... npx tsx scripts/x.ts  改为  docker exec ... node dist/scripts/x.js
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
           /opt/yarn* /usr/local/bin/yarn /usr/local/bin/yarnpkg

EXPOSE 3000
USER node
ENTRYPOINT ["/entrypoint.sh"]
