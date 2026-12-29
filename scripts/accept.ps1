#!/usr/bin/env pwsh
# accept.ps1 — 一号独立验收流水线（v2，2026-08-19：新增 test-tamper 测试同改标红闸门）
# v3（2026-09-20，N2 门禁工具批）：test-tamper 基线策略修复——master 自检时 --base master
# 与 HEAD 同一提交，diff 恒空、闸门结构性空转（ledger_R4 §4.4 定性）；改为按场景取基线。
# v4（2026-09-29，better-harness 修复批）：master 自检且 HEAD 领先远端时，diff 类防阀
# （test-tamper / status-line）基线从 HEAD~1 扩展为 origin/master（即覆盖 origin/master..HEAD
# 全部未推送批次）；仍不 merge、不合入。
#
# 目的：把「合入前复跑全门禁」固化为零遗漏的机械流程，产出结构化验收报告。
# 纪律出处：STATUS v82 教训（合入门禁漏跑致结构污染流入 master）；
#          「self-report 不可信」——报告里的数字全部是本脚本实测，不引用任何自报。
#
# 用法：
#   pwsh scripts/accept.ps1                        # 验收当前仓库（master 自检）
#   pwsh scripts/accept.ps1 -Worktree <worktree路径>   # 验收某个 worktree
#   pwsh scripts/accept.ps1 -SkipE2E               # 跳过 E2E（不推荐，仅排障用）
#   pwsh scripts/accept.ps1 -MaxParallel 1          # 退回串行（默认并发数按逻辑核数取 2–4）
#
# 产出：AGENTS/workspace/temp/accept-<分支>-<时间戳>.md（门禁报告）
#       AGENTS/workspace/temp/accept-logs/<时间戳>/<门禁>.log（每道门禁完整输出）
# 退出码：0 = 全绿；1 = 任一门禁失败；2 = 环境/前置检查失败
#
# 注意：本脚本不 merge、不合入——merge master 与合入决定永远由一号人工执行。
#       脚本只报告 worktree 落后 master 的提交数作为提醒。

param(
  [string]$Worktree = '',
  [switch]$SkipE2E,
  # test-tamper 闸门裁决理由：业务代码与测试同改时必须显式给出，否则该道门禁失败
  [string]$TestTamperAck = '',
  # v5（2026-12-10）：非 E2E 门禁并发上限；默认按逻辑核数取 2–4，-MaxParallel 1 可退回串行
  [ValidateRange(1, 32)][int]$MaxParallel = [Math]::Max(2, [Math]::Min(4, [Environment]::ProcessorCount))
)

$ErrorActionPreference = 'Stop'

# ---------- 定位仓库 ----------
$repo = if ($Worktree) {
  (Resolve-Path -LiteralPath $Worktree -ErrorAction SilentlyContinue).Path
} else {
  git rev-parse --show-toplevel 2>$null
}
if (-not $repo -or -not (Test-Path -LiteralPath (Join-Path $repo '.git')) -or
    -not (Test-Path -LiteralPath (Join-Path $repo 'server') -PathType Container) -or
    -not (Test-Path -LiteralPath (Join-Path $repo 'web') -PathType Container)) {
  [Console]::Error.WriteLine('验收目标须为包含 server/ 和 web/ 的 Git 工作树根目录。')
  exit 2
}

$shaFull = git -C $repo rev-parse --verify --quiet HEAD
if (-not $shaFull) {
  [Console]::Error.WriteLine('验收目标没有可核验的 HEAD 提交。')
  exit 2
}
$branch = (git -C $repo rev-parse --abbrev-ref HEAD).Trim()
$head = (git -C $repo rev-parse --short HEAD).Trim()
# ---------- 前置检查 ----------
$preCheckNotes = @()
$dirty = git -C $repo status --porcelain
if ($LASTEXITCODE -ne 0) {
  [Console]::Error.WriteLine('无法读取验收工作树状态。')
  exit 2
}
$trackedDirty = $dirty | Where-Object { $_ -notmatch '^\?\?' }
$untracked = $dirty | Where-Object { $_ -match '^\?\?' }
if ($trackedDirty) {
  [Console]::Error.WriteLine("前置检查失败：存在未提交的已跟踪改动（038 事故防再发）：`n" + ($trackedDirty -join "`n"))
  exit 2
}
if ($untracked) {
  $preCheckNotes += "⚠️ 有 $($untracked.Count) 个未跟踪文件（不阻塞，合入时注意勿误提交）"
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$logDir = Join-Path $repo "AGENTS/workspace/temp/accept-logs/$stamp"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$branchSafe = $branch -replace '[\\/:*?"<>|]', '-'
$reportPath = Join-Path $repo "AGENTS/workspace/temp/accept-$branchSafe-$stamp.md"

Write-Host "=== 验收流水线 ===" -ForegroundColor Cyan
Write-Host "目标：$repo （分支 $branch @ $head）"
Write-Host "报告：$reportPath`n"

$behind = (git -C $repo rev-list --count HEAD..master 2>$null)
if ($behind -and [int]$behind -gt 0) {
  $preCheckNotes += "⚠️ 当前分支落后 master $behind 个提交——合入前由一号手工 merge master 并复跑"
}

# diff 类防阀（test-tamper / status-line）基线策略（v4）：
#   - 分支 / -Worktree 验收：基线取 master（分支相对 master 的 diff），维持原口径；
#   - master 自检：HEAD 与 origin/master 之间若有未推送提交，基线扩展为 origin/master
#     （两个 checker 均 diff <base>...HEAD，等价 origin/master..HEAD 范围），覆盖全部未推送
#     批次（旧口径 HEAD~1 只判最近一笔，前面几笔漏判）；
#     无远端引用或已同步（领先 0）时回退 HEAD~1，对最近一笔提交做实质判读。
# 注意：--base 只传单个引用，不能传 A..HEAD 范围——范围串会被 checker 的
# rev-parse '${base}^{commit}' 解析成 HEAD 本身，触发 HEAD==base 的工作区 diff 误分支。
# 本段只算基线做复核，不 fetch、不 merge、不合入——既有边界不变。
$diffBase = 'HEAD~1'
if ($branch -eq 'master') {
  $originMaster = (git -C $repo rev-parse --verify --quiet 'origin/master^{commit}' 2>$null)
  if ($originMaster) {
    $ahead = [int](git -C $repo rev-list --count "$originMaster..HEAD" 2>$null)
    if ($ahead -gt 0) {
      $diffBase = 'origin/master'
      $preCheckNotes += "ℹ️ HEAD 领先 origin/master $ahead 个提交——diff 类防阀基线扩展为 origin/master，覆盖未推送范围 origin/master..HEAD 全部批次"
    } elseif (@(git -C $repo rev-list --parents -n 1 HEAD).Split(' ').Count -gt 2) {
      # 2026-12-10：master 已同步且 HEAD 是 merge commit 时，HEAD~1 是第一父（合入前 master），
      # diff 会等于整批 PR 内容——批内删除用例在上 PR 前已裁决过，这里必然误报。
      # 合并提交本身引入的改动 = HEAD 相对第二父（PR 尖端）的 diff，取 HEAD^2。
      $diffBase = 'HEAD^2'
      $preCheckNotes += "ℹ️ HEAD 是 merge commit（已与 origin/master 同步）——diff 类防阀基线取 HEAD^2（PR 尖端），只判合并本身引入的改动"
    }
  }
}

# 分仓看板声明的是主线提交，主题分支验收仍与本地 master 比对。旧版 HEAD 声明按当前工作树比对。
$statusCandidates = @(
  (Join-Path $repo 'docs/comms/STATUS.md'),
  (Join-Path (Split-Path $repo -Parent) 'ledger/docs/comms/STATUS.md')
)
$statusPath = $statusCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (-not $statusPath) {
  $msg = "ℹ️ 未找到 STATUS.md（公开仓已按分仓规则移除台账；同级 ledger/ 也不存在）——看板 HEAD 比对跳过"
  Write-Host $msg -ForegroundColor DarkGray
  $preCheckNotes += $msg
} else {
  $dashboardHead = $null
  $ref = 'HEAD'
  $actual = $shaFull
  foreach ($line in (Get-Content -LiteralPath $statusPath -TotalCount 40)) {
    if ($line -match '\*\*主线\*\*.*?AxelBeary/Inkglean@([0-9a-f]{7,40})(?![0-9a-f])') {
      $dashboardHead = $Matches[1]
      $ref = 'master'
      $actual = git -C $repo rev-parse --verify --quiet 'refs/heads/master^{commit}'
      break
    }
    if ($line -match '\*\*HEAD.*?`([0-9a-f]{7,40})`') {
      $dashboardHead = $Matches[1]
      break
    }
  }
  if (-not $dashboardHead) {
    $msg = '⚠️ STATUS 看板头部 40 行内未解析到主线或 HEAD 声明'
  } elseif (-not $actual) {
    $msg = "⚠️ 本地缺少 $ref，无法核对 STATUS 看板"
  } elseif ($actual.StartsWith($dashboardHead, [StringComparison]::OrdinalIgnoreCase)) {
    $msg = "✅ STATUS 看板与 $ref 一致（$dashboardHead）"
  } else {
    # 旧版看板与代码在同一仓库，写入提交号本身会让 HEAD 前进。
    $msg = "⚠️ STATUS 看板滞后，声明 $dashboardHead，实际 $ref 为 $actual"
    git -C $repo merge-base --is-ancestor $dashboardHead $actual 2>$null
    if ($LASTEXITCODE -eq 0) {
      $lagFiles = @(git -C $repo diff --name-only "$dashboardHead..$actual")
      if ($lagFiles.Count -eq 1 -and $lagFiles[0] -eq 'docs/comms/STATUS.md') {
        $msg = 'ℹ️ 声明提交之后只改动了 STATUS.md 本身'
      }
    }
  }
  Write-Host $msg
  $preCheckNotes += $msg
}

# E2E 端口与 playwright.config.ts 同口径（默认 5099，v147 由 4999 迁：本机端口占用程序 占用且不可杀；E2E_PORT 环境变量可覆盖）
$e2ePort = if ($env:E2E_PORT) { [int]$env:E2E_PORT } else { 5099 }
$portBusy = Get-NetTCPConnection -LocalPort $e2ePort -State Listen -ErrorAction SilentlyContinue
if ($portBusy -and -not $SkipE2E) {
  $preCheckNotes += "⚠️ 端口 $e2ePort 被占用（E2E 专用端口，历史 3999→4999→5099 均为本机端口占用程序撞口迁离）——v85 教训：E2E 失败先查端口占用再疑代码"
}

# ---------- 门禁清单（唯一事实源，新增门禁项在此追加） ----------
$gates = @(
  @{ id = 'server-typecheck'; label = 'server typecheck（双 tsconfig）'; dir = 'server'; npmArgs = @('run', 'typecheck') },
  @{ id = 'server-lint';      label = 'server lint（eslint+oxlint）';   dir = 'server'; npmArgs = @('run', 'lint') },
  @{ id = 'server-test';      label = 'server vitest';                  dir = 'server'; npmArgs = @('test'); countKey = 'server' },
  @{ id = 'web-lint';         label = 'web lint（vue-tsc+eslint）';     dir = 'web';    npmArgs = @('run', 'lint') },
  @{ id = 'web-test';         label = 'web vitest';                     dir = 'web';    npmArgs = @('run', 'test:web'); countKey = 'web' },
  @{ id = 'web-i18n';         label = 'web check-i18n';                 dir = 'web';    npmArgs = @('run', 'check:i18n') },
  @{ id = 'web-build';        label = 'web build';                      dir = 'web';    npmArgs = @('run', 'build') },
  # F-10（2026-09-05 文档系统交叉审计批，9/12 第 2 批施工）补桌面端与共享包六道门禁。
  # 此前 11 道里 desktop/shared 一道都没有——两端只在 CI 的 desktop job 里被覆盖，
  # 本地收口全绿 ≠ 桌面/共享层没坏（本次是补门禁，不是补数字：光往 accept-baseline.json
  # 塞 desktop/shared 空键是等价 gate 假绿，基线只对带 countKey 的门禁生效）。
  # 前置：desktop 经 file:../shared 直导源码，须先有 shared/node_modules（npm ci 或 npm install）。
  @{ id = 'desktop-lint';     label = 'desktop lint';                   dir = 'desktop'; npmArgs = @('run', 'lint') },
  @{ id = 'desktop-test';     label = 'desktop vitest';                 dir = 'desktop'; npmArgs = @('run', 'test'); countKey = 'desktop' },
  @{ id = 'desktop-build';    label = 'desktop build（vue-tsc+vite）';  dir = 'desktop'; npmArgs = @('run', 'build') },
  @{ id = 'shared-lint';      label = 'shared lint';                    dir = 'shared';  npmArgs = @('run', 'lint') },
  @{ id = 'shared-test';      label = 'shared vitest';                  dir = 'shared';  npmArgs = @('run', 'test'); countKey = 'shared' },
  @{ id = 'shared-typecheck'; label = 'shared typecheck';               dir = 'shared';  npmArgs = @('run', 'typecheck') }
)
if (-not $SkipE2E) {
  $gates += @{ id = 'e2e-typecheck'; label = 'E2E TypeScript'; dir = ''; npmArgs = @('run', 'typecheck:e2e') }
  $gates += @{ id = 'e2e'; label = 'Playwright E2E'; dir = ''; npmArgs = @('run', 'test:e2e'); countKey = 'e2e' }
  $gates += @{ id = 'e2e-locators'; label = 'E2E check-locators'; dir = ''; npmArgs = @('run', 'check:e2e') }
  # #98（2026-11-27）：E2E 基建定向回归接线。此前 e2e/scripts/*.regression.ts 这批脚本
  # 由 F0050/F0051/TASK2-02/03/MINOR-6/7 引入，自带断言与退出码，却没有任何门禁或 CI 消费——
  # 写了永远不跑等于没有防线。本道与 CI 的 e2e job 共用 scripts/check-e2e-regressions.mjs 单一入口，
  # 不依赖 Playwright/浏览器（纯 tsx 断言），故排在 Playwright 之前，先做廉价失败。
  $gates += @{ id = 'e2e-regressions'; label = 'E2E 定向回归（回归脚本总入口）'; dir = ''; npmArgs = @('run', 'check:e2e:regressions') }
}

# test-tamper 闸门：业务+测试同改须带裁决理由（防改测试凑绿；用例数基线防的是删测试，此处防改软断言）
# 基线策略见上方 v4 前置段：分支验收取 master；master 自检取 origin/master（有未推送
# 提交时）或 HEAD~1（已同步/无远端引用）。判定逻辑本身在 check-test-tamper.mjs，未动。
$tamperBase = if ($branch -eq 'master') { $diffBase } else { 'master' }
$tamperArgs = @('scripts/check-test-tamper.mjs', '--base', $tamperBase)
if ($TestTamperAck) { $tamperArgs += @('--ack-reason', $TestTamperAck) }
$gates += @{ id = 'test-tamper'; label = "测试同改标红（check-test-tamper，基线 $tamperBase）"; dir = ''; cmd = 'node'; npmArgs = $tamperArgs }

# 巨型文件防阀（T-08，2026-08-20 深度分析报告拍板）：800 行上限 + 历史巨型冻结名单
$gates += @{ id = 'file-size'; label = '巨型文件防阀（check-file-size）'; dir = ''; cmd = 'node'; npmArgs = @('scripts/check-file-size.mjs', '.') }

# 台账类门禁（STATUS 单行长度、changelog 体积）已于 2026-12-09 随台账迁至私有仓 Inkglean-ledger，
# 本仓不再保留这两道：对应文件不在公开树里，留着只会恒红。台账仓自行跑同两件脚本。
# 新增：内部文档回流守卫——公开仓一旦重新跟踪台账路径即判红（比 .gitignore 硬，git add -f 绕不过）。
$gates += @{ id = 'no-internal-docs'; label = '内部文档回流守卫（check-no-internal-docs）'; dir = ''; cmd = 'node'; npmArgs = @('scripts/check-no-internal-docs.mjs') }

# 路由归属守卫静态检查（R-1「防腐栏」，2026-11-28 制作人拍板方案 ①）：扫 server/src/features/**/*.routes.ts，
# 找「含路径参数的写路由（POST/PUT/PATCH/DELETE）没挂归属守卫」。纯静态文本扫描、零依赖。
# 头注释写明两条局限（C 类读后比较查不出；handler 里 artist_id 语义不同时会放过）——这是防腐栏，不是安全证明。
$gates += @{ id = 'route-guards'; label = '路由归属守卫防阀（check-route-guards）'; dir = ''; cmd = 'node'; npmArgs = @('scripts/check-route-guards.mjs', '.') }

# 脚本可执行位守卫（2026-12-03）：scripts/*.sh 与 entrypoint.sh 在 git index 里必须是 100755。
# 背景：曾全是 644，而 install-shortcut.sh 用 -x 判 menu.sh，全新 clone 出来直接失败，
# 生产报「找不到可执行的 /opt/inkglean/scripts/menu.sh」。Windows 开发机上文件恒为 777，
# 这类问题在本机完全测不出来，只能靠 git index 这个唯一事实源兜住。
$gates += @{ id = 'script-perms'; label = '脚本可执行位防阀（check-script-perms）'; dir = ''; cmd = 'node'; npmArgs = @('scripts/check-script-perms.mjs') }

# 生产构建 CSS 级联与命令式动效探针（REQ-046 W4-4）：依赖 web-build 产物，排入串行段执行
$gates += @{ id = 'web-dist-css'; label = '生产构建 CSS/动效探针（check-dist-css-probe）'; dir = ''; cmd = 'node'; npmArgs = @('scripts/check-dist-css-probe.mjs') }

# ---------- 基线（用例数只增不减；增长后同步更新本文件） ----------
$baselinePath = Join-Path $repo 'scripts/accept-baseline.json'

$results = [System.Collections.Generic.List[object]]::new()
$totalSw = [System.Diagnostics.Stopwatch]::StartNew()

# v5（2026-12-10）门禁并行化：原实现逐道串行，28 核机器上只有单核在跑，server vitest
# 40s 期间其余门禁全部排队。现在非 E2E 门禁走 ForEach-Object -Parallel（默认并发数
# 按逻辑核数取 2–4，-MaxParallel 1 可退回串行）；E2E 三道共享 5099 单服务器 + 单数据库，
# 必须串行且依赖 web build 产物，排在并行段之后。结果按门禁清单顺序重排，报告格式不变。
$serialIds = @('web-dist-css', 'e2e', 'e2e-locators', 'e2e-regressions')
$parallelGates = @($gates | Where-Object { $serialIds -notcontains $_.id })
$serialGates = @($gates | Where-Object { $serialIds -contains $_.id })

$gateBlock = {
  $gate = $_
  $workDir = if ($gate.dir) { Join-Path $using:repo $gate.dir } else { $using:repo }
  $logFile = Join-Path $using:logDir "$($gate.id).log"
  Write-Host "▶ $($gate.label) ..."
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  Push-Location $workDir
  try {
    $exe = if ($gate.cmd) { $gate.cmd } else { 'npm' }
    # 大输出（server vitest 约 12MB）直接流式落盘再读回，避免管道缓冲把子进程卡死。
    & $exe @($gate.npmArgs) *> $logFile
    $code = $LASTEXITCODE
    $output = Get-Content -Path $logFile -Raw -Encoding utf8
  } catch {
    $code = 900
    $output = "$_"
    Add-Content -Path $logFile -Value "$_" -Encoding utf8
  } finally {
    Pop-Location
  }
  $sw.Stop()
  $ok = ($code -eq 0)

  $detail = ''
  # 实测数字提取：先去 ANSI 转义码（npm/vitest 彩色输出会干扰正则）
  $plain = $output -replace "`e\[[0-9;]*m", ''
  if ($gate.countKey -and $plain -match 'Tests\s+(\d+)\s+passed') { $detail = "$($Matches[1]) passed" }
  elseif ($gate.countKey -eq 'e2e' -and $plain -match '(\d+)\s+passed\s*\(') { $detail = "$($Matches[1]) passed" }

  # 基线对比：用例数少于基线 = 红色告警（防删测试凑绿）
  if ($gate.countKey -and (Test-Path $using:baselinePath)) {
    $baseline = Get-Content $using:baselinePath -Raw | ConvertFrom-Json
    $base = $baseline.($gate.countKey)
    if ($base -and $detail -match '^(\d+)') {
      $actual = [int]$Matches[1]
      if ($actual -lt [int]$base) {
        $detail += "  🔴 低于基线 $base"
        $ok = $false  # 用例数倒退视同门禁失败，须一号裁决
      } elseif ($actual -gt [int]$base) {
        $detail += "  （基线 $base，增长待更新 accept-baseline.json）"
      }
    }
  }

  $mark = if ($ok) { '✅' } else { '❌' }
  Write-Host " $mark $([math]::Round($sw.Elapsed.TotalSeconds))s $detail"
  [pscustomobject]@{
    id = $gate.id; label = $gate.label; ok = $ok
    seconds = [math]::Round($sw.Elapsed.TotalSeconds)
    detail = $detail; log = $logFile; code = $code
  }
}

$byId = @{}
if ($parallelGates.Count -gt 0) {
  Write-Host "并行段：$($parallelGates.Count) 道门禁，并发上限 $MaxParallel（逻辑核 $([Environment]::ProcessorCount)）" -ForegroundColor DarkGray
  $parallelGates | ForEach-Object -Parallel $gateBlock -ThrottleLimit $MaxParallel | ForEach-Object { $byId[$_.id] = $_ }
}
if ($serialGates.Count -gt 0) {
  Write-Host "串行段：$($serialGates.Count) 道后置门禁（依赖 web build 产物 / 单服务器 E2E，禁止并行）" -ForegroundColor DarkGray
  $serialGates | ForEach-Object -Parallel $gateBlock -ThrottleLimit 1 | ForEach-Object { $byId[$_.id] = $_ }
}

foreach ($gate in $gates) {
  $r = $byId[$gate.id]
  if (-not $r) {
    $r = [pscustomobject]@{
      id = $gate.id; label = $gate.label; ok = $false; seconds = 0
      detail = '未执行（并行调度缺失）'; log = (Join-Path $logDir "$($gate.id).log"); code = 901
    }
  }
  $results.Add($r)
}
$totalSw.Stop()

# 验收可能持续数分钟，出报告前再核对分支、提交和已跟踪文件。
$endHead = git -C $repo rev-parse --verify --quiet HEAD
$endBranch = git -C $repo rev-parse --abbrev-ref HEAD
$endChanges = git -C $repo status --porcelain --untracked-files=no
if ($LASTEXITCODE -ne 0 -or $endHead -cne $shaFull -or $endBranch -cne $branch -or $endChanges) {
  $logFile = Join-Path $logDir 'worktree-changed.log'
  @("开始：$branch @ $shaFull", "结束：$endBranch @ $endHead", "git status 退出码：$LASTEXITCODE") + @($endChanges) |
    Set-Content -LiteralPath $logFile -Encoding utf8
  $results.Add([pscustomobject]@{
    id = 'worktree-changed'; label = '验收工作树一致性'; ok = $false; seconds = 0
    detail = '无法确认工作树与开始时一致，请在干净分支重跑'; log = $logFile; code = 902
  })
}

# ---------- 报告 ----------
$failed = @($results | Where-Object { -not $_.ok })
$verdict = if ($failed.Count -eq 0) { '✅ 全绿' } else { "🔴 $($failed.Count) 道失败" }
# 结构化结果字段（N2 门禁工具批续，2026-09-20）：供 post-merge-deploy.ps1 机器判定，
# 替代此前对「**✅ 全绿**」字面量的单一匹配（措辞一变即误判）。verdict=green|red，
# failed=失败门禁 id 逗号清单，sha=本笔完整 HEAD。格式与 post-merge-deploy.ps1 的
# accept-result 解析逻辑同步，改这边必须同步改那边。
$failedIds = ($failed | ForEach-Object { $_.id }) -join ','
$verdictCode = if ($failed.Count -eq 0) { 'green' } else { 'red' }

$report = [System.Text.StringBuilder]::new()
[void]$report.AppendLine("# 验收报告 — $branch @ $head")
[void]$report.AppendLine('')
[void]$report.AppendLine("- 时间：$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')")
[void]$report.AppendLine("- 目标：``$repo``")
[void]$report.AppendLine("- 总耗时：$([math]::Round($totalSw.Elapsed.TotalSeconds)) 秒")
[void]$report.AppendLine("- 结论：**$verdict**")
[void]$report.AppendLine("<!-- accept-result: verdict=$verdictCode; failed=$failedIds; branch=$branch; sha=$shaFull -->")
[void]$report.AppendLine('')
if ($preCheckNotes) {
  [void]$report.AppendLine('## 前置检查')
  foreach ($n in $preCheckNotes) { [void]$report.AppendLine("- $n") }
  [void]$report.AppendLine('')
}
if ($TestTamperAck) {
  [void]$report.AppendLine('## 测试同改裁决（test-tamper）')
  [void]$report.AppendLine('')
  [void]$report.AppendLine("业务代码与测试同改，一号已裁决理由：$TestTamperAck")
  [void]$report.AppendLine('')
}
[void]$report.AppendLine('## 门禁明细')
[void]$report.AppendLine('')
[void]$report.AppendLine('| 门禁 | 结果 | 耗时(s) | 实测 | 日志 |')
[void]$report.AppendLine('|---|---|---|---|---|')
foreach ($r in $results) {
  $mark = if ($r.ok) { '✅' } else { '❌' }
  $logRel = $r.log.Replace($repo, '').TrimStart('/\')
  [void]$report.AppendLine("| $($r.label) | $mark | $($r.seconds) | $($r.detail) | ``$logRel`` |")
}
[void]$report.AppendLine('')
if ($failed.Count -gt 0) {
  [void]$report.AppendLine('## 失败项输出尾部（各 40 行）')
  [void]$report.AppendLine('')
  foreach ($f in $failed) {
    [void]$report.AppendLine("### ❌ $($f.label)")
    [void]$report.AppendLine('')
    [void]$report.AppendLine('```')
    $failOut = if ($f.log -and (Test-Path $f.log)) { Get-Content $f.log -Raw -Encoding utf8 } else { '' }
    $tail = ($failOut -split "`n") | Select-Object -Last 40
    [void]$report.AppendLine(($tail -join "`n"))
    [void]$report.AppendLine('```')
    [void]$report.AppendLine('')
  }
}
[void]$report.AppendLine('---')
[void]$report.AppendLine('> 本报告由 scripts/accept.ps1 自动生成，数字均为实测。')
[void]$report.AppendLine('> **报告全绿 ≠ 可以合入**：一号仍须 diff 抽查（scope creep / 语义等价）后人工决定合入。')
Set-Content -Path $reportPath -Value $report.ToString() -Encoding utf8

Write-Host "`n=== 结论：$verdict（总耗时 $([math]::Round($totalSw.Elapsed.TotalSeconds))s）===" -ForegroundColor $(if ($failed.Count -eq 0) { 'Green' } else { 'Red' })
Write-Host "报告：$reportPath"
exit $(if ($failed.Count -eq 0) { 0 } else { 1 })
