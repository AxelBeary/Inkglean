# OPS.md — 运维手册（版本更新 / 备份与恢复）

> 建立：2026-08-09（外部审计 P0-1 修复）；2026-08-11 增补（审计批E R-6：uploads 备份 / restore 脚本 / DB 自愈 / GC 窗口）；2026-08-19 新增版本更新章节（§0）
> 背景：记账系统为单点 SQLite 文件（data/commission.db）+ 全部作品/参考图/交付文件（uploads/），
> 两者都无备份=容器/磁盘损坏即全部丢失。完整备份 = DB 快照 + uploads 归档（缺一不可）。
> 本文档讲「版本更新 / 备份 / 恢复 / 保留策略」，日常运维操作见《运维手册-日常与故障.md》，部署见《维护说明书.md》。

## 0. 版本更新（日常运维首条纪律：及时更新）

> **用户须知：每次收到新版本发布通知后，请及时在服务器上运行 `bash scripts/update.sh` 完成更新。**
> 长期不更新会累积迁移跨度与行为差异，越晚更新风险越大；及时更新则每次都是小步、可回滚。

Linux 服务器（项目目录内）：

```bash
bash scripts/update.sh
```

脚本自动完成全链路（无需手工步骤）：更新前 DB 备份（VACUUM INTO 不停服，保留 2 份轮转）→ `git fetch` + 快进合并拉新代码（分叉时按原因给对齐指令）→ 写版本标记（data/version.json，管理后台「系统更新」面板据此显示）→ 重建容器 → 等 healthy（150 秒上限）→ 体检（健康接口 + 迁移版本）→ 汇报新旧版本与回滚命令。

- 任一步骤失败即停，并直接给出回滚命令（`git reset --hard <旧版本> && docker compose up -d --build`）；备份失败会给警告与 5 秒取消窗口。
- 拉取环节按原因分诊、各给对应指令：连不上远端 → 网络/代理/凭据；本地未提交改动挡住快进 → 先 stash；**远端 master 被改写历史（force-push / rebase / filter-repo）** → 识别后打印「备份分支 → `git reset --hard origin/master` → 重跑脚本」三条对齐命令，并提示先核对 `git log --oneline origin/master..HEAD`，不再笼统甩一句「检查服务器网络」。脚本自身只打印指令，不建分支、不 reset。
- 前提：服务器目录是 git 仓库（v124 起安装已默认 git 克隆；早期 ZIP 安装需先按《维护说明书》切换为 git 安装）+ docker 可用。
- 更新后请打开网站抽查一遍（脚本末尾也会提示）；管理后台「系统更新」面板可核对当前版本是否已追上 GitHub master。
- Windows 宿主开发机不走本脚本（开发环境直接 git pull + 本地起服即可）；本脚本面向 Linux 生产部署。
- 手工更新流程（不用脚本时的底线方案）见 §7；正常情况下优先用 update.sh。

## 1. 备份命令

容器内（或任何能访问数据卷的机器）：

```bash
# ① DB 快照（DB_PATH 由 compose 注入 /app/data/commission.db）
docker compose exec -T -w /app/server web node dist/scripts/backup-db.js

# ② 上传文件归档（UPLOAD_DIR 由 compose 注入 /app/uploads）
docker compose exec -T -w /app/server web node dist/scripts/backup-uploads.js

# 宿主机本地开发库（在**仓库根**执行，勿 cd 进 server）
# 原因：backup-uploads.ts 按 cwd 相对 ./uploads，cwd=server 时会备到陈旧的 server/uploads/ 且静默成功；
#       backup-db.ts 走仓库根绝对路径不受影响——同一条命令里一半对一半错、错的还静默成功。
node server/scripts/backup-db.ts        # DB
node server/scripts/backup-uploads.ts   # uploads
```

- 脚本：`server/scripts/backup-db.ts`（DB）+ `server/scripts/backup-uploads.ts`（uploads）
- DB 原理：SQLite `VACUUM INTO` 一致性快照——运行中的库直接出完整独立 .db 文件，WAL 安全，不停服。
- uploads 原理：Node 原生 zlib + tar 流打包（ustar），含 `.recycle-bin`（回收站内仍是用户数据），零新依赖。
- 成功输出：DB 为 `BACKUP_OK <文件路径>`，uploads 为 `BACKUP_OK <文件路径> (<大小> bytes, <N> files)`；失败输出均为 `BACKUP_FAILED <原因>` 并退出码 1（cron 可据此告警）。

## 2. 备份存放位置与保留策略

- 容器内：`/app/data/backups/`（宿主 `./data/backups/`）
- 文件名：`commission.db.bak-<ISO时间戳>`（DB）+ `uploads-<ISO时间戳>.tar.gz`（文件），按文件名排序即时间序
- 保留（2026-08-15 用户拍板三档，依据 `server/scripts/backup-db.ts` 的 `KEEP_BY_TIER`）：**DB 分三档**——daily 每日档留 **7** 份 / deploy 部署前档留 **2** 份 / weekly 每周档留 **4** 份（约 13 份）；**uploads 最多 2 份**。超出自动删最旧（脚本内置，防磁盘撑爆；轮转严格只认本档正式产物，`bak.vN`/`bak-pre-*` 等异名档一律不纳入、绝不删除）
- 建议：配合宿主机 cron 每日执行 + 定期把 data/backups 同步到异地（如网盘/对象存储）

宿主机 cron 示例（每日 03:30，DB 与 uploads 都要备）：

```cron
30 3 * * * cd /path/to/artist-commission && docker compose exec -T -w /app/server web node dist/scripts/backup-db.js && docker compose exec -T -w /app/server web node dist/scripts/backup-uploads.js >> /var/log/commission-backup.log 2>&1   # -w /app/server：与 entrypoint 的 cwd 一致（镜像内无 npm/npx）
```

### Windows 计划任务（实际在用）

Windows 宿主的每日备份由计划任务 `CommissionDailyBackup` 在 03:30 触发仓库根目录 `daily-backup.bat`，日志统一追加到 `data/backups/daily-backup.log`（`daily-backup.bat:6,16`）。

- **依赖**：Docker Compose 服务可用（脚本调用 `docker compose exec -T web ...`）；宿主机 `node` ≥ 22.6 且在 PATH（校验阶段执行 `node scripts/verify-backup.mjs`）；仓库根/server 依赖已安装（校验使用 `better-sqlite3`）——见 `daily-backup.bat:7-8`。
- **执行内容**（按 `daily-backup.bat` 实际步骤）：
  1. 脚本先 `cd /d "%~dp0"` 定位仓库根，确保 `data/backups/` 存在；先用 `scripts/rotate-log.ps1` 按 5MB × 3 份轮转日志（best-effort），再用 `scripts/backup-log.ps1` 写 UTF-8 时间戳起始标记；
  2. `docker compose exec -T -w /app/server web node dist/scripts/backup-db.js` 产出 DB 快照，解析 `BACKUP_OK <路径>`；
  3. `node scripts/verify-backup.mjs <路径>` 执行 SQLite `integrity_check` + `foreign_key_check`，未得到 `VERIFY_OK` 即退出 1（损坏产物不放行）；
  4. `docker compose exec -T -w /app/server web node dist/scripts/backup-uploads.js` 备份 uploads；DB/校验/uploads 任一步失败写 `DB_BACKUP_FAILED` / `BACKUP_ARTIFACT_NOT_FOUND` / `VERIFY_FAILED` / `UPLOADS_BACKUP_FAILED` 标记并以退出码 1 结束（日志轮转失败仅记 `ROTATE_LOG_WARN`，不阻断）。
- **日志**：`data/backups/daily-backup.log`，超过 5MB 由 `rotate-log.ps1` 轮转为 `.1`/`.2`/`.3`（最多 3 份，best-effort）。同脚本无参调用还会轮转接管清单（MANAGED）上的 `data/server.log`（本地非 Docker 服务端日志，同一 5MB×3 口径，见 §14），`daily-backup.bat` 步骤 0 已接线。
- **换机重建**：新机满足上述依赖后，把 Windows 计划任务指向新仓库根 `daily-backup.bat`，沿用任务名 `CommissionDailyBackup` 与 03:30 时间，手工触发一次并核对 `daily-backup.log` 出现 `BACKUP_OK` 与 `VERIFY_OK` 后再放行。仓库内没有创建/迁移计划任务的脚本，任务本身需在 Windows 计划任务中配置。

### 2.1 备份链巡检（每日必查：备份「根本没跑」比「跑失败」更难发现）

> 建立：2026-09-05（9/5 文档系统交叉审计工单 F-04）。
> **仓库里早就有现成巡检脚本 `server/scripts/patrol.sh`，本节只负责把它挂上、并给出本机自查方法与判读纪律——不要再另写一套巡检口径。**

#### A. Linux 服务器：挂 cron 跑 `server/scripts/patrol.sh`

脚本是 **POSIX sh**（`#!/bin/sh`，只用 `ls/date/df/find/docker compose`，零 npm 依赖），做**六项**检查：
①容器健康 ②备份新鲜度 ③磁盘余量 ④登录页可达（容器内 node fetch，不用 curl）⑤uploads 目录存在性 ⑥迁移自动备份计数。
异常打印一行 `PATROL_ALERT <项>: <细节>`，六项全过打印 `PATROL_ALL_OK`，退出码 0/1。**它自己不写任何文件、只往 stdout 打印**，所以日志落盘全靠 cron 那行重定向（见下）。将来接通知渠道，`grep PATROL_ALERT` 即可。

其中**第 2 项（备份新鲜度）与恢复端同源**：只认每日档正式命名
`commission.db.bak-<YYYY-MM-DDTHH-MM-SS-mmmZ>`（脚本内 glob `commission.db.bak-????-??-??T??-??-??-???Z`，
与 `server/scripts/restore-db.ts:30` 的 `OFFICIAL_BACKUP_RE` 字面等价），**最新一份超过 36 小时即告警**；
`bak-deploy-*` / `bak-weekly-*` / `bak.vN` 等异名档不算「每日档」。
（细微差别备查：patrol.sh 用 `ls -t` 按 mtime 取最新，restore 端按文件名字典序取最新——对 ISO 命名两者一致。）

挂法（`crontab -e` 加一行，**04:30 排在 §2 那条 03:30 备份之后一小时**，避免与备份抢跑）：

```cron
30 4 * * * cd /opt/inkglean && sh server/scripts/patrol.sh >> data/backups/patrol.log 2>&1
```

- 脚本第 9 行有 `cd "$(dirname "$0")/../.."`，会自己定位仓库根，所以 `cd` 段可省；保留只是让日志路径更直观。
- 脚本头部注释里写的是 `30 3`（与每日备份同刻，存在竞态），**请照本节 `30 4` 挂**。
- 首次挂上后先手工跑一次看输出：`sh /opt/inkglean/server/scripts/patrol.sh`。cron 用户若无 docker 权限，第 ①④ 项会假红（把该用户加进 `docker` 组即可）。

#### B. Windows 本机（开发机，patrol.sh 跑不了）：两条只读自查

`patrol.sh` 依赖 `sh` + `date -r` + `df` + `docker inspect`，**Windows 本机不能直接执行**。日常在仓库根用下面两条**只读**命令（PowerShell，不落盘、不改任何文件）：

```powershell
# ① 最新每日档年龄（等价 patrol.sh 第 2 项；age > 36h 即断链）
$bak = Get-ChildItem .\data\backups -File | Where-Object { $_.Name -match '^commission\.db\.bak-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$' } | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if ($bak) { '{0}  age={1}h  (written {2:yyyy-MM-dd HH:mm:ss})' -f $bak.Name, [math]::Round(((Get-Date) - $bak.LastWriteTime).TotalHours), $bak.LastWriteTime } else { 'PATROL_ALERT backup: 没有任何每日档 DB 备份' }

# ② 备份日志标记（看有没有成功标记，以及日期是否连续）
Select-String -Path .\data\backups\daily-backup.log -Pattern 'daily-backup start|VERIFY_OK_RECORDED|DB_BACKUP_FAILED|BACKUP_ARTIFACT_NOT_FOUND|VERIFY_FAILED|UPLOADS_BACKUP_FAILED' | Select-Object -Last 12 | ForEach-Object { $_.Line }
```

判读：命令 ① 的 `age > 36` → 断链；命令 ② 里**相邻两天的日期跳号**（例：`2026-08-27` 直接接 `2026-09-02`）＝中间那几天计划任务根本没跑（见下面纪律 ①）。

#### C. 三条判读纪律（9/5 二审实测换来，别改口径）

1. **某几天连 `=== daily-backup start ===` 启动标记都没有 ＝ 计划任务根本没跑**，这比失败标记更隐蔽：日志里既没有成功也没有失败，是一片空白，**只 grep 失败标记会完全漏掉**（本次 8/28~9/1 就是这样断了 5 天）。因此**必须按文件年龄兜底判**（命令 ① / patrol.sh 第 2 项），不能只靠扫日志关键字。
2. **`DB_BACKUP_FAILED` 配 `failed to connect to the docker API at npipe:////./pipe/dockerDesktopLinuxEngine ... The system cannot find the file specified.`** ＝ Docker Desktop 没在跑（备份链第一步就是 `docker compose exec`）。处置：**先把 Docker Desktop 起来**，再手工跑一次 `.\daily-backup.bat`，并确认日志里出现 `VERIFY_OK_RECORDED`（不是只看 `BACKUP_OK`，也不是只看脚本退出码）。
3. **`scripts/verify-backup.mjs` 只验「已有备份」的完整性，既不验新鲜度、也完全不碰 uploads 归档**——它对选中的 DB 档跑 `integrity_check` + `foreign_key_check`，通过就打 `VERIFY_OK`。所以**它 `VERIFY_OK` 不代表备份链活着**：一份 9 天前的旧档照样绿。`--latest` 按文件名挑最新的每日档正式备份，若目录里只剩陈旧好档，它会报绿并把人误导成「有最新备份」，实际回滚点停在旧日期。判「链是否活着」只能靠 A/B 两项检查，别拿 `VERIFY_OK` 当心跳。

#### D. 本机实况留档（2026-09-05 记）

本机（Windows 开发机）备份链**最后一次成功是 2026-08-27 03:30:04**（`VERIFY_OK_RECORDED`，产物 `commission.db.bak-2026-08-26T19-30-03-974Z` + `uploads-2026-08-26T19-30-05-033Z.tar.gz`）；
**8/28~9/1 共 5 天日志里连启动标记都没有**（纪律 ① 那种「根本没跑」）；
**9/2~9/4 每天 `DB_BACKUP_FAILED`**，原因即纪律 ②（Docker Desktop 未运行）。
9/5 实测最新每日档年龄 225h（远超 36h 阈值）。**这属运维实况、不是文档缺陷**；处置方法与自查口径见本节 A/B/C。

## 3. 恢复方式（备份文件 → 回滚）

### 3.1 DB 恢复（restore-db.ts，审计批E）

`server/scripts/restore-db.ts` 补齐了「手工 cp + 无校验」的缺口：目标库若存在先移为
`.bak-pre-restore-<时间戳>`（留证）→ 复制备份 → `PRAGMA integrity_check` + `foreign_key_check`
双重校验 → 失败自动回滚（恢复原库）并退出码 1。

```bash
# ⚠️ 不要用 `docker compose run --rm web npm --prefix /app/server run restore`：
#    entrypoint.sh 无 "$@"/shift，run 传入的参数被整段丢弃，只会另起一个完整 web 服务，restore 从未执行。
#    2026-12-05 起镜像内已删 npm/npx（安全批），这条还会直接 command not found——一律走下面两条路径。
#    容器有输出、命令返回 0，都不代表恢复发生（计划性回滚必然纹丝不动；只有库已损坏时 entrypoint 自愈才会真调 restore，删库演练可能假通过）。

# 1) 路径①（推荐，宿主机 node 直跑，与已验证可用的 scripts/rollback.ps1 同一条路）
docker compose stop web                 # 先停服务，避免写库
node server/scripts/restore-db.ts       # 在仓库根执行；可显式指定：node server/scripts/restore-db.ts <备份文件绝对路径>

# 2) 路径②（必须在容器内时，覆盖 ENTRYPOINT 才能真正执行 restore）
docker compose run --rm --entrypoint sh web -c "cd /app/server && node dist/scripts/restore-db.js"

# 3) 起服务并验证（容器内自检用 node fetch，镜像 node:22-slim 无 curl/wget）
docker compose up -d
docker compose exec -T web node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>r.text()).then(console.log).catch(()=>process.exit(1))"   # 期望 {"status":"ok",...}
```

- **判据（铁律）**：只认 `RESTORE_OK <路径>` 这一行；没打印 `RESTORE_OK` ＝ 没有恢复，容器有输出、命令返回 0 都不算。失败输出 `RESTORE_FAILED <原因>` 且原库已回滚（未丢失）。
- 文件属主：若容器以 node 用户跑，恢复后确认 `./data/commission.db` 属主可写（chown -R 1000:1000 视宿主机映射而定）。
- Ⓜ **待实测（本批仅标注，不臆断结论）**：路径②的 `--entrypoint sh` 在 compose V2 且 `container_name` 已存在时的实际行为、以及容器以 uid 1000 写 bind-mount 后 `data/` 的属主表现（现有 `chown -R 1000:1000` 是否仍必要），须在可丢弃副本环境验证，**禁在生产库上试**。
- 回滚窗口：恢复到的备份点 = 丢失该点之后的全部数据；无更优方案时以最近一份为佳。

### 3.2 uploads 恢复（tar 解压）

```bash
# 1) 找最近归档并解压到 uploads 目录（保留原始相对路径结构，含 .recycle-bin）
tar -xzf ./data/backups/uploads-<选中的时间戳>.tar.gz -C ./uploads

# 2) 起服务并抽查作品图/参考图/交付文件 URL
docker compose up -d
```

> 恢复顺序建议：先恢复 DB（§3.1）再恢复 uploads，或同时恢复同一备份时点的两份——
> 若只恢复旧 DB 而不恢复 uploads，新上传文件会留在磁盘上成为「无引用」文件（见 §4 GC 窗口）。

## 4. GC 风险窗口（审计批E R-6，务必阅读）

孤儿文件 GC（app.ts `gcUploads` / `server/scripts/gc-uploads.ts`）把「DB 无引用」文件移入回收站，
回收窗口已从 **24h 提升到 72h**。原因（复合炸弹）：

- 手工恢复旧 DB 备份后，**备份时点之后新上传且已关联订单的文件**在新 DB 里「无引用」；
- 若按 24h 窗口回收，它们会在一次 GC 后进入回收站（30 天后被物理清除），数据丢失；
- 72h 给运维留出恢复后的关联核对窗口，超过 72h 仍未引用的才是真孤儿。

> 恢复后请尽快核对该备份点之后的新上传文件（可用回收站接口找回），并重新关联或迁移；
> 回收站内的文件也在 uploads 归档内（恢复窗口内一并备份）。

## 5. DB 损坏自愈（entrypoint.sh，审计批E）

`entrypoint.sh` 在起服前调用 `node dist/scripts/check-db.js`（better-sqlite3 readonly 打开 +
`integrity_check` + `foreign_key_check`）：

- 探测通过 → 正常启动；
- 探测失败（文件存在但打不开/校验不过）→ 打印 `SELF-HEAL:` 告警并自动执行
  `restore-db.ts` 恢复最近备份 → 恢复成功继续启动，**恢复失败才退出**；
- 文件不存在（全新部署）→ 跳过探测，由 initDatabase 首启建库（避免无备份可恢复时误退出）。

> 效果：DB 损坏不再导致 `restart: unless-stopped` 崩溃循环，Caddy 的
> `depends_on: service_healthy` 能等到自愈后的健康实例。

## 6. 验证备份可用性（建议每季度一次）

```bash
# 拿一份 DB 备份开个临时库查表
sqlite3 /tmp/verify.db ".tables" && sqlite3 /tmp/verify.db "SELECT COUNT(*) FROM orders"

# 拿一份 uploads 归档列出内容（应包含 images/references/deliverables/notes）
tar -tzf ./data/backups/uploads-*.tar.gz | head -20
```

（临时验证库放在 /tmp，用完即删，别污染数据目录。）

## 7. 手工部署 / 重建清单（备份 → 构建 → 启动 → 验证）

> 日常版本更新请用 §0 的 `bash scripts/update.sh`（自动完成下述全部步骤）；本节为不用脚本时的手工底线方案与故障排查参考。
> ⚠️ **外部反代机器（宿主机已有 Caddy 看 80/443，如 cute-goose-1）例外**：本节是「容器 Caddy 全家桶」口径，直接照跑会让容器 Caddy 抢 80/443 报 `address already in use`，且 web 无 3000 宿主映射致系统 Caddy 反代落空全站 502。这类机器必须先写 `docker-compose.override.yml`（§13），下文命令照用即可，caddy 相关行为（如 restart caddy 无效）属正常。

版本更新或容器重建前，先备份（见 §1），再按序执行：

```bash
# 0) 重建前备份（防重建失败丢数据）
docker compose exec -T -w /app/server web node dist/scripts/backup-db.js

# 1) 拉新代码 + 重建镜像并启动（多阶段构建，自动编译前端）
git pull
docker compose up -d --build

# 2) Caddy 会自动跟随 web 容器（depends_on: service_healthy），
#    若 Caddy 未自动恢复，显式重启
docker compose restart caddy

# 3) 三层验证
docker compose exec -T web node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>r.text()).then(console.log).catch(()=>process.exit(1))"          # ① health：应返回 {"status":"ok",...}
docker compose exec -T web node -e "fetch('http://127.0.0.1:3000/api/anon-token',{method:'POST'}).then(r=>r.text()).then(console.log).catch(()=>process.exit(1))"   # ② 匿名凭证：应返回 64 位 hex token（埋点防刷链路可用）
docker compose exec web ls /app/web/dist/assets/ | tail            # ③ 前端产物：应看到本次版本新增的 chunk
```

> 🔒 **容器内自检纪律（防再犯，F-13）**：容器镜像是 `node:22-slim`，**不带 curl/wget**——`docker compose exec web curl ...` 必报 `curl: not found`，易被误判「服务挂了」进而误重启生产。容器内自检一律用 `docker compose exec -T web node -e "fetch('http://127.0.0.1:3000/...').then(r=>r.text()).then(console.log).catch(()=>process.exit(1))"`（与仓库四处自有写法同源：compose healthcheck / update.sh / move-to-opt.sh / patrol.sh）。文档不得再写 `exec ... curl`。（宿主机 / 服务器本机的 curl 不受此限，如 §13.2 AOP 自检。）
>
> 注意：`docker compose up -d` 不会应用 compose 新增的 logging/mem_limit 等创建期选项，需 `--build`（或 `--force-recreate`）重建容器才生效。

## 8. AUTH_DEV_MODE（生产必须 false）

- `AUTH_DEV_MODE=true` 时，TOTP 绑定接口（bind-init）响应会附带密钥明文 `_dev_secret`（仅开发/测试辅助用）。
- **生产环境必须设为 `false` 或删除该行**，否则 TOTP 密钥泄露，任何人可伪造动态口令登录。
- 检查：`docker compose exec web printenv AUTH_DEV_MODE` 应输出 `false`（或为空）。

## 9. 数据库迁移与回滚

> 本节补充迁移（schema 变更）的运维口径（P2-4，外部研判项）。迁移代码已拆分：`server/src/db/schema.ts`（建表/索引）+ `server/src/db/migrate.ts`（执行器）+ `server/src/db/migrations/`（版本化 TS）；`server/src/db/init.ts` 为门面导出。

### 当前机制（单机小项目取舍）

- 迁移均为 **up-only**：`MIGRATIONS` 当前 **74 条**（version 1~74；条数与最新版本一律以 `server/src/db/migrations/index.ts` 末尾为准），全部只写 `up()`，**没有 `down()`**（grep 零命中）。
- 每次迁移执行前自动备份：`server/src/db/migrate.ts` 的 `backupDbBeforeMigration` 产出一致性快照 `commission.db.bak.v<N>`（事务外 VACUUM INTO / 事务内 checkpoint 后复制；仅文件数据库，`:memory:` 跳过；**备份失败即中止迁移**，815 审计加固）。
- 采用该取舍的原因：单机小项目、单部署点，schema 变更频率低，写 `down()` 的维护成本高于收益；错误回滚用备份恢复兜底（见 §3）。

### 回滚方式

schema 变更出错时**不提供自动 down 迁移**，统一走「备份恢复」：

```bash
# 1) 停服务
docker compose down
# 2) 用迁移前自动备份或手动备份恢复（第 3 节）
cp ./data/commission.db.bak.v<N> ./data/commission.db
# 3) 起服务
docker compose up -d
```

- 迁移前自动备份文件名含目标版本号（如 `commission.db.bak.v64`），按需选择。
- 恢复后确认数据完整：`sqlite3 ./data/commission.db "SELECT MAX(version) FROM schema_migrations"` 应与目标版本一致（已应用版本记录在 `schema_migrations` 表，由 `migrate.ts` 维护）。

### 建议（技术债登记）

- 未来新迁移若涉及**破坏性变更**（删除/改约束/改数据语义），建议补充 `down()`；非破坏性变更（加列/建索引）可继续 up-only。
- 若补充 `down()`，命名与 `up()` 同构（`down(database)`），并在迁移对象内注释回滚动作与数据影响。
- 上线前执行 `npm run db:init` 验证迁移链可用，确认 `schema_migrations` 最高 version 前进到目标值。

---
## 10. GitHub Actions CI/CD（批7 事故教训，2026-08-09）

- 两个工作流：`.github/workflows/ci.yml`（server/web 门禁）与 `e2e.yml`（Playwright）。push 到 master 即触发。
- **仓库 Actions 权限必须保持 `selected`（仅 GitHub 官方行动）**，勿改成 `local_only`。
  - 2026-08-08 18:28 起因权限被设为 `local_only`，checkout/setup-node 等全部外部 actions 被拦，CI/E2E 连续 `startup_failure`（0 jobs），但本地测试全绿——**排查 CI 红先看仓库设置，再看代码**。
  - 查询：`gh api repos/AxelBeary/Inkglean/actions/permissions`
  - 修复：`gh api -X PUT .../actions/permissions --input '{"enabled":true,"allowed_actions":"selected"}'` + `PUT .../selected-actions --input '{"github_owned_allowed":true,"verified_allowed":false,"patterns_allowed":[]}'`
- `startup_failure` 的 run 不可 rerun，须新提交触发。

---
## 11. 上线前恢复演练（强制 checklist，REQ-043 I5）

> 执行时机：**每次部署上线前**；执行人：**一号 / 运维**。
> 本项为强制项，未完成不得上线。演练走 `server/scripts/backup-db.ts`（DB）+ `backup-uploads.ts`（uploads）
> + `restore-db.ts` 的真实链路（§1/§3），不依赖「假设可用」的备份；**本批只落 checklist，不实际执行删库恢复**。

- [ ] ① 备份（在**仓库根**执行，勿 cd 进 server——见 §1 口径）：`node server/scripts/backup-db.ts` + `node server/scripts/backup-uploads.ts` → 确认 DB 输出 `BACKUP_OK <文件路径>`、uploads 输出 `BACKUP_OK <文件路径> (<大小> bytes, <N> files)`
- [ ] ② 留档基准：记录备份文件路径与当前已应用迁移版本（`sqlite3 data/commission.db "SELECT MAX(version) FROM schema_migrations"`）
- [ ] ③ 删库：停服后把 `data/commission.db*`（含 `-wal`/`-shm`）移到临时目录（演练建议用临时目录而非物理删除，双保险）
- [ ] ④ 恢复（同 §3.1 路径①，在**仓库根**执行）：`node server/scripts/restore-db.ts`（或显式 `node server/scripts/restore-db.ts <备份绝对路径>`）→ 确认输出 `RESTORE_OK <备份路径>`
- [ ] ⑤ 验证数据完整：
  - `sqlite3 data/commission.db "PRAGMA integrity_check"` 返回 `ok`
  - `PRAGMA foreign_key_check` 无悬空行
  - `schema_migrations` 最高 version 与 ② 一致（迁移链未回退）
  - 抽查关键业务表行数（artists / orders / artworks / guestbook_messages 等）与备份前一致
  - uploads 归档抽查：作品图 / 参考图 / 交付文件 URL 可访问（§3.2）
- [ ] ⑥ 恢复后核对 GC 风险窗口（§4）：备份点之后新上传的文件重新关联/迁移后再开服，防止 72h 后进回收站
- [ ] ⑦ 结论留档：演练日期、备份路径、验证结果写入交付记录；任一环节失败即阻塞上线并先修复备份链路

---
## 12. Cloudflare 代理下的真实 IP 透传与源站认证（2026-08-19 拍板落地）

> 背景：域名套 CF 橙色云时，若不做本节配置，后端限流拿到的是 **CF 边缘节点 IP**（同地区大量用户共享）而非用户真实 IP——限流配额被全站共享，正常用户可能被误伤 429。本方案 2026-08-19 用户拍板（方案 A）。

### 12.1 真实 IP 透传（必做）

入口反代的 reverse_proxy 块加一行 `header_up`（下面两形态都要有此行）。⚠️ **上游地址两种形态不同，切勿互抄——抄错即全站 502**：

**形态 A：宿主机 Caddy（外部反代机器，web 绑 127.0.0.1:3000 回环、容器 Caddy 已 `profiles: disabled`，见 §13.1）** → 上游写回环地址：

```
@cf header CF-Connecting-IP *
reverse_proxy @cf 127.0.0.1:3000 {
    header_up X-Forwarded-For {http.request.header.CF-Connecting-IP}
}
reverse_proxy 127.0.0.1:3000
```

判据：`docker-compose.override.yml` 里 web 开了 `127.0.0.1:3000:3000` 回环映射、caddy 服务被 `profiles: disabled`——即宿主机 Caddy 形态，上游是 `127.0.0.1:3000`。

**形态 B：仓库内容器版 Caddy（docker-compose 全家桶，Caddy 与 web 同在 compose 网络）** → 上游写 compose 服务名：

```
@cf header CF-Connecting-IP *
reverse_proxy @cf web:3000 {
    header_up X-Forwarded-For {http.request.header.CF-Connecting-IP}
}
reverse_proxy web:3000
```

判据：仓库根 `Caddyfile` 的容器形态分支上游写 `web:3000`（容器网络内用服务名 `web` 解析，不是回环）；用容器 Caddy 的机器照此，**不要**写成 `127.0.0.1:3000`（容器内的 127.0.0.1 不是 web 服务）。

原理：CF-Connecting-IP 是 Cloudflare 写入的用户真实 IP；后端 trustProxy 默认只信内网代理（172.16/10.0/192.168 三段），会自动采纳这个唯一值作为 request.ip。**必须用 matcher 分支**：只有 CF 头存在时才覆盖 XFF；不经 CF 直连走无 matcher 的兜底分支，保留 Caddy 自动写入的真实客户端 XFF。若无条件 `header_up` 覆盖，空占位符会删掉该头，后端只能回退 socket peer（Caddy 容器 IP），所有用户合并成一个限流桶、登录 IP 全记成容器 IP。**改完需重载反代**（形态 A 宿主机 `caddy validate && systemctl reload caddy`；形态 B 容器 `docker compose restart caddy`）。

### 12.2 Authenticated Origin Pulls（推荐加固，防绕 CF 伪造）

风险场景：源站真实 IP 泄露后，攻击者绕过 CF 直连源站并自己带一个假 CF-Connecting-IP 头，即可伪造任意 IP 绕过限流。两步堵死：

1. **Cloudflare 控制台**：域名 → SSL/TLS → Origin Server → 打开 **Authenticated Origin Pulls** 开关。开启后 CF 回源会出示官方客户端证书。
2. **源站 Caddy 验证该证书**：下载 CF 官方 CA（https://developers.cloudflare.com/ssl/static/authenticated_origin_pull_ca.pem，存如 /etc/caddy/certs/authenticated-origin-pull-ca.pem），站点块的 tls 指令扩展为：

```
tls /etc/caddy/certs/你的域名.crt /etc/caddy/certs/你的域名.key {
    client_auth {
        mode require_and_verify
        trusted_ca_cert_file /etc/caddy/certs/authenticated-origin-pull-ca.pem
    }
}
```

改完 `caddy validate && systemctl reload caddy`。此后非 CF 的直连（无客户端证书）在 TLS 层即被拒，伪造头无从谈起。

> **生效顺序（2026-08-21 实战校正，与早期口径相反）**：先在 CF 控制台打开 AOOP 开关、再在源站 reload client_auth 配置。CF 带证书回源时若 Caddy 尚未要求验证，证书只是被忽略、无害；反过来（Caddy 已硬性要求证书而 CF 开关未开）则 CF 回源被拒、站点不可用。
> 不想配客户端证书验证的替代：防火墙 80/443 只放行 CF IP 段（前提该端口无其他直连服务）。
> **实战坑（2026-08-21 cute-goose-1 实测）**：
> ① 现装 Caddy（2.10.x）上 client_auth 的 CA 写法只有 `trusted_ca_cert_file` 能过验证（带 deprecation WARN 但无害）；`trust_pool` / `ca_pool` 新写法均报解析错误，不要为消警告去试。
> ② Caddy 铁律：`caddy validate` 通过后只用 `systemctl reload caddy`——reload 失败保留旧配置、网站不掉线；在未验证通过时 `restart` 会令服务直接停摆、该 Caddy 承载的所有站点全 502。
> ③ 源站证书（Origin CA 的 .crt/.key）在 Strict 模式下是**必需品**不是可选项，误删会致 reload 失败/526；私钥权限 `chmod 640` + caddy 组可读，root 独享 600 会让 Caddy 进程读不到。
> ④ 该端口若另有 **DNS-only 直连站点**（测试站等），则上一条「只放行 CF 网段」的替代方案不成立——会误伤直连站；此时 AOP 是该机唯一可行的防绕开手段，「全局」开关属基线配置，建议截图留档。

### 12.3 验证方法

- 部署后从外网访问任一限流接口（如反复刷新公开主页），观察是否按真实 IP 计数：不同设备/网络交替访问不应互相挤占配额；同一设备狂刷应在阈值处收到 429。
- 后端日志里的请求 IP 应为真实公网 IP（而非 172.68.x.x/162.158.x.x 等 CF 边缘段）。

---

## 13. 外部反代机器防复发配置与 502 事故复盘（2026-08-23）

> 背景：cute-goose-1 公网机 8-23 全站 502。根因是 8-22 git 历史清洗后按接手指南执行 `git reset --hard origin/master`，把服务器上**手工改过的 docker-compose.yml**（外部反代定制版：删容器 Caddy 段 + web 绑 127.0.0.1:3000 回环）覆盖回仓库原版。原版自带容器版 Caddy（绑 80:80/443:443），重建时与系统 Caddy 撞车报 `address already in use`；web 按原版重建后无 3000 宿主映射，系统 Caddy 反向代理 127.0.0.1:3000 落空 → 全站 502。教训：外部反代机器上「改 tracked 文件做本地定制」的做法，下次 reset/克隆必然复发。

### 13.1 防复发配置（外部反代机器的唯一正确姿势）

部署定制一律放 **untracked 的 `docker-compose.override.yml`**（git 不跟踪，`git pull` / `reset --hard` / 换机克隆都不受影响；`docker compose` 自动合并）：

```yaml
# /opt/inkglean/docker-compose.override.yml
services:
  web:
    ports:
      - "127.0.0.1:3000:3000"   # 只绑回环，仅供宿主机 Caddy 反向代理
  caddy:
    profiles:
      - "disabled"              # 永不起用容器版 Caddy
```

配套动作：若容器版 Caddy 已被误起，`docker rm -f commission-caddy` 清掉僵尸（profile 禁用后 up 不会再创建它）；宿主机 Caddy 侧保持 §12 全部配置（真实 IP 透传 + Origin CA 证书 + AOP）不动。此后 update.sh / 手工重建都与容器 Caddy 无关，不可能再抢端口。

### 13.2 断诊记录（同型问题的判别顺序）

- **全站 502 + 重建报 `address already in use`（0.0.0.0:80）**：容器 Caddy 与系统 Caddy 撞车；`docker ps -a` 会冒出 `commission-caddy`。
- **全站 502 + 无重建报错**：看 `docker ps` 的 web 条目 PORTS——只有裸 `3000/tcp`（无 `127.0.0.1:3000->3000`）即 3000 回环映射丢失，系统 Caddy 敲空门。
- **全站 520（Cloudflare 只写 `unknown error`、不提示证书）+ 站内应用健康**：`curl -s http://127.0.0.1:3000/api/health` 正常、`docker compose ps` 也 healthy 却全站 520，先怀疑 **AOP 链路断了**，别去查网络 / 源站证书 / 应用。判别顺序（2026-11-21 实战）：
  1. 看外网响应头 `Server-Timing: cfEdge;dur=…,cfOrigin;dur=0`——源站耗时 0ms 就断，问题在 CF→源站这一跳；
  2. 源站本机带目标 SNI 直连 443 抽证书：`echo | openssl s_client -connect 127.0.0.1:443 -servername <域名> 2>/dev/null | openssl x509 -noout -subject -issuer -enddate`。TLS 建立后报 `certificate_required`，说明 Caddy 的 `client_auth` 正在生效，缺的是 CF 那侧没交客户端证书；
  3. 查 Cloudflare 面板 SSL/TLS → Origin Server → **Authenticated Origin Pulls 的「全局」开关**——被关掉正是这个症状；同页「区域级」「按主机名」两栏是自定义证书用的，别只看那两栏就下结论；
  4. 应急：把站点块 `tls` 里 `client_auth { … }` 整段注释 → `caddy validate` + `systemctl reload caddy` 先恢复访问（注意这会同时解除 strict SNI-Host 强制，源站 443 变成可直连，恢复窗口越短越好）→ 打开 CF 开关 → 把 `client_auth` 恢复 → 按下方自检口径复验。
- **520 与 526 别混**：**526 `Invalid SSL certificate` 是源站证书不被 CF 接受**（域名不覆盖 / 过期 / Strict 模式下证书不合格），与 AOP 开关无关；520 是 CF 拿不到有效 HTTP 响应。两者都会让人误以为「证书坏了」，先按上一条判别，再考虑动证书。

自检口径（AOP 开启的机器）：
- **直连源站带目标 SNI 必须被拒**（`certificate_required`）；若直连能拿到 200，说明 AOP 没生效——任何拿到源站 IP 的人都能绕 CF 直连并伪造 `CF-Connecting-IP`。这是「站点能打开」之外的独立验收项。
- 本机 `curl https://127.0.0.1` 返回 **000 是正常**——AOP client_auth 在 TLS 层拒掉一切无 Cloudflare 客户端证书的直连，本机裸敲必被拒，**不能据此判故障**；
- 服务器内正确自检：`ss -ltn | grep :3000` 应见 127.0.0.1:3000 LISTEN；`curl -s http://127.0.0.1:3000/api/health` 应返回 `{"status":"ok",...}`；
- 全链路验收走浏览器（经 Cloudflare），不要用服务器本机 curl 443 替代。

---

## 14. 服务端日志归属与轮转（两种拓扑，2026-09-29 补）

> 背景（harness 发现项 server-log-ownership）：报障模板（`.github/ISSUE_TEMPLATE/bug_report.yml`「日志 / 截图」字段）把「贴 `data/server.log` 的内容」列为用户首选定位手段，但此前运维口径只写 Docker 一种拓扑，且本地路径的 `data/server.log` 无人轮转。本节补齐对账。

| 拓扑 | 日志位置 | 轮转口径 | 排障入口 |
| --- | --- | --- | --- |
| **本地非 Docker**（`node install.mjs` / 双击「启动网站.bat」，`install.mjs` 把服务 stdio 追加写入） | `data/server.log`（Windows 与 Linux 原生模式同路径；历史分片为轮转产物 `.1`/`.2`/`.3`） | `scripts/rotate-log.ps1` 接管清单（MANAGED）：超过 5MB 轮转为 `.1`~`.3`，best-effort；`daily-backup.bat` 步骤 0 无参调用顺带轮转，也可手工 `pwsh scripts/rotate-log.ps1` | 直接打开/粘贴 `data/server.log` 内容（报障首选，与模板口径一致）；启动超时/进程退出时 install.mjs 也会打印该路径 |
| **Docker 部署**（compose 全家桶 / update.sh） | 容器 stdout/stderr，宿主落盘在 Docker 引擎的 json-file（仓库无 `data/server.log`） | `docker-compose.yml` 内置 `logging` json-file `max-size 10m × max-file 3`，无需 rotate-log 接管 | `docker compose logs -f web`（应用）/ `docker compose logs -f caddy`（反代）；容器内自检禁 curl（§7 F-13） |

- 手工验证轮转：`pwsh scripts/rotate-log.ps1`（无参 = 只扫接管清单；带 `-Path` = 照旧轮转指定日志，现有三处接线不受影响）。
- 🔒 **防泄露口径（公开页约束，不可放开）**：画师端订单详情等公开页的失败响应体**不得回显任何内部标识、请求 ID 或日志线索**——排障只能在日志侧对账（本节两类入口），响应侧带标识属有意不做的取舍，修复日志问题时不要把「响应里加关联 ID」当方案。

---

## 15. 镜像漏洞扫描与门禁（2026-12-05）

> 背景：Docker Desktop 里 `commission-web:latest` 显示 126 条告警。逐条核对后：79 条是基础镜像的 Debian 包、46 条是**镜像自带、运行期从不执行**的 npm CLI 依赖、只有 1 条是应用依赖（dompurify，且仓库已升到修复版）。
> 也就是说：**UI 上的总数会长期骗人**——它把包管理器自己的 CVE 全算进你的镜像里。

```bash
bash scripts/scan-image.sh                 # 默认扫 ${INKGLEAN_IMAGE:-commission-web:latest}
bash scripts/scan-image.sh ghcr.io/axelbeary/inkglean:latest   # 扫指定镜像
bash scripts/scan-image.sh --no-gate       # 只出报告，不因 critical 失败
```

- 退出码：**0 通过** / **2 有"可修复的 critical"**（门禁不过）/ **1 环境问题**（镜像不在本机、无 docker scout）。
- 判读纪律：`--only-fixed` 只看今天能修的；`--only-base` 分清"该换 base"还是"该升应用依赖"；**总数不是指标**。
- 存档：`AGENTS/temp/scout/*.sarif`（机器可读，可前后 diff）。
- 实测基线（2026-12-05，原始输出见 `AGENTS/scan-20261205/`）：
  旧镜像 **126**（6C/46H）→ 只换 base 重编 **103**（1C/36H）→ 再删镜像内 npm CLI **58（0C/6H）**。
- 残余 6 条 high 全是 Debian bookworm 的 glibc/util-linux/zlib/pam，其中 4 条上游 `not fixed`：重建消不掉，靠纵深防御与非 root 运行兜底（§13/§7 同口径）。
- 两处门禁各管一段：
  - **本机/运维机**（日常判读）：`scripts/scan-image.sh`，docker scout，与 Desktop UI 同源，出可动作清单 + sarif 存档；
  - **CI 发版**（防回归）：`.github/workflows/docker-publish.yml` 的 `Scan image (fail on fixable CRITICAL)`——用 trivy 0.77.0，走 `docker save → tar → trivy image --input`（**不需要 Docker Hub 凭据，也不依赖 docker.sock**），只拦「CRITICAL 且有修复版本」。
  - 两者口径一致：只拦可修复的 critical；未修复项不拦（拦了修不了，只会逼人绕过）。2026-12-05 实测：新镜像 trivy exit 0、旧镜像 exit 1。
