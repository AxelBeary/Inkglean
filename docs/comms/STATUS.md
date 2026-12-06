# 全局状态（一号维护，其他角色只读）

## 看板（2026-12-07 凌晨刷新）

- **HEAD 与推送**：本批品牌 Logo 统一（web+desktop+Tauri 全套图标单「绘」字）已过最小门禁并推送 origin/master
- **线上**：✅ 本机容器已切十四批镜像（healthy / root 200 / schema v89）；⚠️ 服务器仍未拉取，需跑 `bash scripts/update.sh`
- **基线**：迁移 **v89**；server **2554** / web **1834** / desktop **709**（Rust **39**）/ shared **74** / e2e 15
- **门禁**：全仓 `accept.ps1` **二十二道全绿** @ `22748a79`（**257s**）；本批跑完 web 4 门 + desktop 3 门 + `tauri info` + `cargo test` 39 + 单行防阀
- **安全告警**：dependabot open = **0**；open PR = **0**；open issue = **0**；镜像漏洞 **126→58、critical 6→0**（十四批，scout 实测）
- **发版**：Release latest = **v1.2.0**；桌面端 U33 已于 11-28/29 跑通（`desktop-v0.2.0` / `desktop-latest`）
- **镜像**：`ghcr.io/axelbeary/inkglean:latest`（sha256:96abdea3…，641 MB，**0C/6H**，run 47549990928 ✓ 1m21s）；服务器侧待 pull
- **在途**：无。品牌 Logo 统一批已收口；交接单 `docs/comms/handoff-20261207/HANDOFF-20261207.md`
- **品牌 Logo（2026-12-07 拍板）**：全端图标、Favicon 与印章 Logo 统一为单个朱砂「绘」字（`#BC3A2B` / `#FBF7EC`）；品牌全称文字保留「拾绘」
- 🔴 **公网部署注意**：`platform_config.admin_qq` 必须非空（否则全站无人是管理员，静默 403）

**下一步**：① 服务器 `bash scripts/update.sh` 拉新镜像（本机无服务器 SSH 凭据，需你在服务器执行） ② 观察首次 03:30 日备份应为 `BACKUP_OK`+`VERIFY_OK`（出现 `npm: not found` 即脚本没更新） ③ 可选：`tsx` 移 devDependencies 再瘦 30~40MB ④ 过程稿灯箱 375px 真机点验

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

> 📦 **正文块-2026-12-03（六）已归档 → docs/comms/archive-20261205/STATUS-正文块-2026-12-03.md（2026-12-05 归档批搬出，原文原样搬迁）。**
> 📦 **正文块-2026-12-03/04（七）已归档 → `docs/comms/archive-20261205/STATUS-正文块-2026-12-03-04（七）.md`（2026-12-05 归档批搬出，原文原样搬迁）。**
> 📦 **正文块-2026-12-04（八）已归档 → `docs/comms/archive-20261205/STATUS-正文块-2026-12-04（八）.md`（2026-12-05 整理批搬出，原文原样搬迁）。**
> 📦 **正文块-2026-12-04（九）已归档 → `docs/comms/archive-20261205/STATUS-正文块-2026-12-04（九）.md`（2026-12-05 十四批搬出，原文原样搬迁）。**

> 📄 **2026-12-06 凌晨交接单 → `docs/comms/handoff-20261206/HANDOFF-20261206.md`**（当前终态、本批过程、五类坑、回滚手法；只写过程不重复台账）。
