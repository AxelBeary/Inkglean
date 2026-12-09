#!/usr/bin/env node
// check-no-internal-docs.mjs — 内部文档回流守卫（2026-12-09 台账分仓批）
//
// 背景：本仓的施工台账（STATUS、ledger、需求书、岗位书、changelog）已迁至私有仓
// Inkglean-ledger。公开仓只放产品与用户文档。历史上这些路径曾在公开树里越积越多
// （docs/comms 一度 244 个文件），靠人记得"别提交"不可靠，故落成机械守卫。
//
// 判据：git index 里出现下列任一前缀即判红。比 .gitignore 硬——git add -f 能绕过
// ignore，绕不过本守卫（它读的是 index，不是文件系统）。
//
// 用法：node scripts/check-no-internal-docs.mjs
// 退出码：0 干净 / 1 有回流 / 2 跑不成（不是 git 仓库等）
import { execFileSync } from 'node:child_process'

const BLOCKED = [
  'docs/comms/',
  'docs/soul/',
  'docs/requirements/',
  'docs/specs/',
  'desktop/docs/',
  'docs/changelog.md',
  'docs/changelog-archive/',
  'docs/开发自参考.md',
  'docs/安全-密码学清单与升级预案.md',
  'AGENTS.md',
  'AGENTS/',
]

let tracked
try {
  tracked = execFileSync('git', ['-c', 'core.quotepath=off', 'ls-files'], { encoding: 'utf8' })
    .split('\n')
    .filter(Boolean)
} catch (e) {
  console.error('[no-internal-docs] ❌ 无法读取 git index（需在仓库内运行）：' + e.message)
  process.exit(2)
}

const hits = tracked.filter((f) => BLOCKED.some((p) => (p.endsWith('/') ? f.startsWith(p) : f === p)))

if (hits.length === 0) {
  console.log(`[no-internal-docs] ✅ 公开仓未跟踪内部文档（已检查 ${tracked.length} 个文件）`)
  process.exit(0)
}

console.error(`[no-internal-docs] 🔴 发现 ${hits.length} 个内部文档被跟踪——台账应进私有仓 Inkglean-ledger：`)
for (const f of hits.slice(0, 40)) console.error('  - ' + f)
if (hits.length > 40) console.error(`  …另有 ${hits.length - 40} 个`)
console.error('\n处置：git rm -r --cached <路径>，并确认内容已进私有仓。')
process.exit(1)
