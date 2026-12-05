# 开发自参考 · 目录树与 API/数据模型清单（v0.19 快照，2026-12-05 归档）

> **来源**：从 `docs/开发自参考.md` 整节搬出（原文原样，未改动一字）；搬迁缘起是该文 777 行/63KB 过臃肿，
> 且这几节的时效性早已被 `AGENTS.md` 标注「可能过时、不可直接引用」。
> **为什么不删**：它是 2026-09 时点的目录/端点/表结构快照，追溯历史设计时有用；但**现行事实源不是它**——
> 目录以代码与 `ls` 为准，端点以 `server/src/features/**/*.routes.ts` 为准，表与迁移以
> `server/src/db/migrations/index.ts` 与 `docs/CONTEXT.md` 为准。

---

## 目录结构（v0.19）
```
artist-commission/
├── docker-compose.yml          # 两个服务：web（healthcheck）+ caddy（depends_on healthy）
├── Dockerfile                  # 多阶段构建：node:22-slim 前端构建 → 生产运行
├── Caddyfile                   # 标准反向代理 → web:3000（C48：统一路径，不做子域名）
├── entrypoint.sh               # 容器启动：check-db.ts 预检 → npx tsx src/index.ts 启动（不依赖 CWD）
├── .env.example                # 环境变量模板
├── .gitignore                  # node_modules / dist / data / uploads / .env / *.db
├── .dockerignore               # 排除构建无关文件
├── server/
│   ├── package.json
│   ├── vitest.config.ts        # 测试配置（内存DB、串行执行、隔离 DB_PATH + UPLOAD_DIR）
│   ├── tests/                  # 后端测试（1589 用例，134 文件 + setup.ts）
│   │   ├── setup.ts            # 共享：内存数据库 + 显式建表 + seed 工具
│   │   ├── order.service.test.ts       # 订单核心
│   │   ├── pricing.service.test.ts     # 价格计算器
│   │   ├── price-utils.test.ts         # 价格工具函数
│   │   ├── workflow.service.test.ts    # 流程与比例
│   │   ├── auth.service.test.ts        # 认证服务
│   │   ├── auth-token.test.ts          # Token/Cookie 认证
│   │   ├── artist.service.test.ts      # 画师服务
│   │   ├── artist-delete.test.ts       # 画师删除/Token 失效
│   │   ├── admin.service.test.ts       # 管理员服务
│   │   ├── admin.routes.test.ts        # 管理员路由层
│   │   ├── routes.test.ts              # 路由层（鉴权/越权/限流/错误码）
│   │   ├── platform-routes.test.ts     # 平台配置路由
│   │   ├── upload.routes.test.ts       # 上传路由
│   │   ├── validate.test.ts            # 输入校验
│   │   ├── greeting.service.test.ts    # 问候语
│   │   ├── guestbook.test.ts           # 留言板
│   │   ├── guestbook-hidden.test.ts    # 留言板 hidden 画师
│   │   ├── announcement-like.test.ts   # 公告 + 点赞
│   │   ├── dashboard.test.ts           # 仪表盘
│   │   ├── extra-items.test.ts         # 附加工作项
│   │   ├── batch-buffer.test.ts        # 名额与缓冲
│   │   ├── speech.test.ts              # 节点话术
│   │   ├── health.test.ts              # 系统自检
│   │   ├── rate-limit.test.ts          # 滑动窗口限流
│   │   ├── platform.test.ts            # 平台配置
│   │   ├── date-utils.test.ts          # 日期工具
│   │   ├── totp.test.ts / totp-login.test.ts  # TOTP 实现 + 登录（REQ-027）
│   │   ├── style*.test.ts / tier-*.test.ts / v37-style-unify.test.ts  # 画风档位（REQ-024）
│   │   ├── publish-artwork.test.ts / cover.test.ts  # 发布为作品/封面（REQ-022 F1）
│   │   ├── pricing-engine.test.ts / pricing-phase2.test.ts / price-guard.test.ts  # 计价引擎
│   │   ├── security-dto.test.ts / security-failfast.test.ts / init-failfast.test.ts  # 安全
│   │   ├── migration-v38/v40/v41/v43.test.ts  # 关键迁移健壮性
│   │   └── ...（共 225 个测试文件，完整清单见下方「用例覆盖」表）
│   └── src/
│       ├── index.ts            # 启动入口（调用 buildApp + listen）
│       ├── app.ts              # Fastify 应用工厂（路径基于 __dirname，不依赖 CWD）
│       ├── db/
│       │   ├── connection.ts   # SQLite 连接（WAL + foreign_keys，:memory: 安全）
│       │   ├── init.ts         # 建表 SQL + 版本化迁移（v1~v89，当前最新 v89）
│       │   └── seed.ts         # 种子数据（2个测试画师）
│       ├── features/           # ⭐ Feature-based 目录（routes 不含裸 SQL）
│       │   ├── auth/
│       │   │   ├── auth.service.ts   # TOTP 动态口令登录 + HMAC 会话（REQ-027）
│       │   │   ├── totp.ts           # TOTP RFC 6238 实现（REQ-027）
│       │   │   └── auth.routes.ts    # verify / me / logout
│       │   ├── artist/
│       │   │   ├── artist.service.ts # 画师/档位/作品/须知/公告/点赞 CRUD
│       │   │   ├── artist.routes.ts  # 公开主页 + 后台 CRUD + 点赞 + GET /api/artists
│       │   │   ├── greeting.service.ts # 问候语抽取 + CRUD（v0.7.1）
│       │   │   ├── workflow.service.ts # 流程与比例 CRUD + 不变式校验（v0.8.0）
│       │   │   ├── dashboard.service.ts # 仪表盘数据（收入/待办/活动流，v0.18）
│       │   │   └── dashboard.routes.ts  # 仪表盘 API（v0.18）
│       │   ├── order/
│       │   │   ├── order.routes.ts   # 下单/查询/管理/交付（全部走 service）
│       │   │   ├── order.service.ts  # 订单核心入口（v0.16 拆分后为协调层）
│       │   │   ├── order-workflow.service.ts # 流程状态机（v0.16 拆分）
│       │   │   ├── order-gallery.service.ts  # 图库/参考图/焦点图（v0.16 拆分）
│       │   │   ├── order-queue.service.ts    # 队列/排序/名额/递补（v0.16 拆分）
│       │   │   └── order-stats.service.ts    # 统计/收入（v0.16 拆分）
│       │   ├── pricing/
│       │   │   ├── pricing.service.ts # 价格计算器（增项/倍率/ breakdown，v0.9.0）
│       │   │   └── pricing.routes.ts  # 增项/倍率 CRUD + 公开计算（v0.9.0）
│       │   ├── guestbook/
│       │   │   ├── guestbook.service.ts # 留言板 CRUD + 审核（v0.19）
│       │   │   └── guestbook.routes.ts  # 公开留言 + 画师审核 + 管理员删除（v0.19）
│       │   ├── upload/
│       │   │   └── upload.routes.ts  # 图片/参考图/交付文件上传（uploadDir 由 app.ts 传入）
│       │   └── admin/
│       │       ├── admin.service.ts  # 全局统计查询
│       │       ├── admin.routes.ts   # 画师 CRUD + 全局统计 + 代理路由 + 回收站 + 留言管理
│       │       ├── health.service.ts # 系统自检 8 项检查（v0.19）
│       │       └── health.routes.ts  # 自检触发 + 诊断包下载（v0.19）
│       └── shared/             # 跨 feature 共用
│           ├── validate.ts     # clamp + isValidQq
│           ├── errors.ts       # AppError 类 + E 常量枚举（~50 个错误码）
│           ├── file-sign.ts    # HMAC 签名 URL（v0.7.1）
│           └── middleware/
│               ├── auth.ts     # requireAuth + requireAdmin + requireOwnOrder
│               └── rate-limit.ts # 滑动窗口限流器（v0.19 从固定窗口升级）
├── web/
│   ├── package.json
│   ├── vite.config.ts          # 开发代理 /api → localhost:3000
│   ├── index.html
│   └── src/
│       ├── main.ts             # Vue + Pinia + i18n + ElementPlus + Router + 全局 errorHandler
│       ├── App.vue             # ElConfigProvider(动态locale) + 全局CSS变量(亮/暗)
│       ├── api/index.ts        # fetch 请求核（modules/http.ts）+ 所有 API 函数（统一入口）
│       ├── router/index.ts     # 路由表（/artist/:subdomain 参数化）+ 守卫 + 404 catch-all
│       ├── i18n/index.ts       # vue-i18n 实例 + setLocale()（localStorage 持久化）
│       ├── constants/
│       │   └── order.ts        # 订单状态/优先级常量
│       ├── locales/
│       │   ├── zh-CN.ts        # 中文语言包
│       │   └── en.ts           # 英文语言包
│       ├── stores/
│       │   ├── artist.ts       # Pinia store：token/profile/stats
│       │   └── theme.ts        # 主题 store：base(auto/light/dark) + accent(1-5) + matchMedia
│       ├── composables/        # 模板共享逻辑层（v0.10.0）
│       │   ├── useArtistData.ts  # 数据适配（imgUrl/statusText/socialLinks/heroArtwork）
│       │   ├── usePalette.ts     # html[data-palette] 设置/清理
│       │   ├── usePasteUpload.ts # 粘贴上传（v0.11，3 处接入）
│       │   ├── useScrollReveal.ts # 滚动渐入（IO + MutationObserver）
│       │   ├── useSignatureRefresh.ts # 签名 URL 自动续期（v0.13，10min 轮询 + @error 兜底）
│       │   ├── useStickyCta.ts   # 吸底 CTA 可见性
│       │   ├── useOrderForm.ts   # 约稿表单逻辑抽取（v0.16，页面纯布局化）
│       │   └── useSlideConfirm.ts # 滑动确认交互（v0.13 看板取消滑块）
│       ├── utils/
│       │   ├── sanitize.ts     # HTML 消毒（白名单标签+属性）
│       │   ├── datetime.ts     # 时区工具（formatDateTime/formatDateTimeShort）
│       │   ├── date.ts         # 日期工具（截稿日计算等，v0.15）
│       │   ├── price.ts        # 价格格式化工具（v0.16）
│       │   ├── order-status.ts # 订单状态映射（v0.16）
│       │   ├── platform.ts     # 平台链接识别（图标自动匹配，v0.17）
│       │   └── dashboard-normalize.ts # 仪表盘数据标准化（v0.18）
│       ├── styles/
│       │   ├── theme.css       # 语义变量 + 5色 data-accent + EP 覆写（v0.7.1）
│       │   ├── palettes.css    # 4 配色 × 亮暗 --pal-* 变量（v0.10.0）
│       │   └── templates.css   # 滚动渐入 keyframes + 排版工具类（v0.10.0）
│       ├── assets/
│       │   ├── logo.webp       # 平台 Logo（400×400）
│       │   └── fonts/
│       │       ├── wencai/     # 霞鹜文楷 woff2 分包（两级分层：00 首屏层 + 01-06 动态层）
│       │                     # 注：noto/ 已于 2026-12-05 删除（自托管仅 400 单字重，改走系统字体）
│       ├── components/
│       │   ├── ArtistLayout.vue  # 后台布局：侧边栏+顶栏+响应式+ThemePicker
│       │   ├── ThemePicker.vue   # 主题选择器：底色三选+主色五选（v0.7.1）
│       │   ├── ThemeToggle.vue   # 旧版主题切换（保留兼容，逐步弃用）
│       │   ├── Disclaimer.vue    # 平台免责声明
│       │   ├── templates/        # 模板共享组件（v0.10.0）
│       │   │   ├── TplHero.vue       # 头部（variant: banner/fullscreen/split）
│       │   │   ├── TplTierGrid.vue   # 档位网格（featured + addons 插槽）
│       │   │   ├── TplGallery.vue    # 画廊（masonry 瀑布流，v0.19 统一）
│       │   │   ├── TplRules.vue      # 须知 v-html
│       │   │   ├── TplStickyCta.vue  # 吸底约稿条
│       │   │   └── TplStatusBadge.vue # 状态徽章
│       │   ├── shared/
│       │   │   ├── WorkflowOverviewStrip.vue # 流程预览条（客户端+后台复用，v0.8.0）
│       │   │   ├── OrderTimeline.vue         # 活动时间线（状态+备注混排，v0.15）
│       │   │   ├── ArtworkLikeButton.vue     # 作品点赞按钮（心形动画+localStorage 去重，v0.19）
│       │   │   ├── TplAnnouncement.vue       # 小公告展示（📢+过期自动消失，v0.19）
│       │   │   └── TplGuestbook.vue          # 留言板墙（先审后显+画师回复，v0.19）
│       │   ├── admin/
│       │   │   └── GreetingTable.vue       # 问候语表格组件（通用/专属复用，v0.8.0）
│       │   └── artist/
│       │       ├── WorkflowPaymentEditor.vue # 流程节点编辑+Q弹比例条（v0.8.0）
│       │       ├── PaymentBar.vue          # 比例条可视化（拖拽调节，v0.8.0）
│       │       ├── StageListView.vue       # 流程节点列表（拖拽排序，v0.8.0）
│       │       ├── AddonManager.vue        # 增项管理（v0.9.0）
│       │       ├── MultiplierManager.vue   # 倍率管理（v0.9.0）
│       │       └── dashboard/              # 仪表盘组件（v0.18）
│       │           ├── RevenueChart.vue    # 收入统计柱状图（月/周）
│       │           ├── TodoList.vue        # 合并待办（截稿+pending+revision）
│       │           ├── ActivityFeed.vue    # 活动流时间线
│       │           ├── SlotOverview.vue    # 名额概览
│       │           ├── StatCards.vue       # 今日统计卡片
│       │           ├── GreetingHero.vue    # 问候语头部
│       │           └── QuickActions.vue    # 快捷操作
│       ├── views/
│           ├── client/         # 客户端：主页/下单/查进度/交付下载
│           │   └── templates/  # 4 个布局：ArtistHomeClassic/Gallery/Folio/Atelier.vue
│           ├── artist/         # 画师后台：登录/仪表盘/排期/订单/录单/设置/价格/作品/须知
│           └── admin/          # 管理员：面板/画师管理/问候语/默认流程/画师详情抽屉/系统自检
│               └── HealthCheck.vue # 系统自检页（8 项检查+诊断包下载，v0.19）
├── uploads/                    # 上传文件存储（Docker volume 持久化）
└── docs/                       # 文档
    ├── 画师使用说明书.md
    ├── 维护说明书.md
    ├── 开发自参考.md            # 本文件
    ├── 开发→生产切换指南.md
    ├── CONTEXT.md              # 项目术语表
    ├── changelog.md            # 变更日志（1.0 时代活档；v0.x 已分册至 changelog-archive/）
    ├── OPS.md                  # 运维手册（备份/恢复/重建）
    ├── soul/                   # 角色系统提示词
    ├── specs/                  # 活跃设计规格
    ├── comms/                  # 角色间通信文件
    └── archive/                # 已完成/过时文档归档
```

---

---

## API 端点速查

### 公开
| 方法 | 路径 | 说明 |
|------|------|------|
| GET | /api/health | 健康检查 |
| GET | /api/artists | 所有画师公开列表（首页） |
| GET | /api/artists/:subdomain | 画师公开主页（含 announcement） |
| POST | /api/orders | 客户自助下单 |
| GET | /api/orders/track/:orderNo?qq=xxx | 查询进度（需QQ验证，响应含 workflowStages + currentStageId） |
| GET | /api/orders/delivery/:orderNo | 交付文件 |
| GET | /api/orders/my?qq=xxx | 凭QQ查订单列表 |
| GET | /api/orders/lookup?qq=xxx | 检查QQ是否有订单 |
| GET | /api/artists/:subdomain/workflow | 画师流程预览（客户端可见，v0.8.0） |
| POST | /api/upload/reference | 参考图上传（备用） |
| GET | /api/files/:path | 签名文件访问（HMAC + 15min，v0.7.1） |
| POST | /api/public/artworks/:id/like | 作品点赞 +1（v0.19） |
| DELETE | /api/public/artworks/:id/like | 取消点赞 -1（v0.19） |
| POST | /api/public/artist/:subdomain/messages | 客户留言（v0.19） |
| GET | /api/public/artist/:subdomain/messages | 公开留言列表（仅 approved，v0.19） |
| GET | /api/public/pricing/:subdomain | 定价器公开数据（增项+倍率，v0.9.0） |
| POST | /api/public/calculate-price | 计算价格（v0.9.0） |

### 认证（REQ-027 TOTP 动态口令登录）
| 方法 | 路径 | 说明 |
|------|------|------|
| POST | /api/auth/verify | QQ号 + TOTP 动态码登录（限流 10次/5分钟，错 5 次锁 15 分钟） |
| GET | /api/auth/me | 当前画师信息 |
| POST | /api/auth/logout | 登出（token_version 递增，全旧会话失效） |

### 画师后台（Bearer Token / httpOnly Cookie）
| 方法 | 路径 | 说明 |
|------|------|------|
| GET/PUT | /api/artist/profile | 资料读写（含 announcement/announcementExpiresAt） |
| GET/POST | /api/artist/tiers | 档位列表/创建 |
| PUT/DELETE | /api/artist/tiers/:id | 档位修改/删除 |
| GET/POST | /api/artist/artworks | 作品列表/创建 |
| DELETE | /api/artist/artworks/:id | 删除作品 |
| GET/PUT | /api/artist/rules | 须知读写 |
| GET | /api/artist/orders | 订单列表（?status=筛选） |
| GET | /api/artist/queue | 排期队列 |
| GET | /api/artist/orders/upcoming-deadlines | 截稿日列表（v0.15） |
| GET | /api/artist/orders/:id | 订单详情 |
| POST | /api/artist/orders/manual | 手动录单 |
| PUT | /api/artist/orders/:id/status | 改状态 |
| PUT | /api/artist/orders/:id/priority | 改优先级 |
| PUT | /api/artist/orders/:id/deadline | 设置截稿日（v0.15） |
| PUT | /api/artist/orders/:id/price | 修改最终价格+报价字符串（v0.11） |
| PUT | /api/artist/orders/:id/focus-image | 设置焦点图（off/small/large，v0.11） |
| PUT | /api/artist/orders/:id/stage | 推进流程节点（stageId=null 关闭跟踪，v0.13） |
| PUT | /api/artist/orders/:id/stage-back | 回退流程节点（打回修改，v0.13） |
| PUT | /api/artist/orders/:id/track-on | 启用流程跟踪（v0.14） |
| POST | /api/artist/orders/:id/references | 追加参考图到订单图库（v0.12） |
| DELETE | /api/artist/orders/:id/references/:refId | 删除参考图（联动清理焦点图，v0.11） |
| PUT | /api/artist/queue/reorder | 拖拽排序 |
| POST | /api/artist/orders/:id/notes | 添加备注（可附图） |
| DELETE | /api/artist/orders/:id/notes/:noteId | 删除备注（v0.15，系统备注 403） |
| POST | /api/artist/orders/:id/deliver | 上传交付 |
| POST | /api/artist/orders/:id/extra-items | 添加附加工作项（v0.17） |
| DELETE | /api/artist/orders/:id/extra-items/:itemId | 删除附加工作项（v0.17） |
| POST | /api/artist/orders/:id/promote | 排队订单递补（v0.17） |
| POST | /api/artist/refresh-signatures | 批量刷新签名 URL（v0.13） |
| GET | /api/artist/stats | 仪表盘统计 |
| GET | /api/artist/dashboard/revenue | 收入统计（月/周，v0.18） |
| GET | /api/artist/dashboard/todo | 合并待办（v0.18） |
| GET | /api/artist/dashboard/activity | 活动流（v0.18） |
| GET | /api/artist/greeting | 问候语抽取（v0.7.1） |
| GET | /api/artist/workflow | 流程节点列表（v0.8.0） |
| POST | /api/artist/workflow | 添加流程节点（v0.8.0） |
| PUT | /api/artist/workflow/:id | 编辑节点/切换收款/话术模板（v0.8.0/v0.18） |
| DELETE | /api/artist/workflow/:id | 删除节点（有活跃订单→400，v0.19） |
| PUT | /api/artist/workflow/reorder | 流程拖拽排序（v0.8.0） |
| PUT | /api/artist/workflow/payment | 批量保存比例（v0.8.0） |
| POST | /api/artist/workflow/reset | 恢复默认流程模板（v0.8.0） |
| GET | /api/artist/messages | 留言列表（画师端，v0.19） |
| PUT | /api/artist/messages/:id/approve | 审核通过留言（v0.19） |
| PUT | /api/artist/messages/:id/reject | 拒绝留言（v0.19） |
| PUT | /api/artist/messages/:id/reply | 回复留言（v0.19） |
| ~~GET/POST /api/artist/addons 等 6 端点~~ | **已删除**（v0.36 C-1，旧增项管理 API，前端零消费） |
| GET/POST | /api/artist/multipliers | 倍率列表/创建（v0.9.0） |
| PUT/DELETE | /api/artist/multipliers/:id | 倍率修改/删除（v0.9.0） |
| POST | /api/upload/image | 上传图片 |
| POST | /api/upload/deliverable | 上传交付文件 |

### 管理员（ADMIN_QQ）
| 方法 | 路径 | 说明 |
|------|------|------|
| GET | /api/admin/artists | 所有画师 |
| POST | /api/admin/artists | 添加画师（重复 qq/subdomain→400，v0.19） |
| DELETE | /api/admin/artists/:id | 移除画师（软删除 + token_version 递增） |
| GET | /api/admin/artists/:id/orders | 画师订单列表代理 |
| PUT | /api/admin/artists/:id/status | 画师状态修改 |
| GET | /api/admin/stats | 全局统计 |
| GET | /api/admin/recycle-bin | 回收站文件列表（v0.16） |
| DELETE | /api/admin/recycle-bin | 清空回收站（v0.16） |
| POST | /api/admin/transfer | 管理员转让（限流+Schema） |
| GET/POST | /api/admin/greetings | 通用问候语库（v0.7.1） |
| PUT/DELETE | /api/admin/greetings/:id | 编辑/删除问候语（v0.7.1） |
| GET/POST | /api/admin/artists/:id/greetings | 画师专属问候语（v0.7.1） |
| PUT/DELETE | /api/admin/artists/:id/greetings/:gid | 编辑/删除专属问候语（v0.7.1） |
| GET/PUT | /api/admin/default-workflow | 默认流程模板（v0.8.0） |
| POST | /api/admin/default-workflow/reset | 重置出厂模板（v0.8.0） |
| GET/POST | /api/admin/artists/:id/workflow | 画师流程查看/添加节点（v0.8.0） |
| PUT/DELETE | /api/admin/artists/:id/workflow/:sid | 编辑/删除画师节点（v0.8.0） |
| PUT | /api/admin/artists/:id/workflow/reorder | 画师节点排序（v0.8.0） |
| PUT | /api/admin/artists/:id/workflow/payment | 画师比例保存（v0.8.0） |
| GET/PUT | /api/admin/artists/:id/profile | 画师资料代理（v0.8.0） |
| GET/POST | /api/admin/artists/:id/tiers | 档位代理（v0.8.0） |
| PUT/DELETE | /api/admin/artists/:id/tiers/:tid | 档位修改/删除代理（v0.8.0） |
| GET/POST | /api/admin/artists/:id/artworks | 作品代理（v0.8.0） |
| DELETE | /api/admin/artists/:id/artworks/:aid | 删除作品代理（v0.8.0） |
| GET/PUT | /api/admin/artists/:id/rules | 须知代理（v0.8.0） |
| GET | /api/admin/messages | 跨画师留言列表（含 artist_name，v0.19） |
| DELETE | /api/admin/messages/:id | 强制删除留言（v0.19） |
| POST | /api/admin/artists/:id/totp/bind-init | TOTP 绑定第一步：生成密钥+二维码（REQ-027；DEV 模式附 `_dev_secret` 明文） |
| POST | /api/admin/artists/:id/totp/bind-confirm | TOTP 绑定第二步：验画师 6 位码完成绑定（REQ-027） |
| POST | /api/admin/artists/:id/totp/reset | TOTP 重置：旧密钥失效，须重新绑定（REQ-027 R5） |
| GET | /api/admin/health | 系统自检（8 项检查，v0.19） |
| GET | /api/admin/health/download | 诊断包下载（v0.19） |

---

## 数据库表

artists（含 artist_code, deleted_at, token_version, template_id, palette_id, dashboard_default_panel, revision_note, custom_links, status 四态 open/full/break/hidden, accent_color, platform_urls, inspiration_tags, batch_limit, buffer_limit, queue_count, announcement, announcement_expires_at）, artworks（含 like_count）, commission_rules, orders（含 client_qq, artist_code, quote_snapshot, final_price_cents, focus_image_path, focus_image_mode, current_stage_id, deadline, order_template_id）, order_references（含 source 字段：client/artist）, order_notes（含 image_path 字段）, deliverables, platform_config, greeting_templates（通用+画师专属问候语，artist_id NULL=通用）, artist_workflow_stages（含 takes_payment/basis_points/speech_template）, default_workflow_template, order_payment_installments, order_price_breakdown（价格计算器明细）, order_previews（过程稿，v81）/ preview_uploads（v82）, order_extra_items（附加工作项：order_id/name/price_type/price_value/sort_order）, guestbook_messages（留言板：artist_id/nickname/content/status/artist_reply/replied_at/deleted_by_admin）, artist_showcase（门户展示位，v88：artist_id/sort_order/created_at）, artist_exposure_daily（展示位曝光按天计数，v89：artist_id/day/kind/surface/count）, schema_migrations（版本化迁移记录，v1~v89）
> 注：旧增项表 addon_tiers/price_addons 已随迁移 v43 清退（DROP，2026-08-05 用户拍板）；档位表 price_tiers 与倍率表 price_multipliers 已随 v50 清退（DROP，2026-08-09 SPEC-PRICE-2，均为测试垃圾数据），价格计算器明细现走 order_price_breakdown，档位改由画风/尺寸模型承载。

### 迁移版本速查
| 版本 | 内容 |
|------|------|
| v1~v4 | 基础表 + artist_code + token_version + price_snapshot |
| v5 | workflow_stages + default_template + order_payment_installments |
| v6 | greeting_templates |
| v7 | artists.deleted_at |
| v8 | artists.template_id + custom_page_path |
| v9 | price_addons/addon_tiers/price_multipliers/order_price_breakdown |
| v10 | artists.palette_id |
| v11 | orders +4（quote_snapshot/final_price_cents/focus_image_path/focus_image_mode）+ artists +2（dashboard_default_panel/revision_note） |
| v12 | artists.custom_links + order_references.source + order_notes.image_path |
| v13 | 登录码表重建（expires_at DATETIME→INTEGER；该表已随迁移 v41/REQ-027 移除） |
| v14 | orders.current_stage_id + artists.status CHECK 扩展（加 hidden） |
| v15 | artists.accent_color + orders.deadline + idx_orders_deadline |
| v16 | orders.order_template_id |
| v17 | artists.platform_urls + artists.inspiration_tags |
| v18 | order_extra_items 表 |
| v19 | artists.batch_limit + buffer_limit + queue_count |
| v20 | artist_workflow_stages.speech_template |
| v21 | artists.announcement + announcement_expires_at + artworks.like_count |
| v22 | guestbook_messages 表 + 索引 |
| v23 | artists.monthly_quota（月度额度池，NULL=不限） |
| v24 | orders.paid_total_cents + order_payments 表（额度池实收） |
| v25 | price_tiers.visibility（档位三态 visible/showcase/hidden） |
| v26 | artists.quick_actions（快捷按钮 JSON） |
| v27 | artworks.is_cover（封面指定） |
| v28 | artist_workflow_stages.random_template（节点话术随机开关） |
| v29 | orders.start_date（开工日） |
| v30 | artworks.width/height（瀑布流零跳动） |
| v31 | artworks.cover_order（多封面轮播顺序） |
| v32 | discount_codes 表 + artists.discount_enabled（折扣码） |
| v33 | order_payment_installments.paid_cents（节点实收） |
| v34 | guestbook_messages.language（留言语言，REQ-021 F8） |
| v35 | order_activity_logs 表（操作日志，REQ-021 F1） |
| v36 | 多画风模型（addon_templates/art_styles/style_sizes/style_addons/size_addon_overrides，REQ-023） |
| v37 | 画风档位统一（style_sizes 带图/描述/天数 + artists.multi_style_enabled + artworks.description + artwork_size_tags，REQ-024） |
| v38 | artists.status CHECK 重做加 hidden（事务外执行，v38 事故教训） |
| v39 | order_price_entries 表（动态计价账本，REQ-025 一阶段） |
| v40 | order_payment_installments.locked/locked_reason（锁价持久化，REQ-025 二阶段） |
| v41 | TOTP 登录（artists.totp_* 列 + DROP login_codes 表，REQ-027） |
| v42 | social_platforms 表（外链平台，REQ-022 F2） |
| v43 | 旧增项体系清退（DROP addon_tiers + price_addons，事务外+关FK，用户拍板） |
| v44~v82 | 后续迁移（截至 2026-11-22 现行 v82，v50 清退 price_tiers/price_multipliers、v81 过程稿、v82 preview_uploads），明细见 `server/src/db/migrations/` 与 STATUS.md |

---
