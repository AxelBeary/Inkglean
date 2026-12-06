# 桌面端（拾绘桌面版）子项目状态

## 看板（2026-11-17 刷新：模块包批——模块导入/导出 + 摘要校验 + 静态体检）

- **HEAD** 随主仓 `master`：本批 `74f26fcf`（模块包）；上一笔 `5e00ec87`（#22 五项）
- **基线 700**（52 文件；11-28 六路合入批后实测）；版本 0.2.0，**已发**（`desktop-v0.2.0` tag，2026-11-28 内测 Release）
- **Rust 测试 39**（lib 28 + `tests/acl.rs` 1 + `tests/app_acl.rs` 7 + `tests/release_config.rs` 3）；发布 release exe 已产出（`tauri build --no-bundle`，1m40s）
- **U45 已闭合**：截稿悬浮窗走 `openLocalDbReadOnly()`（不建表）；`floating-deadline.json` 单独授 `sql:default`（无 execute），timer/todo 零 SQL；失败说「暂时取不到截稿」
- **U46 防线**：`tests/acl.rs` 用 tauri::test mock runtime 走真 IPC/ACL；`build.rs` 把 Windows manifest 链进测试 exe；CI desktop job 由 `cargo check` 改 `cargo test`
- **依赖**：`@tauri-apps/*` JS 与 Cargo 成对现状不变（本批只给 tauri crate 加 `protocol-asset` feature，`npx tauri info` 无 mismatch）
- **平台范围**：**只支持 Windows**（2026-10-27 拍板；`bundle.targets = ["nsis"]`，macOS/Linux 不构建不承诺）
- **品牌图标（2026-12-07 拍板）**：应用图标、托盘、标题栏/关于/登录页印章统一为单个朱砂「绘」字（`#BC3A2B` / `#FBF7EC` 楷体扁平）；品牌全称保留「拾绘」
- **默认窗 1200×820**（9/5 拍板，内滚实测 1px≈零）；最小窗 **768×600**（2026-11-06 issue #83 拍板：`minWidth=768`，1080P@125% 半屏仅 768、原 1200 必 Snap 失败；旧「1200×600 不动」已作废，768 档真机终验见主 STATUS 下一步第 9 条）
- **待用户终验（两摊）**：波1 终验清单 9 组 37 条（=待办 U6）+ 10-13 成对升级后的窗口行为清单（标题栏/托盘/通知/文件选择器/本地库/悬浮窗）
- **本批新增待真机**：发布包启动后的 asset 图缓存与模块 data 帧、悬浮窗逐窗回执/贴回同步各一遍
- **发布前必查**：`desktop/docs/发布前待办清单-825.md`（第 19/20 项发布流水线缺陷；第 1 项已改 v74→现状 v86）
- 体例提示：9/05~8/26 五块已归档至 `desktop/docs/archive-20261021/`；新条目一律短标题 + 分组要点。
- 细目见主 `docs/changelog.md` 2026-11-17 模块包条、2026-10-28 条与 `AGENTS/artifacts/模块包-20261117/`。

> 📌 **2026-11-17 模块包批（模块 = 插件，补一层可分享的分发切片）**
>
> - **新增**：`src/modules/pack.ts`（纯逻辑：稳定化 JSON / SHA-256 / 静态扫描 / 组包与验包）、`packZip.ts`（jszip 编解码）、`packIo.ts`（取包 / 另存为 / 落盘）；模块管理页加「导入模块包」与每卡「导出模块包」，卡片显示来源徽章、短指纹、体检结果。
> - **包三件**：manifest.json / panel.js（原样字节）+ pack.json（format / 生成时间 / module / manifestDigest / 两件 size+sha256）；装前四道判与三道上限（64KB / 512KB / 64KB，与 Rust 读侧同口径）。
> - **来源四态**：官方 / 导入包 / 导入后已改 / 本地文件；装包账 `shihui-module-packs-v1` 只记摘要、时间、命中数。
> - **安全边界（写清）**：摘要只防误改与传输损坏，不防恶意作者；模块照旧跑沙箱帧（CSP 断网 + opaque origin）；同名目录拒装、不覆盖画师改过的版本；zip 多余条目不解压。
> - **验证**：lint 0 错 / vitest **671**（+36）/ build 绿；三道防阀绿；cargo test **39** 全过（补跑）；布局 measure 与基线同集（零新增离栅值）。
> - **未跑**：真机点击导入/导出（壳内页）；截图/VL 未跑（浏览器只有兜底态，VL 通道按 STATUS 既有口径不可用）。留痕 `AGENTS/artifacts/模块包-20261117/`。
>
> 📌 **2026-10-28 #22 桌面端剩余五项（用户：那个留着的我们现在来一起处理掉）**
>
> - **2-残余a 原子写**：`write_atomic()`（同目录临时文件 → fsync → rename）接入 `desktop_save_file` 与导出对话框；被占/半途失败时原文件零改动。
>   - 测试用 SQLite 同款 share 模式构造占用：std `File::open` 带 `FILE_SHARE_DELETE` 挡不住 rename（第一版测试因此红），改用 `OpenOptionsExt::share_mode` 才复现真实场景。
> - **2-残余b 逐窗回执**：新增 `desktop_floating_window_labels`（只回 `floating-*`，归 `window-controls`，仅主窗）；导入广播带 requestId 等逐窗 ack（3s），未回执且仍存活即中止导入。`main.ts` 入口引入 `bridge/db`，保证每个 webview 都挂监听。
> - **3 退出清悬浮窗**：CloseRequested 主窗 Quit 分支先 destroy 全部 `floating-*` 再放行关闭；托盘路径不变。
> - **6 贴回同步**：prefs 监听 `storage`（normalize 后采纳）；`desktop-float-closed` 监听从 Home 上移 App。
> - **7 发布包**：`assetProtocol.enable=true` + tauri `protocol-asset`（Cargo.lock 增 http-range 0.1.6）+ CSP `frame-src 'self' data:`；`tests/release_config.rs` 三条静态回归；release exe 已产出，真机启动点击归用户终验。
> - **门禁**：desktop lint/test(629)/build 绿；cargo test 39；`npx tauri info` 无 mismatch；主仓十九道全绿 @ `5e00ec87`（685s）。留痕 `AGENTS/artifacts/issue22-desktop-20261028/`。

> 📌 **2026-10-19 技术债四合一批桌面侧（U31 工具链收敛 + U32 capabilities 补权限；用户拍板全做）**
>
> - **U31**：`typescript` ~5.6.2 → ~5.9.0（实装 5.9.3）、`vue-tsc` ^2.1.10 → ^3.3.12（实装 3.3.12），三层（声明/lock/实装）与 web、shared 逐字对齐。
>   - npm 会把 `^3.3.12` 自动写成 `^3.3.13`，已钉回精确版——否则三端口径外表上「对齐」实则不一致。
>   - 分支内串行：C-1 ts 先过三道并 commit 作安全锚 → C-2 vue-tsc → C-附权限。
> - **dotValue 回归在桌面侧零命中（记此免得后续会话误欠返工）**：模板区内联箭头仅 2 处（`panels/LedgerPanel.vue:184`、`views/ScheduleView.vue:179`）、同时触碰 import 绑定 0 处，
>   `npm run build` 在 vue-tsc 3.3.12 下零诊断，`desktop/src/**` 一行未改。10-13 那套「抽具名 function」根治写法本批无需启用。
>   - 「零爆错」经必错探针自证：临时建 `ProbeSelftest.vue`（模板 TS2339 + script TS2322）确证 vue-tsc 3 确实会报错；探针未进任何 commit，磁盘无残留。
> - **U32**：`src-tauri/capabilities/default.json` 补 `sql:allow-execute` + `opener:allow-open-path`。缺口经插件源码实测而非推测：
>   `tauri-plugin-sql-2.5.0/permissions/default.toml` = close/load/select（无 execute）；`tauri-plugin-opener-2.7.0` = open-url/reveal-item/default-urls（无 open-path）。
>   调用点：`src/bridge/db.ts:102` 建表走 `db.execute(stmt)`；`src/bridge/index.ts:45-46` 走 `openPath(target)`。`floating.json` 权限面不含 sql/opener，未动。
> - **门禁**：lint 0 错 / test 551（38 文件）/ build 绿；`cargo check` exit=0；`npx tauri info` 无 mismatch；主代理两轮亲跑十九道全绿（首轮 `01b3fcae`/678s，拍板项落地后第二轮 `aaa5164e`/659s）。
> - **运行时冒烟（10-19 用户放行后已跑，`sql:allow-execute` 确证）**：判法不读屏——本机 `local.db` 启动前实测 **0 张表**（`sqlite_master` 空），`tauri dev` 拉起后首次探针即 **7 张表齐全**。
>   反面证据：Rust 侧 `lib.rs:46` 的 sql 插件 **不带 migrations**（建表全靠前端 execute），所以修复前 execute 被 ACL 拒→建表永远没执行过→失败被 `localLedger.ts` catch 吞成 `unavailable`。
>   即：**本地记账在本机曾是静默坏的**，不只看得到 UI 才能发现。`opener:allow-open-path` 无自动可观测量，需真人：本地模式 → 本地记账 → 展开挂文件行 → 点「打开」。
> - **新销待办 U45 / U46**：U45 悬浮窗权限面无 sql 而 `FloatDeadline.vue` 在用账目 store；U46 全仓桌面端 **零条真 IPC 测试**（vitest 全 mock bridge / happy-dom 逃生门，Rust 无 test，无 WebDriver）→ ACL 缺口在现有十九道下天生测不到。
> - **未做（禁区与待放行）**：tsconfig 口径对齐（与 web 差异大，另批）；`@tauri-apps/*` 与 Cargo 未跟版（成对规矩管着）；`opener` 权限的运行时真人点击验证未做（失败无痕，需用户在自己窗口里点一下）。
> - 施工台账：`AGENTS/artifacts/施工书-技术债四合一批-20261019/ledger-C.md`（含逐行原始输出）。

> 📌 **2026-10-18 绘画时间·整年在画热力图（RingoTrack 款；用户拍板：纸墨墨色深浅 + 独立页 + 直接接）**
>
> - 新增工具箱页 `/tools/paint-time`（`views/tools/PaintTimeTool.vue`）：整年方格墙（53 列×7 格、墨色 5 档深浅）+ 汇总一行（近一年在画/活跃天/最长连击/当前连击/单日最高）+ 复用近 7 日周条与月对比。
> - 纯函数 `tools/heatmap.ts`（分档/网格/月份签防挤/连击）+ 组件 `components/home/PaintHeatmap.vue`；数据源＝本地 `local_time_log`（autoTime 新增 `loadHeat()`），纯本地不联网。
> - 入口两处：墨笔菜单「工具箱→绘画时间」+ 经营板块周条下「整年热力图 ›」纸签。
> - 亮暗兼容靠只吃纸墨 token（`--hq`/`--ink-rgb` 随 `data-desktop-theme` 翻色），无额外暗色代码；Playwright 亮/暗双联截图核过（截图存 `AGENTS/artifacts/`）。
> - 门禁（主代理亲跑；工作区未提交故 accept.ps1 不跑）：lint 0 错 / test 551 全过（新增 `heatmap.test.ts` 13 例）/ build(vue-tsc+vite) 绿；基线 538→551 已同步 `scripts/accept-baseline.json`。
> - 未 commit、未 push（等用户下令）。

> 📌 **2026-10-13 Tauri JS↔Rust 成对升级 + 自动通道关闸（用户拍板：连 Rust 一起升，不退回 JS）**
>
> - **触发**：Dependabot PR #15 把桌面端 7 个 JS 包单边推前（api 2.12.2 / cli 2.12.1 / updater 2.13.2 / sql 2.5.0 / notification 2.5.1 / dialog 2.8.1 / jszip 3.10.2）。
> - **官方硬口径**：https://v2.tauri.app/develop/updating-dependencies/ —— 核心 `@tauri-apps/api` 与 `tauri` crate **同 minor**；插件 npm 与 crate **精确同号**（官方会在 patch 就引入跳端改动）。
>   该比对由 tauri CLI 在 `build/dev/info` 强制执行（社区报错文案见 tauri issue #14875）；本仓 CI desktop job 只跑 `cargo check`，**碰不到这道闸**。
> - **本批配对**（6 条 `cargo update -p … --precise …`，先核心后插件；禁裸 `cargo update`）：
>   tauri 2.11.5→2.12.2、updater 2.10.1→2.13.2、sql 2.4.0→2.5.0、notification 2.3.3→2.5.1、dialog 2.7.2→2.8.1、opener 2.5.4→2.7.0。
>   连带：wry 0.55.1→0.57.0、tao 0.35.3→0.37.1、muda 0.19.3→0.20.0、tray-icon 0.24.2→0.25.1、plugin-fs 2.5.1→2.7.0（被 dialog 强制抬）、
>   tauri-utils 2.10.1、tauri-build/codegen/macros 2.7.x、runtime(-wry) 2.12.1、新增 windows 0.62.2 副本。**Cargo.toml 零改动**（`cargo update` 只动 lock）。
> - **刻意不动的四个 Rust-only 插件**（无 npm 对子、成对闸不查）：autostart 2.5.1 / global-shortcut 2.3.2 / single-instance 2.4.3 / window-state 2.4.1。
> - **实测证据**（全量输出存 `AGENTS/deps-pr15-pairing-20261013/`）：`cargo check` exit=0（1m00s）；`npx tauri info` 无 mismatch 且插件逐条同号；
>   `npm run tauri dev` dev 编译 1m15s 后 `desktop.exe` 拉起并存活，日志零 panic、零 unknown permission（仅有 thiserror crate 名命中 error 关键字，属假匹配）。
>   磁盘实测 JS：api 2.12.2 / cli 2.12.1 / updater 2.13.2 / sql 2.5.0 / notification 2.5.1 / dialog 2.8.1 / opener 2.7.0 / typescript 5.6.3 / vue-tsc 2.2.12。
> - **行为保持与已知变化**：updater 装完重启——2.13.2 `restart_after_install` 默认 true、`install_mode` 默认 passive → NSIS 仍 `/P /R`，与 2.10.1 一致，故**未动 `tauri.conf.json`**；
>   tao 0.37 起 `WM_ENDSESSION` 直接退出进程，系统关机时「关闭到托盘」偏好不再拦截（登记为已知行为变更）；
>   notification 2.5 修了 Windows `isPermissionGranted()` 恒 false → 授权分支路径会变，需真机看通知是否重复弹。
> - **权限面复核结论**：13 条 capability 标识在新版全部存在（`updater:default` 仍含 check/download/install）；`tauri-utils` 2.10.1 对本仓 conf 无新增必填项、无键名重命名，不会因 `deny_unknown_fields` 抛。
>   两处**既有**缺口转待拍板 U32：`sql:default` 不含 `allow-execute`（本仓 `bridge/db.ts` 建表走 execute）、`opener:default` 不含 `allow-open-path`（`bridge/index.ts` 走 openPath）——升级前后口径相同，非本批引入。
> - **机制关闸（防下周复发）**：`.github/dependabot.yml` 将 `/desktop` 拆为独立条目并 ignore `@tauri-apps/*` 与 `typescript`（主条目另加 `@tauri-apps/*`）；
>   Rust 侧**不建** version updates 通道，漏洞类更新继续走 Security 侧自动 PR（首例：rustls #16，警报 #83 已自动转 fixed）。
> - **声明层收口（工单审查后补）**：`desktop/package.json` 里 `@tauri-apps/api` 与五个插件由裸 `^2` 改为**精确版本**
>   （api 2.12.2 / dialog 2.8.1 / notification 2.5.1 / opener 2.7.0 / sql 2.5.0 / updater 2.13.2），与 Cargo.lock 同号——
>   以前“JS↔Rust 同号”只靠 lockfile 承载，人手一条 `npm install` 就能把 JS 单推而 `npm ci`/CI 看不出；关闸只挡得住机器人。
>   `@tauri-apps/cli`（devDep、独立发版、无 crate 对子）保持 `^2`。实跑：`npm install` 后锁仅变 6 行 specifier，解析版本零变动。
> - **发版路径实跑（收口后补，日志存 `AGENTS/deps-pr15-pairing-20261013/tauri-build-nsis.log`）**：本机 `npx tauri build --bundles nsis` 两件事得到证实：
>   ① release 编译通过（首跑 2m31s / 重跑 1m07s，`target/release/desktop.exe` 产出）；② **CLI 版本比对闸不拦**（日志进到 `Info Patching ... with bundle type information: nsis` 与 `Info Verifying NSIS package`）——
>   即本批的 JS↔Rust 成对在真正的打包路径上站住了。卡在下一步：从 GitHub 下 `nsis-3.11.zip` 工具链两次失败（TLS 意外断连 / global timeout），属本机网络取不到 release 资产，不是代码问题（EXIT=1 如实记录）。
>   另 `cargo tree -i rustls` 实测：rustls 0.23.45 **单副本**，确实经 `tauri-plugin-updater 2.13.2 ← reqwest 0.13.4` 可达（所以上批的 rustls 警报不是纸面风险）。
> - 🔴 **新发现 U33：桌面发版流水线从未真跑过**：`desktop-release.yml` 运行记录为零、仓库 variables/secrets 各 0 条、无 `desktop-v*` tag；
>   且 `tauri.conf.json` 无 `bundle.createUpdaterArtifacts`，而流水线 `:98` 硬找 `*.nsis.zip`（官方文档：只有取 `"v1Compatible"` 才出该命名）。
>   首版发布前须先配更新基址 + 签名私钥 + 定该命名口径，否则第一次发版必红——需用户账号权限，代理代不了。
> - ✅ **2026-11-24 订正（TB-B8DOC）**：上条「代码侧未接配置」口径已过期。
>   - U33 代码侧已落地（PR #100 已合 2026-11-22）：`tauri.conf.json:37` 现设 `"v1Compatible"`，产物命名口径已定。
>   - 流水线已加构建期注入 PUBKEY/BASE + 四道失败闸；防回退哨兵见 `desktop/src/__tests__/b8-updater-channel-guard.test.ts`。
>   上条中「运行记录为零 / secrets 各 0 条 / 无 tag」用户侧现状仍属实——剩余纯用户操作：生成密钥对 + 配 secrets/variables + 打 `desktop-v*` tag 真机验签（代理不可做）。
> - **待用户终验（代理证不到那一层）**：自绘标题栏拖拽/最小/最大/还原/关闭、托盘左键与菜单回调、通知弹窗次数、原生文件选择器 open/save、
>   本地 SQLite 建表→写→读→跨窗广播、撕悬浮三窗与 window-state denylist、`asset:` 图在新 wry 下可加载。
> - **遗留**：U31 桌面工具链与 web/shared 收敛（typescript 5.6 + vue-tsc 2.x → 5.9 + 3.3，属 major 级、单独一批）；tauri 2.12.3 补丁与 cli 2.12.2 未取（成对口径取与 npm 同号的 2.12.2）。

> 📌 **2026-09-27 文档专项审计归档批（桌面侧，U18 销账；纯文档零代码）**
>
> - 正文 45 块→5 块（搬 40 块）：第 6 块起（8/26 波17 四件→8/24 立项准备）整段搬 `desktop/docs/archive-20260927/STATUS-archive-20260927.md`，逐行哈希零丢失；本目录首卷归档。
> - 看板刷新：基线 281→538、9/5 批提交态改准、补 HEAD 行（此前滞后约 22 天，系五路侦察之一实测发现）。
> - 历史块内旧 `workspace/temp/` 指针不改写原文（按 `AGENTS/README.md` 映射规则解析，现居 `AGENTS/workspace/temp/`）；已归档文书的活指针改 `docs/comms/archive-20260927/` 前缀。
> - 下方「待研判项」三份引用件两份已归档（多端调研/画师生态），指针已重指；活文档（CF/更新通道手册、接入清单、本地上传研判）均未拍板未销，原地保留。


> 📦 **2026-09-05 ~ 2026-08-26 的五块历史条目已归档 → `desktop/docs/archive-20261021/STATUS-archive-20261021.md`（2026-10-21 归档批，原文原样搬迁）。**


## 已拍板决策索引（详请见 REQ-014）

| 领域 | 摘要 | REQ-014 出处 |
|------|------|--------------|
| 框架/平台 | Tauri 2 + Vue 3（与 web 同栈），Windows 首发；desktop-bridge 逃生层强制 | §技术选型 |
| 模式 | 双模式完全分离（本地脱网/云端登录），仅本地数据可导出 | §模式设计 |
| 功能 | F1~F8（一轮）+ F9~F13（二轮）：文件/记账/约稿条/小票/图缓存/档案/时间统计 + 快查卡/录单/排期三视图/完稿宣传链/成品归档再许可 | §功能清单 + §二轮章 |
| 首页 | **4 板块**（今日要办/经营/留言/订单速览，代码 `desktop/src/panels/contract.ts`）；定制收敛为显隐 + 装裱纸式 + 模块开关，**拖排已退役**；配置页留网页；工具箱搬 3 留 16 | §二轮章 ⚠「7 板块 + 复用拖排」已被 8/25 插件化拍板推翻（事实源 `docs/comms/插件化研判-板块契约-20260825-已拍板.md` §4.5）；8/24 二轮原文保留可追溯 |
| 窗口化 | 选 B 可拆悬浮组件（首发仅撕计时器/今日待办/截稿倒计时），专注画画模式首发；布局偏好**只存本地**（localStorage 键 `shihui-desktop-prefs-v1`，不写 `dashboard_prefs`、不传服务端） | §二轮章 ⚠「复用 dashboard_prefs」已被 8/25 亲定口径 γ 推翻（事实源 `desktop/src/stores/prefs.ts` 头注 + 同上拍板件 §4.4） |
| 体验 | 托盘快照/系统通知/全局快捷键首发；代写系统日历二期；开机自启静默到托盘 | §二轮章 |
| 登录 | TOTP 首发 + 90 天长效会话（方案 A 服务器记账式）+ 设备清单可踢；Passkey 二期 | §二轮章 |
| 更新 | 自托管静默更新（latest.json + NSIS + Ed25519 验签）+ SignPath 代码签名 | §技术选型 |
| 签名 | SignPath（防 SmartScreen 误报）与更新签名（防掉包）两回事都要做 | §二轮章 |
| 品牌图标 | 全端图标、Favicon 与印章 Logo 统一单朱砂「绘」字（`#BC3A2B`/`#FBF7EC` 楷体扁平）；全称保留「拾绘」 | 2026-12-07 拍板 |

## 安全口径三条（开工前强制基线）

1. **凭证**：记账式会话（设备表一张账：登录记账/踢人撕账/顺延改账/设备清单同账）+ 登录凭证强制存 Windows 系统保险箱（凭据保管柜），不存明文文件
2. **免验证通道**：CF 只放行登录类接口、不整站放行；桌面端「身份标签」落档写死「可伪造、非防线」，真正防线=应用层限流/锁定/重放防护 + AOP
3. **更新防投毒**：签名私钥永不进服务器（CI 签名） / 客户端验签失败拒装 / 服务器保留前几版包可回滚

## 开工任务清单（按序执行）

- [ ] SignPath 开源签名申请（条件已核实满足；失败自动回退「不签名+下载页指引」，无需重拍）
- [x] Tauri 2 脚手架（Vue 3 + TS + 官方插件），`desktop/` 目录结构落地（824，见顶部最新条）
- [x] desktop-bridge 适配层首层（824：前端收口+逃生门+Rust 命令模块；F8 原生命令接入时扩充）
- [x] 共享组件方案定契（824 拍板方案 A：根目录 shared/ 公共仓 + file: 接线，零搬家；F3/F4 迁入另开搬家批）
- [x] 后端增量：桌面 token 类型 + 设备表（记账式会话）；登录留痕复用（824，迁移 v73，见顶部最新条）
- [ ] CF 规则调整：登录类接口免验证放行；身份标签仅分流（824 手册就绪：`docs/comms/CF-免验证通道执行手册-20260824-待后台执行.md`；卡在用户 CF 后台执行，无凭证不代操）
- [~] 更新通道：Caddy 静态托管（只读）+ CI 签名流水线 + 旧版保留（825 仓库侧全部就绪；服务器侧待用户按《更新通道执行手册》执行：正式密钥/仓库配置/目录/首发投递）
- [x] 桌面端门禁体系（824 建齐）：`npm run lint` / `npm run test`（基线 6）/ `npm run build` / `cargo check`
- [ ] 双端回流三项（F9 快查卡 / F11 容量标识 / F12 完稿引导）与桌面端施工同批落地
- [~] 第三方软件接入研判（824 研判建议清单已产出待拍板 → `docs/comms/桌面端第三方接入研判清单-20260824-待拍板.md`；原排期钉在：更新通道收尾后、桌面端功能施工批启动前——研判结论影响 F10 录单导入/素材集成等施工决策；输入=待研判项索引里的五路调研报告）

## 待研判项（未拍板，仅索引）

- **多端调研（手机/平板/macOS/Linux）——✅ 全部拍板完（824 用户）：四端都不做、全备案**。
  - 调研落档 → `docs/comms/archive-20260927/多端调研-手机平板MacLinux-20260824-已拍板.md`（9/27 归档）。重评触发：①手机/平板＝桌面端稳定运营后看画师反馈（倾向 PWA）；②macOS＝用户规模变化或免费签名渠道出现；③Linux＝真实需求拉动。调研事实与路线结论保留备查，不构成任何施工依据。
- **第三方软件接入研判**：五路调研落档 → `docs/comms/archive-20260927/画师软件生态与开放接口调研-20260824-待桌面端研判.md`（9/27 归档；接口事实系 2026-08 快照，开工前必重核）。
  - 要点：Eagle 本地 REST API（9.4 分）为素材集成首选、Ko-fi/爱发电为订单导入管道、CSP/Procreate/米画师/微信为死墙；与桌面端本地优先架构同构。
  - 研判产出（824 拍板①~⑤已落地）：首期＝Eagle 双向 + 通用文件导入；二期＝爱发电 + ICS；Ko-fi/Bluesky 预留；脱网口径＝不碰公网（localhost 允许）。
  - 剩余技术复核 2 项（Eagle 版本 / 爱发电接口）→ `docs/comms/桌面端第三方接入研判清单-20260824-待拍板.md`。
- **本地数据上传兼容研判**（824 用户新提，研判已产出待拍板）：未来是否支持把桌面本地模式记账数据上传平台、如何做去重/上传/防冲突。注意：落地需改 810 拍板的「双模式完全分离、本地与平台订单零关联」铁律，本研判定位重评材料。建议倾向：默认不动铁律；若将来要做，只做单向一次性逐条搬运（复用现有录单 API、服务器零改动、本地原件保留、永不双向）。最大风险＝口径风险 + 三笔翻译损失（本地无 QQ 号/0 元单无入口/收入统计失真）。待用户确认 8 项（根问题：是否动铁律）+ 技术复核 3 项 → `docs/comms/本地数据上传兼容研判-20260824-待拍板.md`。拍板前不构成任何施工依据。


## 接手指引

- **发布前待办唯一汇总**：`desktop/docs/发布前待办清单-825.md`（825 建；硬依赖/应完成/验收欠账/拍板项/不在范围五组；发布前事项一律进该清单，不再散落开放项）
- 接手桌面端工作：先读本文件顶部最新条 + REQ-014「2026-08-24 二轮功能研判拍板」章
- 拍板落档纪律：桌面端专属拍板 → 本文件；跨端/平台级拍板 → 主 `docs/comms/STATUS.md`
- 领地纪律：`desktop/` 与 `web/`、`server/` 并行施工时按文件划领地，共享组件先定契约后动手
- 门禁口径（824 建齐）：`cd desktop && npm run lint && npm run test && npm run build`，Rust 侧另跑 `cargo check`；首启验证=`npm run tauri dev`
