#!/usr/bin/env node
// ============================================
// 脚本可执行位守卫（2026-12-03）
//
// 背景：仓库里所有 .sh 的 git 权限位曾经都是 100644（不可执行），而
// scripts/install-shortcut.sh 用 -x 判 menu.sh 是否存在 → 全新 clone 出来直接失败，
// 生产上表现为「找不到可执行的 /opt/inkglean/scripts/menu.sh」。
// 本地 Windows 上文件永远是 777，这类问题在开发机完全测不出来，只能在 Linux 上踩。
//
// 规则：scripts/*.sh 与 entrypoint.sh 在 git index 里必须是 100755。
// 只判 git index（不看工作区文件系统），因为决定「clone 出来是什么样」的是 index。
//
// 用法：node scripts/check-script-perms.mjs
// 退出码：0 = 全部 755；1 = 有 644；2 = 环境错误
// ============================================
import { execFileSync } from 'node:child_process'

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' })
}

let out
try {
  out = git('ls-files', '-s', 'scripts') + git('ls-files', '-s', 'entrypoint.sh')
} catch (e) {
  console.error('[script-perms] 不是 git 仓库或 git 不可用：' + e.message)
  process.exit(2)
}

const bad = []
for (const line of out.split('\n')) {
  if (!line.trim()) continue
  const m = /^(\d{6}) [0-9a-f]+ \d+\t(.+)$/.exec(line)
  if (!m) continue
  const mode = m[1]
  const path = m[2]
  if (!path.endsWith('.sh')) continue
  if (mode !== '100755') bad.push({ path, mode })
}

if (bad.length === 0) {
  console.log('[script-perms] 脚本可执行位通过（scripts/*.sh 与 entrypoint.sh 均为 100755）')
  process.exit(0)
}

console.error('[script-perms] 以下脚本在 git index 里不是 100755：')
for (const b of bad) console.error('  - ' + b.path + ' (' + b.mode + ')')
console.error('')
console.error('  修法：git update-index --chmod=+x <文件>  然后提交')
console.error('  为什么重要：全新 clone 出来的权限由 index 决定；644 时 bash xxx.sh 仍能跑，')
console.error('  但任何用 -x 判断的脚本都会误判为「不存在」。')
process.exit(1)