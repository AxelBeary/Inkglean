# 全局状态（一号维护，其他角色只读）

## 看板（2026-12-05 刷新）

- **HEAD 与推送**：`d387e2c5`（全栈审计核验与 25 项实锤缺陷清零，**本地提交、未推 origin**）
- **线上**：✅ **已恢复**（shihui.lustbuffwerewolfspeedtest.cfd，root/login/artists/legal/health 全 200；12-04 实测）
- **基线**：master `d387e2c5`；迁移 **v89**；server **2542** / web **1795** / desktop **709** / shared **74** / e2e 15
- **门禁**：`accept.ps1` **二十二道全绿** @ `d387e2c5`（**150s**）
- **安全告警**：dependabot open = **0**；open PR = **0**；open issue = **0**
- **发版**：Release latest = **v1.2.0**；桌面端 U33 已于 11-28/29 跑通（`desktop-v0.2.0` / `desktop-latest`）
- **镜像**：`ghcr.io/axelbeary/inkglean:latest`（预编译版）
- **在途**：无。25 项实锤高危缺陷已清零，待拍板下一波功能与性能路线（字体分包/占位真图/开源提案）
- 🔴 **公网部署注意**：`platform_config.admin_qq` 必须非空（否则全站无人是管理员，静默 403）

**下一步**：① 字体分包减重（3.68MB）与 `/for-artists` 3 张占位图换真图 ② 开源生态提案小步拍板 ③ 下个 `desktop-v*` 实测 `--latest=false` 与真机静默更新 ④ 服务器同步更新镜像

## 2026-12-05（十一）🛡️ 全栈审计核验与 25 项实锤缺陷清零（已收口）

- **来源与纪律**：整理本机总册 + 外部深度除虫包（声称 52 项）+ 开源生态侦察包（46 提案），统一归口 `AGENTS/research-brief-20261205/`
- **五路源码核验**：逐条对照 `aacf72ab` 真实源码，剔除 12 项误报/幻觉，拦下 7 个含退化或漏项的外部补丁，锁定 25 项零歧义实锤缺陷
- **核心修复（`d387e2c5`，50 files，纯新增 42 例单测 + 4 例门禁自检）**：
  - **隐私合规（A01-01/A03-01）**：取消单补写 `completed_at`；满 90 天终态单同事务清 `order_references`/`reference_uploads`/`focus_image_path` 并保护跨单复用
  - **交付防丢（A07-01）**：新增 `inAppBrowser.ts` + 纸墨 `InAppBrowserDialog.vue`，微信/手Q/微博内置浏览器点下载前置拦截引导，不消耗一次性 `nonce`
  - **门禁与安全（A10-01/02、A01-02/03/04、A02-01/02/03）**：`check-test-tamper` 补多行匹配器白名单与新增跳过拦截；全仓统一 `isAdminQq`；SPA 缺文件返 503；Step-Up 防时钟超前并兼容数字戳
  - **订单/日历/前端/桌面（A03-04/05、A04-04 时区、A05/06/07/08/09/10）**：修 ICS UTC+8 截稿提前 1 天、`OrderDetail` 乐观锁防 409、算价防抖竞态、桌面账本校验与悬浮窗跨窗同步
- **变异与门禁**：4 项核心变异检查均命中变红；新弹窗布局量测 0 野生圆角/0 离栅；`pwsh scripts/accept.ps1` **二十二道全绿**（**150s**），详见 `docs/comms/evidence/证据-全栈审计除虫批-20261205.md`
- **基线同步**：`accept-baseline.json` 同步至 server **2542** / web **1795** / desktop **709** / shared **74** / e2e 15；顺带订正看板 U33 已发版事实与门户视觉口径落盘

## 2026-12-04（十）✨ 门户三页视觉动效与画师互动体验升级（已收口）

- **范围**：主页 `/`、画师介绍页 `/for-artists`、全部画师目录 `/artists`（`15b2fd75`，纯前端，未改动 `theme/palettes/templates/artist-tokens` 四份底盘样式）
- **主页 `/`**：
  - 去除鼠标光圈；左纸墨工坊（横格宣纸 + 霞鹜文楷 + 三枚案头手账笺 + 方角按钮）与右现代画廊（四张画风切片卡 + 发光白胶囊）强对比
  - 新增 42%~58% 中缝均衡缓冲区（鼠标居中回正 50/50）、静态微呼吸、滚过首屏后的毛玻璃快捷导航与阅读进度条，以及 375px 移动端上下分屏兜底
- **画师介绍页 `/for-artists`**（逐字保留 REQ-044:27 定稿话术，仅描述已上线真实能力）：
  - 首屏右侧新增可交互 Dashboard 缩影（挂牌翻牌 + 排期进度点击推进）
  - 新增 4 大真实后台互动沙盒（双屏同步 + 一次性下载锁、排期真拖拽 + 撤销、SPEC-PRICE-2 实时算价器、4 版式 × 5 墨色换装）与 18 项工具箱（含小票/吃什么彩蛋）
  - 体验馆按 800 行防阀拆分为 1 壳 + 4 子面板（`components/client/for-artists/`）
- **画师目录 `/artists`**：统一毛玻璃吸顶顶栏、状态筛选滑动指示胶囊、列表平滑过渡、骨架屏流光、破图首字降级与双向快览抽屉动效
- **极端与布局自检**：
  - `usePortalReveal` 覆盖 `prefers-reduced-motion`、打印态与滚动同步兜底；中/英双语 1440px 与 375px 两轮实机截图验收清零英文标题遮挡
  - `huiyue-layout-audit`（22 个文件）：圆角族 2、野生圆角 0、离栅间距 0、阻塞 false
- **回归与变异验证**：新增 `PortalMotionUpgrade.test.ts`（6 例）；临时破坏算价器百分比公式后用例立即变红（¥1200 ≠ ¥1168），还原后全绿
- **门禁实测**：`pwsh scripts/accept.ps1` **二十二道全绿** @ `15b2fd75`（141s）；报告见 `AGENTS/workspace/temp/accept-master-20261204-200418.md`
- **铁面排错清零（`e0cfb94a`）**：独立只读子代理查出 4 阻塞 8 重要缺陷，已全部修复并通过暗色×中英正式构建截图实检：
  - 主页补 `.portal-scope` 解决暗色白底浅字；中缝 50% `mouseenter` 与触屏笔记本防锁死；拆出 `PortalSplitBackdrop` 令 `PortalSplit` 降至 674 行
  - 画师目录滑条消除首屏偏移并响应语言切换与 `ResizeObserver`；`LabQueuePanel` 补齐 Firefox 拖拽与空态；`ForArtists` 4 处细节口径对齐真实后台
  - 回归扩至 12 例；`pwsh scripts/accept.ps1` **二十二道全绿** @ `e0cfb94a`（**161s**）；报告见 `AGENTS/workspace/temp/accept-master-20261204-203006.md`
- **基线同步**：`accept-baseline.json` web 1769 → **1781**（+12）；其余四端不变，**本地提交、未推 origin**

## 2026-12-04（九）📡 Sentry 实案 NODE-M：测试噪声被上报成线上错误（已修）

- **现象**：Sentry 连收两条同源告警，均 environment=test、release=1.2.0
  - **NODE-M** `SqliteError: B7_SIMULATED_DELETE_FAILURE`（`DELETE /api/admin/addon-templates/:id`）
  - **NODE-N** `Error: boom raw internal detail`（`catch-all-unify.test.ts:18`）
- **共同点**：都是**测试夹具故意抛的异常**（前者断言 500，后者是 catch-all 统一处理用例），被当成线上未处理错误
- **定性**：异常本身是**测试故意造的**——`TC-B7-AT-04` 用 SQLite 触发器模拟删除失败并断言 500（`admin-addon-templates.test.ts:304-313`），属设计内行为；问题在它不该进生产项目
- **根因**：`db/connection.ts:10` 的 dotenv 在测试进程里加载了仓库真实 `.env`（`SENTRY_DSN_BACKEND` 非空），而 `app.ts` 启用条件原是黑名单 `NODE_ENV !== 'development'`——**test 照常 init 并用生产 DSN**
- **修法**：环境判定改白名单纯函数 `shouldEnableSentry(nodeEnv)`（住 `sentry-privacy.ts`），仅 production 启用；未设 NODE_ENV 沿用历史（视作 production）；其余环境一律不 init（未 init 时 `captureException` 即 no-op）
- **回归**：`TC-SENTRY-09~13` 五条纯函数口径 + `TC-SENTRY-14` **接线级**（buildApp 后 `Sentry.getClient()` 仍为 undefined）
  - 纯函数测试证明不了 app.ts 真的调用它；接线用例补上这个盲区
  - 变异检查①：把 `test` 放回白名单 → TC-SENTRY-09 变红
  - 变异检查②：仅把 app.ts 改回旧黑名单、纯函数不动 → **09 仍绿、14 变红**（证明接线用例的独立价值）
- **验证**：typecheck ✓ / lint 0 错误 / **225 文件 2530 用例全过**（43.2s）
- **基线**：`accept-baseline.json` server 2520 → **2530**（本批 +4 TC-ALG、+6 TC-SENTRY）
- **待办**：Sentry 上 NODE-M 可标 resolved/ignore；将来若确需上报测试夹具，应由 `beforeSend` 按显式标记过滤，而不是靠 DSN 存在与否

## 2026-12-04（八）🧠 门禁智能化：test-tamper 改行级判定 + 看板误报修复

- **起因**：用户问「门禁能否优化到智能检测」。实测本轮 `accept.ps1` 494s 里 **server vitest 占 386s（78%）**，且一晚上连踩两处摩擦
- **改造①（判据收紧，非放宽）**：`check-test-tamper.mjs` v1 → v2，从「文件级粗判」改为「测试 diff 行级判定」
  - 旧口径：业务代码与测试同时变更即标红，**纯新增用例也拦**——这会把 ack 训练成无脑复制，真改软断言时照样蒙混
  - 新口径：只认「删了用例声明 `it(`/`test(`」或「删了断言 `expect(`」；一行未删（纯新增）则自动放行并报数
  - 验证：临时 git 仓库**受控 diff 四例**实测——纯新增 exit 0 / 改软断言 exit 1 / 删用例 exit 1 / 带 ack exit 0
- **改造②（去结构性误报）**：`accept.ps1` 看板滞后拆成「体例固有」与「真滞后」
  - 旧逻辑：声明哈希 ≠ HEAD 恒报 ⚠️；但**写哈希的收口提交本身改变 HEAD**，刷新又制造同样滞后 → 每次必响，只能被忽略
  - 新判据：声明 SHA 是 HEAD 祖先、且差额提交只改了 `STATUS.md` → ℹ️ 不计警告；跨了业务提交仍未刷新 → 仍 ⚠️
  - 验证：三场景实测（差一条只改 STATUS=True / 跨业务提交=False / 非祖先=False）+ PS 语法解析通过
- **改造③（防静默失效）**：判定器纯函数化 + **常驻自检 6 条内联 fixture** + 两道防盗闸
  - 动机：本仓有先例（旧看板正则「恒不匹配、监测静默失效」）。新判定器若变哑，删除计数恒 0 → 自动放行 → 闸门自关
  - 防盗闸：① git 报测试文件变了但 diff 为空；② 变更落在源码目录却一个都没被分类器识别。两者都 **exit 2**（宁可报错不放行）
  - **变异测试**证明非摆设：弄坏 `CASE_RE` → 自检红并 exit 2；令 testFiles/bizFiles 恒空 → 分类器盗闸 exit 2
- **改造④（已拍板·并行化）**：`server/vitest.config.ts` `fileParallelism: false → true`
  - 采用「改配置」而非「在 accept.ps1 加 `--fileParallelism`」：后者会让门禁与开发者本地跑的东西分叉，属另一种技术债
  - 实测：全量连跑三次均 225 文件 / 2524 用例全过；串行 339~386s → 并行 35~55s
  - 安全性：`:memory:` 每 worker 独立库、上传目录按 worker 号分、全仓仅两处 `listen` 且均为 `port:0`
  - 回滚：`npx vitest run --no-file-parallelism` 或改回一行
- **不动项**：二十二道门禁的判定强度、基线口径、`--ack-reason` 裁决通道、038 脏工作区前置检查——均未改动
- **端到端验证（并行化后首跑，未带 `-TestTamperAck`）**：`accept.ps1` **二十二道全绿（134s @ `af8057fb`）**
  - server vitest 339~386s → **37s**；整条门禁 438s → **134s**
  - test-tamper 仍自动放行（纯新增）；**看板滞后本轮仍报 ⚠️ 而非 ℹ️**——因为差额含脚本/配置提交，确属真滞后，说明判据没被放松
  - 首次全绿 438s 那次：test-tamper 日志「新增用例 4 / 新增断言 4；删除 0 / 0 → 纯新增，无需裁决」← 旧版这里必然拦下

## 2026-12-03/04（七）🔐 密码学基线批 + 🧱 app.ts 拆件（两笔提交同一批收口）

- **起因**：用户问 NSA **PP-26-4956**（2026-12-02）与 Anthropic 格密码论文之后「本仓加密是否要升级」。评估结论：**不需要紧急换算法**，但有两处「能提前做且无障碍」的加固
- **改动①（实质安全）**：`server/src/features/auth/webauthn.ts` 两侧钉死 `SUPPORTED_ALGORITHM_IDS = [-8,-7,-257]`
  - 查实（读库 v13.3.3 源码 + 实跑）：下发侧默认**本就只有 3 项、不含 SHA-1**；但**验证侧默认是全表 11 项，含 COSE `-65535`(SHA-1)**
  - 且 alg 校验早于签名校验 → 伪造注册响应可自带 `alg=-65535` 通过。现两侧统一收紧；存量凭据不受影响（历史只可能用这 3 种）
- **改动②（可审计）**：`docker-compose.yml` 的 `caddy:2-alpine` → `caddy:2.11-alpine`（Docker Hub tag 已实测存在）
  - 理由：TLS 混合后量子密钥交换能力取决于版本，浮动 tag 让「线上跑哪版」取决于上次 pull 时间，事后不可审计
- **新增文档**：`docs/安全-密码学清单与升级预案.md`（10 项资产清单 + 桌面端更新签名应急预案 + 按触发条件的升级路线图）
- **验证**：server typecheck ✓ / lint **0 错误**（3 条既有警告与本批无关）/ **225 文件 2524 用例全过**（基线 2520，+4）
  - 变异检查：撤掉验证侧白名单 → **TC-ALG-03 变红、对照组 TC-ALG-04 仍绿**（证明被拒的是算法本身而非构造错误）
- **门禁实测**：`accept.ps1` **二十二道全绿** @ `66e690f8`（508s）
- **后续批（同一收口）**：`app.ts` 808 → **646 行**，孤儿回收实现抽至 `server/src/db/gc-uploads.ts`
  - 起因：首轮门禁唯一的红是「巨型文件防阀」`app.ts` 807 > 800；该债自 `8376b105`（404 急修，777 → 807）起存在，**非密码学批引入**
  - 做法：163 行实现迁入独立模块，`app.ts` 只留 `createOrphanUploadGc(app.log)` 一行；启动触发与 24h 定时器留在原处（顺序防线不变）
  - **零丢失证据**：迁走的 163 行与 HEAD 原文逐字节 `diff` 为空（仅 `app.log` → `log`），日志文案/级别/并发语义全未改
  - 验证：GC 专项 10/10（经 buildApp 真实启动链路，非机制级）、全量 2524 全过、`check-file-size` ✅
  - 同款先例：`gc-database-ttl.ts`（2026-11-28 因 `app.ts` 涨到 827 行同因抽出）
- **未做**：**未推 origin**；**未动线上**（需服务器 `bash scripts/update.sh` + caddy pull 才生效）

## 2026-12-03（六）🚨 线上根路径 404 急修：预编译后 WEB_DIST 解析错一层

- **现象**：`GET /` → 404 `{"error":"Not found"}`，`GET /api/health` → 200。后端活着但静态文件没挂上，**站点完全打不开**
- **根因（我 12-03 预编译批引入的回归）**：`app.ts` 用 `resolve(import.meta.dirname, '../../web/dist')`
  - 源码跑 `server/src/app.ts` → `../../` → `<repo>/web/dist` ✓
  - 预编译 `server/dist/src/app.js` → `../../` → `<repo>/server/web/dist` ✗（不存在）→ `hasWebDist=false` → 静态路由整段不注册
  - 镜像内实测：文件在 `/app/web/dist/index.html`，代码解析到 `/app/server/web/dist`
- **为什么没早发现**：单测走源码布局、E2E 也源码起服，只有「预编译产物 + 容器布局」这条路才暴露
- **修法**：改为「从本文件目录逐级向上找含 `web/dist/index.html` 的目录」（最多 5 层），三种布局都命中；全找不到时回退旧口径保持 fail 语义
  - 顺手修同类隐患：Sentry release 读 `../package.json` 同样会指错 → 改为向上找
  - 审计全部 `import.meta.dirname`（3 处，都在 app.ts），无其它同类问题
- **验证**：重建镜像实跑 —— `/` 200 + `<!DOCTYPE html>`、`/login` 200 + HTML、`/assets/main-*.css` 200、`/api/health` ok；typecheck 全过
- **已发布**：`ghcr.io/axelbeary/inkglean:latest` 更新（run 47101869509），拉取后实测根路径 200
- ⚠️ **待服务器执行 `bash scripts/update.sh` 才会生效**（线上仍在跑修复前镜像：行为特征 404 + health 200 完全吻合）

**常驻纪律（事故换来的，不得退色）**

- 改 `desktop/src-tauri/` 必本地跑 `cargo test`（含真 IPC/ACL）：`tauri-build` 用**严格 JSON 解析器**，9/12 那笔 `//` 注释就是只跑 server/web 就交、CI 单红 desktop job 换来的（本地“全绿”是假全绿）
- **动桌面端 `@tauri-apps/*` JS SDK 必同批把 `Cargo.lock` 配到同号**（核心同 minor、插件精确同号），并跑 `npx tauri info` 留证：该比对只在 `tauri build/dev/info` 触发，**CI 四 job 全绿不等于发版流水线不红**（10-13 靠 dependabot 单边跳版换来的）
- **模板区禁写「内联箭头函数/闭包内访问 import 绑定的属性或元素」**：vue-tsc 3.3.12/3.3.13 有 dotValue 误插 `.value` 的回归（上游 #6238 未合并），须抽成 `<script setup>` 具名 `function`；复发点见 10-13 批条
- **禁整读整写「单行 >2000 字符」的文件**：read 会把超长行截断并写入 `(line truncated to 2000 chars)` 标记——`scripts/accept-baseline.json` 曾因此变成非法 JSON（accept.ps1 崩在 ConvertFrom-Json）。改这类文件用 node 脚本 parse→stringify，改完必须 `JSON.parse` 复核。
- 门禁缺口已清：`check-file-size.mjs` SCOPES 已覆盖 server/web/desktop/shared 四层（F-44），**ALLOWLIST 现为空表**（Home.vue 10-21 清偿、PriceCard.vue 10-26 拆至 692 行清偿）；禁止用调高冻结值给长胖文件续命
- **悬浮投影窗 SQL 最小权限**：只有截稿窗可授 `sql:default`，永不给 execute；改悬浮窗数据面必跑 `cargo test`（`desktop/src-tauri/tests/acl.rs` 真 ACL）。
- **「探到了」不等于「探对了」**（11-29 一批里连踩三次）：
  - 把 `innerText` 拼接看成文字粘连（实测两段 x 差 243px）；把 `fullPage` 截图 + 固定定位看成标题丢失（实测标题 `top:127 h:61` 都在）；把环境残留进程造成的红看成自己引入（master 上同样红）。
  - 定论前先做一次**能证伪的测量**：读 `getBoundingClientRect` 而不是肉眼、`git show <base>:<file>` 对照基线、关掉干扰进程复跑。
  - 推论：UI 类结论必须带「被测对象就是本次产物」的前置证明（重建 dist 后再截、断言元素存在再断言其属性）。

**已拍板规则**

- 门户三页视觉与交互口径（2026-12-04，用户拍板，J-04 落盘）：主页采用「左纸墨工坊 × 右现代画廊」强对比分屏，去除鼠标光圈，保留 42%~58% 中缝均衡缓冲区与静态微呼吸。
  - 按钮形态区分：左纸墨方角按钮、右画廊发光白胶囊；画师介绍页必须结合真实已上线后台交互且逐字保留 REQ-044:27 定稿话术，不虚构未上线功能。
- 历史交付（2026-11-22，用户拍板）：画师主动隐藏、平台下架或封禁后，已付款客户凭原查单令牌仍可领取已有交付。画师状态变化不影响已签发链接的原有效期及下载规则。
  - 取件判断采用订单净实收大于零和已交付状态。查单链接在主页不可见时只引导取件。管理员二次验证后按订单和文件补发，原有一次性下载有效期为 5 分钟，签发动作计入审计。

- A1 过程稿上传三参数（2026-11-18，用户拍板）：**配额 200MB / TTL 3 天 / 维度 per-artist**。依据：10MB/张≈20 张未挂单；TTL 与 72h 孤儿回收同窗；登录态入口按画师计。env `PREVIEW_UPLOAD_MAX_TOTAL_MB` / `PREVIEW_UPLOAD_TTL_DAYS`，0=关闭配额。
- 桌面端最小窗（2026-11-06，本批）：**1200×600 → 768×600**。理由：1080P@125% 逻辑宽 1536、半屏仅 768，原值使 Windows Snap 贴靠必然失败；768 宽视觉待真机终验。
- 桌面端平台范围（2026-10-27，用户拍板）：**只支持 Windows**。`bundle.targets = ["nsis"]`，macOS/Linux 不构建、不承诺；凭据存储依赖 Windows 接口，不另做跨平台实现。网站服务端仍可跑 Linux（根 README 不变）。
- 交付文件下载失败处置（2026-10-27，用户拍板，修订 issue #21-8）：每 3 次半途 → **5 分钟冷却、冷却后可重试**（不再永久锁）；同时保留**彻底锁死线**——累计失败 9 次永久锁定，需画师再许可（防故意刷）。原实现「3 次即永久锁 + 冷却字段不可达」作废。
- 批次名额硬约束（2026-10-27，用户拍板，修订 issue #21 补充 B）：手动递补与撤销取消**都不得越 `batch_limit`**，超限返回 `BATCH_FULL_ACTION`（409）并提示。旧口径「递补允许超出 N」（TC-BB-12）作废。
- 报价未就绪不得提交（2026-10-26，issue #50-1/#50-2，用户授权「按最优方案处理」）：算价脏 / 在途 / 失败 / 无结果四态一律拦提交，并**取消「未计价回退尺寸基础价」**。
  - 理由：那个回退值漏掉全部增项/用途/加急，是会被截图当承诺的低价。服务端始终是唯一算价引擎，这里拦的是「看到的价 ≠ 成交的价」。
  - 展示价改整数分单源（`styleDisplayCents`），⛔ 再跨层传「元」中转值；下单成功后以回执 `totalPriceCents` 校正复制文案。
  - 连带（#50-6）：折扣码未验证通过**既不随算价下发、也不许提交**。否则算价按无折扣报价、服务端却可能真扣，同一分叉换个位置复发。
- 0 元语义（2026-10-26，issue #51-3/#51-4）：**0 元非法**。价目卡档位 `min` 0 → 0.01 + 行内提示；小票非赠品且单价≤0 的行维持不进导出，编辑区补「不会出现在导出中」。
  - 理由：desktop 均价分母早已把 price=0 排除在外，选「0 元合法」要跨端推翻既有口径；「免费」语义已由赠品勾选表达，不需要第二套。
- `isAdmin` 持久标记（2026-10-26，issue #52-3，**修订 REQ-043 I6-e**）：`/auth/me` 的修正改走 store action `setAdminFlag`，内存与 `artist_is_admin` 同源写。
  - 旧口径「只改内存、不镜像」的后果：被降级的管理员每次刷新都拿旧标记过路由守卫、进管理 UI，直到 `/auth/me` 返回才纠正（服务端边界不破，纯 UI 反复误判）。
  - 「localStorage 写入一律走 store action」纪律不变，只是补上这一个写入口。
- step-up 过期恢复出口（2026-10-26，issue #49-1）：取**最小档**——AdminLayout 子路由切换即重探，复用现成弹框；窗口过期后不必整页刷新。
  - **完整档不做**（http 层广播 + 各视图重放队列）：重放非幂等写请求的风险高于收益，且牵动 http.ts 与多视图接线。
- 订单列表骨架（2026-10-26，**修订 9/25「骨架=6 张内容卡片」**）：骨架随内容形态切换——宽屏 6 卡、窄屏行式，两副与内容侧共用同一个 `@container (max-width:768px)` 条件（PR #58 落地）。
- GHSA-6pf3 披露处置（2026-10-26）：**维持私密、不公开、不署名**。修复已全部落地，但公网生产环境在线，公开细节等于给未更新的自托管实例留攻击窗口；署名需报告者本人同意，不单方面发布。
- 排期块视觉（2026-10-25，用户拍板）：拟物「纸签卷轴」退役，改**案头横格**（外部 PR #43 落地）。理由口径：原拟物不合现代审美，去卷轴后确实更好看。
  - 射程**只裁排期块**：登录页纸艺山水、挂牌 3D、墨迹动画等其余拟物面未被裁定，⛔ 据本条自行推广。2026-10-26 用户复确认此射程；wave3 合入 #55/#58 后实测零外扩（五个拟物面 diff 全空）。
  - 连带修复：落格少算截稿日一格（闭区间独占线需 +2），随 #43 同批落地。
- 结论级证据摘要入库（2026-09-29，better-harness 修复批）：入库台账引用的拍板/验收证据，若逐条详单只住 gitignore 的 `AGENTS/`，须在 `docs/comms/evidence/` 留读者安全摘要（判定要点+日期+本机指针），细节只写一份不互抄；约定见该目录 README。
  - 首件：`证据-记忆库维护批-20260929.md`（锚待办 U23/U24）；temp 下可执行脚本是否收编仍待拍板（U19=G5/F-40），本条不裁决。
- F-44（2026-09-20）：巨型文件防阀扩射 `desktop/src`、`shared/src`（better-harness 修复批，用户裁决选项①「扩射程+冻结豁免」）。存量超线按冻结值豁免：`desktop/src/views/Home.vue` 807 / `shared/src/components/PriceCard.vue` 1094，只许拆小不许再长。
  - 两项豁免均已清偿（Home.vue 10-21 拆至 800、PriceCard.vue 10-26 拆至 692），ALLOWLIST 现为空表；历史出处注释留在 `check-file-size.mjs` 表头。
- F-44 顺手消红（沿 9/12「胖了就拆」口径）：`TplGallery.vue` 被 9/17 审计批顶到 808 行的存量违规已拆。
  - 点赞逻辑拆至 `composables/useGalleryLikes.ts`（逐字搬移零行为变更）
  - 与并行 G 批的 TplAlbumStage 拆分共熔；web 四道门禁绿（含 typecheck，test 140 文件 959 例）
- STATUS 单行长度防阀（2026-09-20，better-harness 修复批，用户裁决选项①）：新增 `scripts/check-status-line.mjs`，只判本次变更新增行 >200 字符，存量长行不报；已挂 accept.ps1 第 18 道，「门禁全绿」口径改十八道（AGENTS.md 已同步）。
- F-35（2026-09-20）：四个岗位书（`.qoder/agents/huiyue-*.md`）入库受版本管理。`.gitignore` 改 `.qoder/*` + `!.qoder/agents/` 例外。AGENTS-v2.md 第 18 行「版本管理留痕」现为事实。
- F-43（2026-09-20）：`docs/soul/skills/` 技能库整体归档至 `docs/comms/archive/skills/`，定位为历史文档。路径引用（.js→.ts）已批量修正到工作树真实目标，multi-agent-collaboration-setup 补 SKILL.md，原位置留指针 `docs/soul/skills-ARCHIVED.md`。
- 收口留痕约定（2026-09-29，better-harness 修复批，用户拍板）：任务内写明校验条款的，收口时须把校验命令完整输出留存进台账/报告文件（落 `AGENTS/` 批次目录或 accept.ps1 既有日志），不许只在对话里交结论；摘要须引用留痕路径。轻量纪律不新增门禁，条款全文落 AGENTS.md「改动后最小验证清单」节。
- changelog 滚动分册（2026-09-27，用户「按推荐走」）：活档 docs/changelog.md 体积门 ≤40KB/450 行 + 新增/改动 H2 段 ≤4KB，
  门脚本 scripts/check-changelog-size.mjs（accept 第 19 道，存量段 HEAD 基线豁免沿 F-44 口径）；
  撞线唯一处置=oldest 段整搬 docs/changelog-archive/ 新卷并逐行哈希校验，禁调高阈值续命。
  职责分工：changelog=工程台账，对外版本叙事=GitHub Releases（正文自活档顶部条目摘编，防双写漂移以台账为事实源）。
- 中间产物归口（2026-09-27）：新建 `AGENTS/`，原根 `temp/`（3428 文件）与 `workspace/`（966 文件）整体迁入，文件数·目录数·字节数前后完全一致（零丢失）。
  - `.gitignore` 加 `AGENTS/*` + `!AGENTS/README.md` 例外；旧 `temp/`、`workspace/` 两行保留作防回退。子目录约定与纪律见 `AGENTS/README.md`（唯一入库件），AGENTS.md「注意事项」已同步一条归口纪律。
  - 硬编码路径同步改 2 处：`accept.ps1:45,47`（门禁报告与日志）、`post-merge-deploy.ps1:111,118`（验收报告查找）；实测新路径生效、根目录无误建、50 份 accept-master 报告仍可被找到。
  - 文档指针改 6 处（本文件）+ README·changelog·待办 U19 各 1 处；原 237 字的超长行按防阀口径拆短，去空白字符差恰为 +44（6×`AGENTS/` + 拆行前缀）零丢失。
  - 原型 HTML 已删（2026-11-19 用户拍板「这种东西不应出现在仓库」）：根 4 件＋`design/r2/` 回稿 3 件共 7 个 `proto-desktop-home-*.html` 全部删除，**推翻本条旧拍板「不得删」**；视觉真值改以实装为准（`desktop/src/views/Home.vue`），桌面三处代码注释已同步；历史工单与归档件里的旧路径描述不改史。
  - 收拾：`.pytest_cache`（5 文件）、`test-results`（1）、`playwright-report`（1）三处可再生残留搬入 `AGENTS/temp/cleanup-20260927/`，7 文件 566212 字节零丢失；`.pytest_cache/` 补进 .gitignore 作仓库级防御。
  - 不动项：`design/`、`.impeccable/` 是在库设计资产（`.impeccable` 系 `3c5533c3` 有意留档的核查截图；9/27 复核订正：实为 2 处活引用——本文件与审计工单，桌面侧引用已随归档搬动；PRODUCT.md 无路径引用，原「4 份文档引用」说法不实）。
  - 不动项续：playwright 两个输出目录**位置不改**——`.github/workflows/e2e.yml:66-75` 硬依赖其根目录位置上传排障 artifact，改位置须连 CI 一起改，属单独批。
  - 门禁：改动未提交时 accept.ps1 前置拦截 exit 2（038 防再发，属预期）；三道防阀单独跑绿（巨型文件 587 / test-tamper 0 变更 / status-line 7 行）；提交后复跑完整十八道再 push。
- 纯文档批降级通道（2026-09-29，better-harness 修复批，用户直接授权）：`post-merge-deploy.ps1` STEP0 验收联动新增降级口——报告 verdict=green 仅 HEAD 不一致时，
  若报告 SHA..HEAD 全部提交只触及 `docs/**`、`desktop/docs/**`、任意 `.md`（`$ACCEPT_DOC_PATH`），记 WARN 放行而非 Stop-Fail。
  - 不扩大：verdict=red、报告陈旧(>24h)、SHA 不可解析（离线/历史改写）仍阻断；降级分支已显式守 `$staleH -le 24` 防短路陈旧门；改路径清单须先在本节拍板；$ACCEPT_EXEMPT 仍空表不动。
  - 既有绕过留痕不变：-Force / -SkipAccept 仍记 WARN（本批顺手补上 -SkipAccept 实际未写的 WARN 行），阻断仍走 Stop-Fail 写告警文件。
  - 验证：沙盒 git 仓八景（纯文档领先→WARN 放行；含代码/离线 SHA/红报告/25h 陈旧→阻断；-Force/-SkipAccept/dirty 景行为不变），取证件 `AGENTS/temp/docdowngrade-20260929/results.md`。详见 changelog 同批条。
- 审计风暴拍板落地（2026-11-23，用户「全部按建议执行」，材料 `AGENTS/拍板材料-20261123/DECISIONS.md` 已丢失，结论以本章为准）：
  - F0192 孤儿行口径＝服务端跳过模板级写入并告警，不 422 整批拒（孤儿行是存量脏数据，拒绝会卡死画师保存）；
  - F0200 清理端点边界＝requireAuth + 仅 `images/{artistId}/` 前缀 + 拒 `..` + maxItems 10 + 限流 30/10min + 幂等 + 不递归，前端只传本弹窗 staged 未提交路径；
  - F0134 令牌幂等缓存＝押后 B4 支付批做架构级重设（TC-D2-02 重放一致契约与明文令牌缓存冲突，小改必返工，F0137 已回退至同口径）；
- B4 支付批 F0134 架构级重设落地（2026-11-24，fork 分支 fix/b4-money-20261124）：
  - 方案＝幂等响应信封加密：response_json 写 AES-256-GCM `enc:v1:` 信封（SESSION_SECRET 域分离派生 + AAD 绑定 scope/key），零 migration；读侧解封后与首响逐字节一致，TC-D2-02/TC-CT-01 保绿。
  - 纪律＝enc:v1 解密失败返回独立码 IDEMPOTENCY_ENVELOPE_INVALID 409（该提交可能已受理，保留原幂等键、禁止自动重提；如未确认联系客服），不删行不重执行；无前缀存量明文行才沿用旧 JSON.parse 失败删行分支。
  - Accepted residual＝持 client UUID v4 幂等键 + 知 artist.id/QQ 者仍可 API 重放取回令牌（幂等契约本身要求，UUID 122bit 熵 + scope 绑定）；DB/备份静态明文已消除。
  - 密钥运维＝不新增 env；SESSION_SECRET 轮换使 24h 内在途缓存不可解→同一独立 409（该提交可能已受理），保留原 key、禁止自动重提，联系客服核对订单/收款状态；无需迁移。
  - ab263dd1 空壳 QQ 归属＝方案 A（邀请码签发绑定目标 QQ，注册校验「码绑定==申领」）+ C（未完成首绑空壳行禁新码覆盖，走管理员找回）过渡；B 带外凭据不采；
  - 账号口径按实测：本机登录 Mistwhisker（AxelBeary 主仓 write / fork admin），旧「仅 AxelBeary 账号」表述作废；fork 残留分支已全清（2026-11-23）。
  - PR 合并口径订正：七 PR #99–105 由**本会话代理（登录 AxelBeary）**以 `gh pr merge --admin --rebase` 逐条合入，非网页人工点击；
  - 根因：`master-merge-gate` 的 bypass 名单**只有 AxelBeary**（`always`）；**Mistwhisker 仅 write、无 bypass**
    - 故「ruleset 无 bypass 名单」只在 Mistwhisker 账号下成立，非仓库事实
  - 同源订正：`7118b53c`（vitest maxWorkers）与 `5c1c0aab`（看板/基线收口）亦由同一账号直推
    - 十九道 356s 为同一 Windows 主机实跑；合并后 CI 四 job + E2E + CodeQL 全绿 @ `3ce3ad9a`
    - 报告 `AGENTS/workspace/temp/accept-master-20261123-185506.md`
- 施工批契约与待办登记（2026-11-24，六批 PR #107–#112 落地时拍板）：
  - F0192 新端点契约形状＝PUT /api/artist/art-styles/:id/addon-settings，**身份键 styleAddonId**（style_addons 行 id）非模板 id——孤儿行 addon_template_id:null 无法靠模板 id 定位、模板 id 由服务端从行内读不信前端回传（F0190/F0191 根治口径）；
  - F0179 二阶段待办：线上 track/delivery 404 曲线稳定后移除 query.token 回退，**须同步把 e10 e2e 裸 API 调用改走 header**（否则该用例全 404）；
  - F0314 二阶段待办：服务端 nextDueCents 字段稳定后删除前端 legacyNextDueCents 回退；
  - F0081/F0077 存量结论：旧增项表已随 v43/v50 拍板 DROP，已过该版本存量库不可恢复（修复仅防重蹈）；v24 首跑无真实资金丢失（派生值可从流水重算）；
  - 行为变更知悉项：F0103 冻结模式改计价模式 400 拒绝（sync 放行）；F0110 回收站排序改路径字典序；F0283 留言仪表盘 limit=200；F0189 后 B6 弹窗打开需显式点生成（旧截图文案过时）。
- R3-① v32 CHECK 收敛裁定（2026-11-24，③DB 席 review 修复批）：三条新增 CHECK 仅新装库/首次建表升级库具备，存量库不重建、不新增迁移号。
  - 约束内容：discount_value>0 / max_uses>=0 / used_count>=0，属本轮新增 DDL 防御层；保留 REAL 双语义（percent/fixed 元，禁用 cents）。
  - 存量口径：version=32 已被 migrate.ts 跳过、CREATE TABLE IF NOT EXISTS 不重建 → 存量库保持无 CHECK（预期，非缺陷）。
  - 理由：discount.service.ts 已校验兜底；重建表（关 FK + 12 步搬运）对存量库风险高于收益。
  - 口径固化：`audit-batch-f-ddl-consistency.test.ts` 加 CHECK 断言——新装/迁移链两路径均带三 CHECK、存量旧形无 CHECK 属预期；不新增迁移版本号。
- R3-②/③ v83 索引守卫与留言排序（2026-11-24，③DB 席 review 修复批）：v83 幂等守卫改列+索引双判据（半态崩溃补建索引，保持 noTransaction 与备份顺序）；getAdminMessages 的 LIMIT 查询排序补 id DESC 作 tiebreaker（created_at 秒精度同秒并列稳定）。

**起手必读**：开工第一件事＝读顶部看板 → 正文最新一块（📌）→ 拍板查「已拍板规则」→ `AGENTS.md`（事实源链与门禁口径）；碰桌面端再读 `desktop/docs/STATUS.md` 顶部，改桌面 UI 必跑 `huiyue-layout-audit` 自检循环（宿主级技能，VL 不可用时 measure.mjs + 人工清单）。
> 📦 **看板旧文-至2026-11-23 已归档 → `docs/comms/archive-20261123/STATUS-看板旧文-至2026-11-23.md`（2026-11-23 归档批搬出，原文原样搬迁）。**
> 📦 **下一步旧文-至2026-11-22 已归档 → `docs/comms/archive-20261123/STATUS-下一步旧文-至2026-11-22.md`（2026-11-23 归档批搬出，原文原样搬迁）。**
> 📦 **起手必读旧文-至2026-11-17 已归档 → `docs/comms/archive-20261123/STATUS-起手必读旧文-至2026-11-17.md`（2026-11-23 归档批搬出，原文原样搬迁）。**
> 📦 **溢文-2026-10-26-wave3收口 已归档 → `docs/comms/archive-20261123/STATUS-溢文-2026-10-26-wave3收口.md`（2026-11-23 归档批搬出，原文原样搬迁）。**
> 📦 **溢文-2026-10-21-四批收口 已归档 → `docs/comms/archive-20261123/STATUS-溢文-2026-10-21-四批收口.md`（2026-11-23 归档批搬出，原文原样搬迁）。**
> 📦 **溢文-2026-10-19-技术债四合一批 已归档 → `docs/comms/archive-20261123/STATUS-溢文-2026-10-19-技术债四合一批.md`（2026-11-23 归档批搬出，原文原样搬迁）。**
> 📦 **溢文-2026-10-19-可做批收口 已归档 → `docs/comms/archive-20261123/STATUS-溢文-2026-10-19-可做批收口.md`（2026-11-23 归档批搬出，原文原样搬迁）。**
> 📦 **2026-10-13 PR 与警报治理批（含当日续单）已归档 → `docs/comms/archive-20261027/STATUS-溢文-2026-10-13-PR与警报治理批.md`（2026-10-27 溢文归档批搬出，原文原样搬迁）。**

> 📦 **2026-10-12 依赖警报根治批已归档 → `docs/comms/archive-20261027/STATUS-溢文-2026-10-12-依赖警报根治批.md`（2026-10-27 溢文归档批搬出，原文原样搬迁）。**

> 📦 **9/29 记忆库维护批（D12/D10 待拍板锚）已归档 → `docs/comms/archive-20261021/STATUS-溢文-2026-09-29-记忆库维护批.md`（2026-10-21 原文原样搬迁）。**

> 📦 **[9/27 changelog 滚动分册批] 已归档 → `docs/comms/archive-20261019/STATUS-溢文-2026-09-27-changelog滚动分册批.md`（2026-10-19 溢文归档批搬出，原文原样搬迁）。**

> 📦 **[9/27 文档专项审计归档批（U18）] 已归档 → `docs/comms/archive-20261019/STATUS-溢文-2026-09-27-文档专项审计归档批.md`（2026-10-19 拆归档批搬出，原文原样搬迁）。**

> 📦 **[9/27 黄红灯] 已归档 → `docs/comms/archive-20261019/STATUS-溢文-2026-09-27-黄红灯.md`（2026-10-19 溢文归档批搬出，原文原样搬迁）。**

> 📦 **[9/25 今天吃什么] 已归档 → `docs/comms/archive-20261019/STATUS-溢文-2026-09-25-今天吃什么.md`（2026-10-19 溢文归档批搬出，原文原样搬迁）。**

> 📦 **[9/17 审计缺陷波1+波2] 已归档 → `docs/comms/archive-20261019/STATUS-溢文-2026-09-17-审计缺陷波1+波2.md`（2026-10-19 溢文归档批搬出，原文原样搬迁）。**

> 📦 **2026-09-13 及更早的历史条目已拆分归档至 docs/comms/archive-20260927/STATUS-archive-20260927.md（2026-09-27 U18 归档批拆分，原文原样搬迁）。**

> 📦 **2026-08-23 及更早的历史条目已拆分归档至 `docs/comms/archive-20260824/STATUS-archive-20260824.md`（824 收整批拆分，原文原样搬迁）。**

> 📦 **看板旧文-至2026-11-24 已归档 → `docs/comms/archive-20261127/STATUS-看板旧文-至2026-11-24.md`（2026-11-27 整理批搬出，原文原样搬迁）。
> 📦 **正文块-2026-10-27至2026-11-23 已归档 → `docs/comms/archive-20261127/STATUS-正文块-2026-10-27至2026-11-23.md`（2026-11-27 整理批搬出，原文原样搬迁）。
> 📄 **RuoYi 吸纳评估已外置 → `docs/comms/研究-RuoYi吸纳评估-20261127.md`**（2026-11-27 整理批搬出，原文原样搬迁）。
> 📦 **正文块-2026-11-26至2026-12-03（共 11 条）已归档 → `docs/comms/archive-20261204/STATUS-正文块-2026-11-26至2026-12-03.md`（2026-12-04 归档批搬出，原文原样搬迁）。**
