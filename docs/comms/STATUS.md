# 全局状态（一号维护，其他角色只读）

## 看板（2026-12-08 迁移后刷新）

- **本机根目录**：仓库已迁至 `D:\Inkglean\Inkglean-master`；旧 `D:\Hermes Agent CN Desktop\workspace\artist-commission` 仅作回滚备份
- **HEAD 与推送**：`855e47a`（品牌 Logo 统一批）已推送 origin/master；新根远端已改回 `AxelBeary` + `Mistwhisker`
- **线上**：✅ 本机容器已切十四批镜像（healthy / root 200 / schema v89）；⚠️ 服务器仍未拉取，需跑 `bash scripts/update.sh`
- **基线**：迁移 **v89**；server **2554** / web **1867** / desktop **709**（Rust **39**）/ shared **74** / e2e 15
- **门禁**：上一批 `accept.ps1` 二十二道全绿 @ `22748a79`（257s）；迁移后新根已跑桌面 3 门 + `tauri info` + `cargo test` 39
- **安全告警**：dependabot open = **0**；open PR = **0**；open issue = **0**；镜像漏洞 **126→58、critical 6→0**（十四批，scout 实测）
- **发版**：Release latest = **v1.2.0**；桌面端 U33 已于 11-28/29 跑通（`desktop-v0.2.0` / `desktop-latest`）
- **镜像**：`ghcr.io/axelbeary/inkglean:latest`（sha256:96abdea3…，641 MB，0C/6H，run 47549990928 ✓ 1m21s）；服务器侧待 pull
- **在途**：门户前端美化 + for-artists 能力展示批（12-08）已改未提交，见下条；迁移批已收口
- **品牌 Logo（2026-12-07 拍板）**：全端图标、Favicon 与印章 Logo 统一为单个朱砂「绘」字（`#BC3A2B` / `#FBF7EC`）；品牌全称文字保留「拾绘」
- 🔴 **公网部署注意**：`platform_config.admin_qq` 必须非空（否则全站无人是管理员，静默 403）

**下一步**：① 服务器 `bash scripts/update.sh` 拉新镜像 ② 观察 03:30 日备份应为 `BACKUP_OK`+`VERIFY_OK` ③ 新根按旧值重建 `.env` 后跑 `npm run test:e2e` 复验 ④ GitHub 侧无值核对 4 个 secret/variable 名与 `desktop-v*` run

## 2026-12-08（二）✨ 门户前端美化 + /for-artists 展示后台巧思（已改未提交）

- **拍板（制作人 12-08）**：主页左侧主按钮「进入画师端」改为「登录 / 注册」直进 `/login`，与 /for-artists 同文案
  - 「它是什么？」与面板空白点击仍进 `/for-artists`；推翻 B3 卡「两钮同进介绍页」旧口径，两处测试已同改
- **预备动画**：`web/index.html` 旧三张画师卡骨架（对应已撤的目录区）换成朱砂「绘」印 + 品牌名 + 墨线扫动
  - 内联脚本一字未动，CSP sha256 实算仍为 `jzYB8Dl3…`；亮色底改门户纸色 `#faf8f5`
- **目录筛选抽搐根因**：auto-fit 让 2 张卡从 312px 撑到 476px + 离场卡占格 0.2s 后剩余卡瞬跳
  - 改 auto-fill + before-leave 按 patch 前快照钉位 + FLIP 滑位；帧轨迹实测离场原地淡出、留场平滑滑入
- **for-artists 试用台**：四面板高 345~518px，原硬切且下方整页跳；现外壳高度补间 + 面板淡切
  - 窄屏标签条选中项自动滑入、隐藏滚动条与「全部已上线」小签；查单页长值可折行
- **校验（前半）**：1836 tests 全绿；新增 2 例 + 改 2 例均做变异检查变红
- **试用台第 02 台「自由收款节点」**：开关加一期、拖手柄改比例、弹性回弹/脱离并入尾款，客户手机同步 ¥800 分期
  - 口径照搬 PaymentBar / WorkflowPaymentEditor，引用 `constants/workflow`；脱离线 150bp 由测试对账 PaymentBar 源码
- **订单推进台加「节点话术」**：变量按后台同口径替换，复制恒为成品文本（不唤起 QQ）；中文 token 即后台契约
- **算价器分客户/画师两视角**：增项胶囊拖放/菜单启停、尺寸可约/展示/关闭、本尺寸差异价；拆成 4 件
- **新增「这些小事」12 条 + 对比表第 6 行**：只收 v1.2.0 已发布能力；过程稿双版对比未发布未写
- **字库约束**：新中文须在文楷 00 包内（「鹿」「马」「碰」「悔」曾触发 font-wencai-layering 红，已换字）
- **校验（终版）**：web lint 0 错（5 warning 存量）/ **1867** tests / i18n / build / file-size 全绿；新用例均做变异检查
- **留痕**：`AGENTS/ui-polish-20261208/`（gates*.log、mutation.log、measure-p*.log、截图；施工图 plans/）
- **待办**：STATUS 正文已 6 条，第 6 条起需单独一批归档

## 2026-12-08 📦 本机仓库迁移至 `D:\Inkglean\Inkglean-master` + 散落树回收（已收口）

- **迁移**：本地 clone 建新根（HEAD `855e47a`、tracked **1822**），`git fsck` 干净；远端改回 `origin=AxelBeary` / `fork=Mistwhisker`
- **随迁运行时**：`data/`（52 件）、`server/data/`（7）、`uploads/`（9）、`server/uploads/`（11）逐文件 sha256 **一致**
- **本机件不入库**：`.env` 未随迁（须本机重建）；`docker-compose.override.yml`、`inkglean-installer-v1.2.0.zip`、`desktop/src-tauri/gen`、图标 android/ios 已就位
- **散落树回收**：`AGENTS/wt`、`pr-audit-20261126/wt`、`wt115`、`merge-114` 四组 0 文件空壳树送系统回收站（均不在 `git worktree` 登记）
- **AGENTS 规整**：`AGENTS/README.md` 增「迁移与目录归位」节，写明新根、外部同名 `AGENTS.md` 不构成项目规则、空壳树不得重建
- **桌面端验证（新根实时跑）**：lint **0 错**（4 warning 存量）/ test **709** / build ✓ / `cargo test` **39** / `tauri info` 无 JS↔Rust 错配
- **发布配置**：`desktop-release.yml` 四道注入闸与「私钥只进 secrets」口径未变；GitHub 侧 4 个 secret/variable 与 `desktop-v*` run 仍需用户无值核对
- **留痕**：`AGENTS/迁移整理收口-20261208.md` + `AGENTS/verification-20261208/`（均 gitignore）

## 2026-12-07 🏷️ 品牌 Logo 总设定拍板：全端图标、Favicon 与印章统一单「绘」字

- **总设定**：拾绘（Inkglean）全端应用图标、网页 Favicon 与界面印章 Logo 一律统一为单个朱砂「绘」字；品牌全称文字仍保留「拾绘」。
- **视觉规范**：满幅纸墨朱砂圆角方底 `#BC3A2B` + 近白宣纸楷体「绘」`#FBF7EC`（扁平无渐变），与桌面端图标源同源。
- **落点**：桌面端标题栏/关于/登录页印章、全套 Tauri 图标与源脚本、`desktop/index.html`、网页 `favicon.svg`、门户 `portal.brandSeal` 与问候卡 `dashboard.greetStamp`。
- **保留不动**：`web/src/assets/logo.webp` 与 `web/public/assets/logo.webp`（登录页吉祥物与 OG 兜底图）；价目卡/小票 `sealText` 属画师落款印（桌面端按昵称覆盖，默认兜底「拾绘」）。
- **校验**：web lint 0 错 / 1834 tests / i18n / build 全绿；desktop lint 0 错 / 709 tests / build / `tauri info` 零错配；Rust `cargo test` 39 全过；交接单 `docs/comms/handoff-20261207/HANDOFF-20261207.md`。

## 2026-12-05（十四）🛡️ 镜像漏洞 critical 清零：删 npm CLI + 刷 base + 修预编译 BACKUP_DIR 两处 bug（已收口）

- **起点**：Docker Desktop 报 `commission-web:latest` 126 条（6C/46H/27M/46L）——79 条 deb、46 条镜像自带 npm CLI、1 条 dompurify（仓库已锁 3.5.0）
- **改法**：Dockerfile 终态删 npm/corepack/yarn（19MB，运行期零调用）；compose `build.pull` + CI `--pull` 强制刷 base；新增 `scripts/scan-image.sh` 门禁（只拦「可修复的 critical」）
- **顺带修真 bug**：`backup-uploads.ts`/`restore-db.ts` 原用 `ROOT` 推 `data/backups`，预编译后 ROOT=/app/server → 上传备份 EACCES、DB 自愈恢复找不到备份；改取 `shared/backup-paths.ts`
- **运维口径**：容器内已无 npm/npx，`npx tsx` 一律改 `node dist/scripts/*.js`（daily-backup.bat / menu.sh / OPS.md / demo-data 注释已同步）
- **实测**：126 → **58（0C/6H）**、镜像 710→641MB；冒烟 health 200 + 备份 BACKUP_OK + 自愈 RESTORE_OK（证据 `AGENTS/scan-20261205/`）
- **校验**：server typecheck 0 错 / lint 0 错 / **2554 tests 全过**；script-perms、file-size、workflow YAML+shell 语法均过
- **CI 门禁**：发版流水线已接 trivy 0.77.0（`docker save → tar`，无凭据、不依赖 docker.sock），只拦可修复 critical；本机 scout 脚本双向实测 exit 0/1

## 2026-12-05（十三）🧹 文档整理批：两册大文档拆册 + 102 件孤儿参考件清理 + 索引补齐（已收口）

- **范围**：按 9/17 F-32 处置意见与 12-05 文档清点方案（全仓 392 个 .md / 4.47 MB）执行；**只动文档，零代码改动**
- **拆册一**：`docs/开发自参考.md` 777→**433** 行——目录树 v0.19 + API 端点 + 表/迁移清单整节搬入 `archive-20261205/开发自参考-目录树与API清单-v0.19.md`
  - 原地换成「目录概览（顶层 10 行）+现行事实源指键」；目录树原文逐字在归档件内（含 v0.19 年代声明）
- **拆册二**：`docs/维护说明书.md` 799→**303** 行——日常维护 / 数据备份 / 故障排查整节搬进新册 `docs/运维手册-日常与故障.md`（**511 行**）
  - 主册保留部署/架构/域名/环境变量；两册互指，备份命令口径回归 `docs/OPS.md`
- **清理**：删 102 件零引用技能参考/模板/脚本件（**422,692 字节**）——双口径核实无引用；逐件清单与恢复命令留 `archive/skills/ORPHANS-REMOVED-20261205.md`
- **归档**：`handoff-20261203/HANDOFF-20261203.md` → `archive-20261205/`；该卷新增 `README.md`（逐件清单 + 校验方式 + 回滚点）
- **索引补齐**：evidence 名册补 5 行（库内 12 件全登记）；comms README 补 `archive-20261205/` 行、订正「唯一总账」措辞（U 系列 / N 系列分开）
- **排版与尸体**：825 清单 8 处超长行按标点断行（字符级等值，20 个条目不变）；修复其第 11 项残缺指针；STATUS 规则行 209→≤198 字
- **留痕**：文档清点方案⒈逐条证据在 `AGENTS/wave-20261205b/`；扬动历史字段的整文校验见各次提交说明
- **不动清单**：REQ-044 定稿话术 / THIRD-PARTY-NOTICES / SECURITY / CODE_OF_CONDUCT / REQ-014；四份底盘样式与设计语言提案未动
- **校验**：`accept.ps1` **二十二道全绿 @ 22748a79（257s）**（server 2554 / web 1834 / desktop 709 / shared 74 / e2e 15 全过）

## 2026-12-05（十二）🎯 首屏字体瘦身 3.68MB→268KB + 图片像素炸弹防线 + 过程稿灯箱 + 异地备份（已收口）

- **范围**：按 `02-深度研判总决断书` 五项裁决一批做完；四路子代理并行施工 + 一号逐项复核收口
- **A 安全（P0）**：新增 `server/src/shared/sharp-safe.ts` 收口全仓 3 处 sharp 调用：默认 `limitInputPixels` 40MP（env `UPLOAD_MAX_INPUT_PIXELS` 可调、脏值回落只 warn 一次）+ `failOn:'error'`
  - 上传入口 `assertImageContent` 同时校验「文件头声明像素预算」与「魔数↔扩展名同族」，内容守卫拆至 `upload-content-guards.ts`
  - **行为变更（已登记）**：>40MP 图现在直接 400 拒收（此前会收下但剥 EXIF 失败→GPS 静默外泄）；48MP 手机原图需调大 env
  - 新增 12 例回归；3 次变异全变红（含「拆掉路由接线仍能变红」，证明用例走的是真实入口）
- **B 首屏（P0）**：删除自托管 Noto 10 包 2.06MB（仅 400 单字重→全站算法假粗体），文楷改离线两级分层重切
  - 00 首包 = `zh-CN.ts` 全部汉字 + ASCII/标点；01-06 动态层按码位均分；`subset_wencai.py` 支持 `--src` 且幂等
  - **首屏字体 3.68MB → 268KB（-92.7%）、16 请求 → 1**；首屏阻塞 CSS gzip 25.3KB → 15.3KB（-39.6%）
  - 新增 6 例分层守卫（产物↔coverage.json 双向漂移、「首包覆盖全部 UI 汉字」均可检出；3 次变异全红）
- **C 门面（P0）**：删 `/for-artists` 第⑤节「界面」截图占位区（296×185px 看不清、与上方真实沙盒 70%~85% 重复）
  - 连带 9 对词条与 `ArtistShotPlaceholder.vue`；用例改「不得回潮」负向守卫（删 4 条旧断言已按 `-TestTamperAck` 裁决）
- **D1 运维（P0）**：`server-backup.sh` 增可选 `RCLONE_REMOTE`（copy 非 sync、失败不改退出码）+ `HEALTHCHECK_PING_URL`（EXIT trap 覆盖全部早退路径）
  - `patrol.sh` 按 ALERT ping 原 URL / `/fail`；顺带把 `server/scripts/patrol.sh` git mode 644→755（原本 crontab 直跑会 permission denied）
  - `.env.example` 与《维护说明书》补三变量两小节；沙箱 stub 实测 52 断言（5 次变异全红），并修正文档里已过时的 F-16 产物命名描述
- **D2 体验（P1）**：过程稿拆卡 `TrackPreviewsCard`（TrackOrder 795→770 行），新增 `PreviewLightbox`/`PreviewCompare`
  - 客户查单页与画师端 `PreviewPanel` 共用：点缩略图开高清灯箱（键盘可达、关闭回焦、换签自愈），≥2 张开双版卷帘/透明度对比
  - 新增 33 例（2 次变异全红）；布局自检新增 UI 野生圆角 0 / 离栅 0，存量页面与 HEAD 逐值一致
- **验证与留痕**：`accept.ps1` **二十二道全绿 @ 443a3c49（255s）**；分项完整日志在 `AGENTS/wave-20261205b/`
- **基线**：server 2542→**2554** / web 1795→**1834**（+6 字体、+33 灯箱；C 删 2 补 2 净 0）；迁移仍 v89
- **未做**：镜像未重建（docker-publish 仅 v* tag/手动）；线上未拉新镜像；`RCLONE_REMOTE`/死人开关未在真机配

> 📦 **2026-12-04（十）与 2026-12-05（十一）已归档 → `docs/comms/archive-20261208/STATUS-溢文-2026-12-04至2026-12-05十一.md`（2026-12-08 归档批，原文整段原样搬迁）。**
