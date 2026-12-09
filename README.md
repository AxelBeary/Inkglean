# 拾绘 Inkglean（原 Brushline-HuiYue）

> **把 QQ 接单、Excel 记账、备忘录排期，换成一个网站——客户自助下单查单，你只管画。**

<!-- REQ-044 B 截图占位：桌面端首页待 design/r2 三版原型（A/B/C，黄灯 Y4）选定后补成品图；web 端可先放画师仪表盘成品图。当前不放真图以免破链。 -->

- **客户自助**：主页挂出去，客户自己选画风尺寸、下单、看进度，不必来回打字
- **一屏管账**：排期、报价、收款、交付一个后台全包，数据都在你自己电脑上
- **快速开张**：一键安装（Windows 双击 / Linux 一行命令），见下方「快速开始」

（完整的画师约稿管理平台：客户看主页、选档下单、接单排期、交付收款记账都在一个后台——功能细节见下方「它能做什么」。）

作者：[AxelBeary（奚怡熊）](https://github.com/AxelBeary)。协议：AGPL-3.0-only（见 [LICENSE](LICENSE)，第三方资产见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)）。

> 本项目由 AI 辅助生成，使用前请自行检查代码，不建议直接用于生产环境。

## 它能做什么

对画师：

- **一个公开主页**：展示作品、价格档位、约稿须知，客户点进来就能看
- **客户自助下单**：客户在主页选档位/画风/尺寸，填需求直接提交
- **排期看板**：接单后拖拽管理队列，一眼看清手上的活
- **订单全流程**：待确认 → 制作中 → 修改 → 完成 → 交付，每一步客户都能查到进度
- **文件交付**：上传完稿，客户凭查单令牌完整下载一次后链接自动锁定（防转发盗用，画师可再许可）
- **收款记账**：记录每笔收款、尾款、退款，仪表盘看收入
- **画师自定义**：工作流节点、收款比例、截稿日、开稿日、参考图库、修改规则

对客户：

- **查单**：凭下单时保存的追踪链接看进度和排队位置
- **约稿须知**：下单前看到画师的规则
- **留言板**：在画师主页留言，审核后展示

## 快速开始

只下载发布版？先看[发布版使用指南](docs/release-guide.md)：选择下载项、配置 HTTPS 反代或 frp，以及使用 Linux 运维命令 `ink`。

### 方式一：一键安装（推荐，全平台）

需要先装好 [Node.js](https://nodejs.org) **22~26 版**（推荐 22 版，与 Docker 生产环境一致；下载地址 https://nodejs.org/dist/latest-v22.x/，选 x64 的 .msi/.pkg 一路下一步即可）。

- **Windows**：双击仓库里的 `install.bat`
- **Linux / macOS**：终端里执行 `node install.mjs`

跟着提示一路按回车即可完成安装（自动安装 Docker 容器版或直接装到本机，二选一）。需要自选参数时见 `node install.mjs --help`。

> 裸 Linux 服务器还没装 Node.js？先执行 `bash setup.sh`（Docker 兜底安装）。
>
> 服务器上已有 Caddy/Nginx，或域名要走 Cloudflare 代理？见《维护说明书》「变体：宿主机已有反代 / 套 Cloudflare」节。

### 方式二：手动 Docker

```bash
cp .env.example .env
# 编辑 .env：至少修改 SESSION_SECRET、COOKIE_SECRET、ADMIN_QQ；生产再设置 DOMAIN（Caddy 域名）
# 默认 NODE_ENV=production、AUTH_DEV_MODE=false；开发本地调试按需改

docker compose up -d
# 访问：统一走 Caddy（80/443）；v0.42 起 compose 默认不把 3000 映射到宿主机，仅 expose（容器内自检：docker compose exec -T web node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>r.text()).then(console.log).catch(()=>process.exit(1))"，镜像 node:22-slim 无 curl）
```

### 方式三：本地开发

```bash
# 后端
cd server && npm install
npm run db:init    # 初始化数据库
npm run db:seed    # 插入测试数据（可选）
npm run dev        # http://localhost:3000

# 前端
cd web && npm install
npm run dev        # http://localhost:5173

# 测试（用例数会随版本变化，以实际输出为准）
cd server && npm test          # 后端 Vitest
cd server && npm run lint
cd web && npm run lint
cd web && npm run test:web     # 前端 Vitest
cd .. && npm run test:e2e      # E2E（仓库根目录）
```

> **E2E 浏览器前置**：`npm run test:e2e`（真 Playwright）需预装 chromium；首次运行先执行 `npx playwright install chromium --with-deps`（CI 由 e2e job 同款步骤安装）。未安装时 `globalSetup` 会零成本失败并给出此指引，不会伪造 PASS。无浏览器环境请改用浏览器无关门禁：`npm run typecheck:e2e && npm run check:e2e && npx tsx e2e/scripts/token-refresh.regression.ts`（另有 build-freshness / check-locators 两个 regression）。

### 改动后最小验证

按改动类型的最小验证清单与「门禁全绿」定义见 `AGENTS.md`「改动后最小验证清单」一节（均为仓库既有脚本，不引入新工具）。一键全量验收：`pwsh scripts/accept.ps1`（可加 `-Worktree <路径>` 验收指定 worktree，产出结构化报告于 `AGENTS/workspace/temp/`）。

## 目录结构

```
server/                 # 后端（Fastify，按业务域分目录）
  src/
    app.ts              # 应用工厂（cookie、CORS、安全头）
    features/           # admin / announcement / artist / auth / compliance / guestbook / invite / og / order / platform / pricing / setup / tracking / upload
    shared/             # 错误码、校验、中间件、文件签名
    db/                 # 连接、建表、迁移、种子
web/                    # 前端（Vue 3）
  src/
    views/              # 页面（artist / client / admin）
    components/         # 组件
    api/                # 接口封装
    stores/             # Pinia
    locales/            # 中英文语言包
docs/                   # 用户与运维文档
```

## 技术栈（维护者向）

| 层级 | 技术 |
|------|------|
| 前端 | Vue 3 + Element Plus + Pinia + Vite |
| 后端 | Fastify 5 + better-sqlite3 |
| 部署 | Docker Compose + Caddy（自动 HTTPS） |
| 登录 | TOTP 动态口令（RFC 6238）+ Passkey |
| 测试 | Vitest（后端 `cd server && npm test`、前端 `cd web && npm run test:web`）+ Playwright E2E（根目录 `npm run test:e2e`）（用例数随版本变化，以实际输出为准） |
| 类型 | TypeScript（2026-08-19 起全仓 TS：后端/前端/测试/脚本/配置全部 strict 受检，零 any） |
| 监控 | Sentry |

## 文档

- [赞助致谢](docs/赞助致谢.md) — 感谢每一位支持本项目的朋友 ❤️
- [画师使用说明书](docs/画师使用说明书.md) — 画师怎么用
- [维护说明书](docs/维护说明书.md) — 部署、架构、域名、环境变量
- [运维手册](docs/运维手册-日常与故障.md) — 日志、重启、更新、备份、故障排查
- [贡献指南](CONTRIBUTING.md) — 报 bug / 提建议 / 贡献代码
- [安全策略](SECURITY.md) — 发现安全漏洞怎么私密报告
- [开发→生产切换指南](docs/开发→生产切换指南.md)
- [隐私政策](docs/PRIVACY.md)

> 版本说明以 [GitHub Releases](https://github.com/AxelBeary/Inkglean/releases) 为准。

## 安全说明

- 会话用 HMAC-SHA256 签名 + httpOnly cookie，JS 读不到
- 登录用 TOTP 动态口令（RFC 6238）+ IP 限速
- 上传文件有扩展名 + MIME 双重白名单
- 参考图走签名 URL（5 分钟有效）；交付文件凭查单令牌一次性下载（v1.0.0-beta.2 起）
- 后端统一错误码，不把内部信息透给用户
- 生产部署务必改 `SESSION_SECRET`、`COOKIE_SECRET`
- 发现安全漏洞？请勿公开，见 [安全策略](SECURITY.md)

## Code signing policy

Free code signing provided by [SignPath.io](https://signpath.io), certificate by [SignPath Foundation](https://signpath.org).

- **What is signed**: Windows release binaries only — `Inkglean-Windows-Server-x64-v*.exe` and `Inkglean-SoloArtist-Desktop-v*-Windows-x64-Setup.exe`.
- **How they are built**: every release binary is built by GitHub Actions on GitHub-hosted runners from a tagged commit of this repository; builds from developer machines are not published.
- **When**: signing happens after the CI build completes, and the maintainer reviews and approves every signing request.
- **Updater**: the desktop updater package (`.nsis.zip`) is Authenticode-signed *before* the bundle is created, so the Tauri updater signature stays valid.
- **Who**: the project maintainer ([AxelBeary](https://github.com/AxelBeary)) submits and approves signing requests; review roles are described in [CONTRIBUTING.md](CONTRIBUTING.md).
- **Privacy**: see [docs/PRIVACY.md](docs/PRIVACY.md).

## 许可

[AGPL-3.0-only](LICENSE) · 第三方资产声明见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)
