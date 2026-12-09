# 隐私政策 · Privacy Policy

> 适用对象：本仓库（拾绘 Inkglean）的软件与发行版，以及由部署者自行运营的实例。
> 最后更新：2026-12-10

## 中文

### 一句话

拾绘是**自托管**软件：默认情况下，你的数据只存在你自己的机器或服务器上，本项目不收集、不上传。

### 数据在哪里

- 账号标识（如 QQ 号）、动态口令绑定信息、订单、作品、上传文件、日志，全部存放在部署者自己的数据库与磁盘中。
- 公开演示实例（如有）由该实例的部署者运营，数据同样留在该实例上；本仓库维护者不代管任何实例的数据。
- 发布检查更新时，客户端会访问 GitHub Releases 读取版本信息，不携带业务数据。

### 可选的外部服务（默认关闭，需部署者显式配置）

- **错误监控（Sentry）**：仅当部署者配置了 `SENTRY_DSN_BACKEND` / 前端 DSN 时启用；上报错误堆栈用于排障，代码已关闭默认个人信息采集（`sendDefaultPii: false`）与性能追踪。
- **QQ 通知**（规划中，默认未启用）：仅在部署者自行配置机器人后使用。

### 我们不做什么

- 不做访问统计、不做用户画像、不投放广告。
- 不把订单、作品、上传文件内容发送给任何第三方。

### 数据删除

数据由部署者掌管。删除数据库与上传目录即删除相应数据；已发布的公开作品页由画师或管理员在后台下架。

### 联系

隐私相关问题请通过 [GitHub Issues](https://github.com/AxelBeary/Inkglean/issues) 联系维护者。

## English

Inkglean is **self-hosted** software. By default, all data (account identifier, TOTP binding, orders, artworks, uploads, logs) stays on the machine or server of whoever deploys it; this project does not collect or upload it.

Optional integrations are off unless the deployer configures them: Sentry error reporting (error stacks only; PII collection and performance tracing are disabled) and a planned QQ notification bot. There is no analytics, no advertising, and no user profiling.

For privacy questions, open an issue at <https://github.com/AxelBeary/Inkglean/issues>.
