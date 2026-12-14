# 拾绘桌面版（`desktop/`）

Tauri 2 + Vue 3 的画师桌面端：本地记账 / 排期可视化 / 悬浮小窗与云端约稿管理的本机壳，与 `web/`、`server/` 同仓并行开发。

> **平台范围（2026-10-27 拍板）**：桌面端**只支持 Windows**（`bundle.targets = ["nsis"]`）。
> 凭据存储依赖 Windows 凭据接口，macOS/Linux 不提供构建与支持；网站服务端仍可部署在 Linux（见根 README）。

- 开发：`npm install` → `npm run tauri dev`（需 Rust stable 工具链；纯前端改动可只跑 `npm run dev`）
- 前端验证依次运行 `npm run lint`、`npm run test` 和 `npm run build`。
- 在 `src-tauri` 目录运行 `cargo test`。单独验证窗口数据库权限可运行 `cargo test --test acl`。这项测试会在 Cargo 的测试目录中新建独立数据库，关闭连接后清理。
- 更新 Tauri 依赖或修改原生代码后，在 `desktop` 目录运行 `npx tauri info`，核对前端与 Rust 依赖版本。
- [项目术语与技术栈](../docs/CONTEXT.md)
