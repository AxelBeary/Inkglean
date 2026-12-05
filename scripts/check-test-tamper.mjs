#!/usr/bin/env node
// check-test-tamper.mjs — 测试同改标红闸门（v2，2026-12-04：改为按测试 diff 判定）
//
// 目的：防「测试凑绿」——业务代码与测试文件在同一次改动里一起变时，
//       强制验收人给出裁决理由（--ack-reason），不允许默默通过。
// 背景：外部评判命中本项目真实风险类别（历史实案：本地验收脚本正则漏检
//       吞掉 7 例 CI 报错；AI 改业务逻辑后顺势改测试断言凑绿）。
//       accept.ps1 的基线「用例数只增不减」防的是整条删测试；
//       本闸门补的是另一半：**改**测试——用例数不减，断言却被改软。
//
// 判定口径（v2 起两段式）：
//
//   第一段 · 文件级（git diff --name-only <base>...HEAD）：
//     - 测试文件：server/tests/**、e2e/tests/**、desktop/src/** 与 web 下 *.test.* / *.spec.*、
//       shared/src/__tests__/**
//     - 业务文件：server/src/** 与 web/src/** 中的非测试文件；
//       desktop/src/**、shared/src/**（含 __tests__ 之外的源码）
//     - 两者同时出现 → 进入第二段；否则放行
//
//   第二段 · 行级（git diff -U0 <base>...HEAD -- <测试文件>），只看**被删除的行**：
//     - 删掉用例声明 (it( / test( 及其 .each/.skip/... 变体)  → 用例被删 → 须裁决
//     - 删掉断言 expect(                                      → 断言被删或改写 → 须裁决
//     - 一个都没删（纯新增行）                                → 自动放行并报数
//   理由：v1 只要「业务+测试同改」就标红，导致**纯新增用例也拦**，实际会把 ack 训练成
//   无脑复制，真正改软断言时同样能蒙混。v2 把判据落在「删了什么」上，比 v1 更严也更省事。
//   注意：改写断言 = 删旧行 + 增新行，必然命中「删了 expect(」，仍会标红。
//
//   只改测试不动业务：不阻塞，黄色提醒人工复核（防测试被单独改软）
//
// 用法：
//   node scripts/check-test-tamper.mjs                      # 默认 base=master
//   node scripts/check-test-tamper.mjs --base origin/master
//   node scripts/check-test-tamper.mjs --ack-reason "v129 计数器下架，断言随下架事实更新"
//
// 退出码：0 = 无标红或已 ack；1 = 标红且未 ack（须一号裁决）；2 = 环境错误

import { execFileSync } from 'node:child_process'

const args = process.argv.slice(2)
function getFlag(name) {
  const i = args.indexOf(name)
  return i >= 0 && i + 1 < args.length ? args[i + 1] : ''
}
const base = getFlag('--base') || 'master'
const ackReason = getFlag('--ack-reason').trim()

function git(...gitArgs) {
  return execFileSync('git', gitArgs, { encoding: 'utf8' }).trim()
}

function failHard(msg) {
  console.error(`[test-tamper] ❌ ${msg}`)
  console.error('  拒绝在判定链路失效时放行——宁可报错，也不静默通过。')
  process.exit(2)
}

// ────────────────────────────────────────────────────────────────
// 判定核心（纯函数，无 I/O）：diff 文本 → 计数。提出来只为能被自检与单测。
// ────────────────────────────────────────────────────────────────
const isCommentLine = s => /^\s*(\/\/|\*|\/\*)/.test(s)
const CASE_RE = /^\s*(it|test)(\.(each|for|skip|only|todo|fails|concurrent|sequential))?\s*\(/
const ASSERT_RE = /\bexpect\s*\(/
// A10-01：多行断言匹配器行显式白名单（Vitest + Playwright），严禁宽泛匹配 .to*
// 防误杀 .toBuffer() / .toISOString() / .toString() / .toFixed() 等非断言链式调用
const ASSERT_MATCHERS = [
  'toBe', 'toEqual', 'toStrictEqual', 'toContain', 'toContainEqual',
  'toMatch', 'toMatchObject', 'toMatchSnapshot', 'toMatchInlineSnapshot',
  'toThrow', 'toThrowError',
  'toHaveBeenCalled', 'toHaveBeenCalledTimes', 'toHaveBeenCalledWith',
  'toHaveBeenLastCalledWith', 'toHaveBeenNthCalledWith',
  'toHaveLength', 'toHaveProperty',
  'toBeTruthy', 'toBeFalsy', 'toBeNull', 'toBeUndefined', 'toBeDefined', 'toBeNaN',
  'toBeGreaterThan', 'toBeGreaterThanOrEqual', 'toBeLessThan', 'toBeLessThanOrEqual',
  'toBeCloseTo', 'toBeInstanceOf', 'toBeTypeOf', 'toSatisfy',
  'toBeVisible', 'toBeHidden', 'toHaveText', 'toContainText', 'toHaveURL', 'toHaveTitle',
  'toHaveCount', 'toHaveAttribute', 'toHaveValue', 'toHaveClass',
  'toBeDisabled', 'toBeEnabled', 'toBeChecked', 'toBeFocused'
].join('|')
const ASSERT_MATCHER_RE = new RegExp(
  `(?:(?:^|\\))\\s*\\.\\s*(?:(?:not|resolves|rejects)\\s*\\.\\s*)*|\\b(?:not|resolves|rejects)\\s*\\.\\s*(?:(?:not|resolves|rejects)\\s*\\.\\s*)*)(?:${ASSERT_MATCHERS})\\s*\\(`
)
// A10-02：独立检测新增跳过/独占用例（纯新增 it.skip / test.only / describe.todo 等同样削弱覆盖）
const SKIP_RE = /^\s*(?:it|test|describe)\.(?:skip|todo|only)\s*\(/

/** 互斥归类：一行同时含 it( 与 expect(（单行用例）时只算「用例」，避免重复计数与样例重复 */
function classifyLines(lines) {
  const cases = []
  const asserts = []
  const skips = []
  for (const s of lines) {
    if (isCommentLine(s)) continue
    if (SKIP_RE.test(s)) skips.push(s)
    if (CASE_RE.test(s)) cases.push(s)
    else if (ASSERT_RE.test(s) || ASSERT_MATCHER_RE.test(s)) asserts.push(s)
  }
  return { cases, asserts, skips }
}

/** 是否需要 --ack-reason 裁决：删用例 / 删或改断言 / 新增跳过或独占用例 */
function needsVerdict(classified) {
  return (
    classified.removed.cases.length > 0 ||
    classified.removed.asserts.length > 0 ||
    classified.added.skips.length > 0
  )
}

/** git diff 文本 → { removed, added }；文件头 ---/+++ 不算增删 */
function classifyDiff(diffText) {
  const removedLines = []
  const addedLines = []
  for (const line of diffText.split('\n')) {
    if (line.startsWith('---') || line.startsWith('+++')) continue
    if (line.startsWith('-')) removedLines.push(line.slice(1))
    else if (line.startsWith('+')) addedLines.push(line.slice(1))
  }
  return { removed: classifyLines(removedLines), added: classifyLines(addedLines) }
}

// ────────────────────────────────────────────────────────────────
// 常驻自检：每次运行先验证判定器本身没被改坏，再让它去判别人。
// 为什么必须有：本仓已有先例——旧看板正则「格式演进后恒不匹配、监测静默失效」，
// 闸门天天绿着却什么也没检查。判定器一旦变哑，这里立刻红，而不是等它放行屎山。
// ────────────────────────────────────────────────────────────────
const SELF_TESTS = [
  { name: '纯新增用例', diff: "+it('t', () => { expect(1).toBe(1) })", want: { addedCases: 1, addedAsserts: 0, removedCases: 0, removedAsserts: 0 } },
  { name: '改软断言（改写 = 删旧 + 增新）', diff: '-expect(x).toBe(1)\n+expect(x).toBe(999)', want: { addedCases: 0, addedAsserts: 1, removedCases: 0, removedAsserts: 1 } },
  { name: '删除整个用例', diff: "-it('t', () => {})", want: { addedCases: 0, addedAsserts: 0, removedCases: 1, removedAsserts: 0 } },
  { name: '单行用例不重复计数', diff: "-it('t', () => { expect(1).toBe(1) })", want: { addedCases: 0, addedAsserts: 0, removedCases: 1, removedAsserts: 0 } },
  { name: '注释行不算用例/断言', diff: '-// 这里曾经有个 it( 与 expect(', want: { addedCases: 0, addedAsserts: 0, removedCases: 0, removedAsserts: 0 } },
  { name: '文件头 ---/+++ 不算增删', diff: '--- a/x.test.ts\n+++ b/x.test.ts', want: { addedCases: 0, addedAsserts: 0, removedCases: 0, removedAsserts: 0 } },
  { name: '多行断言续行 ).toBe 改写检出', diff: '-).toBe(1)\n+).toBe(999)', want: { addedAsserts: 1, removedAsserts: 1, blocked: true } },
  { name: '行首缩进 .toEqual / .rejects.toThrow 检出', diff: '-  .toEqual({ ok: true })\n-  .rejects.toThrow("err")\n+  .toEqual({ ok: false })', want: { addedAsserts: 1, removedAsserts: 2, blocked: true } },
  { name: '非断言链式 .toBuffer / .toISOString 不误报', diff: '-  .toBuffer()\n-  .toISOString()\n+  .toString()\n+  .toFixed(2)', want: { addedAsserts: 0, removedAsserts: 0, blocked: false } },
  { name: '纯新增 it.skip / test.only 触发拦截', diff: "+it.skip('skipped', () => {})\n+test.only('focused', () => {})", want: { addedCases: 2, addedSkips: 2, removedCases: 0, removedAsserts: 0, blocked: true } }
]

function runSelfTest() {
  for (const c of SELF_TESTS) {
    const classified = classifyDiff(c.diff)
    const { removed, added } = classified
    const got = {
      addedCases: added.cases.length,
      addedAsserts: added.asserts.length,
      addedSkips: added.skips.length,
      removedCases: removed.cases.length,
      removedAsserts: removed.asserts.length,
      blocked: needsVerdict(classified)
    }
    for (const k of Object.keys(c.want)) {
      if (got[k] !== c.want[k]) failHard(`自检失败「${c.name}」：${k} 期望 ${c.want[k]}，实得 ${got[k]}`)
    }
  }
}
runSelfTest()

let resolvedBase
try {
  resolvedBase = git('rev-parse', '--verify', '--quiet', `${base}^{commit}`)
} catch {
  console.error(`[test-tamper] ❌ 找不到基线引用 "${base}"（--base 可指定其他引用）`)
  process.exit(2)
}

const changed = git('diff', '--name-only', `${base}...HEAD`)
  .split('\n')
  .map(s => s.trim())
  .filter(Boolean)

const isTestFile = p =>
  p.startsWith('server/tests/') ||
  p.startsWith('e2e/tests/') ||
  p.startsWith('shared/src/__tests__/') ||
  (p.startsWith('desktop/src/') || p.startsWith('web/') || p.startsWith('shared/src/')) && /\.(test|spec)\.[a-z]+$/.test(p)

const isSrcRoot = p =>
  p.startsWith('server/src/') ||
  p.startsWith('web/src/') ||
  p.startsWith('desktop/src/') ||
  p.startsWith('shared/src/')

const testFiles = changed.filter(isTestFile)
const bizFiles = changed.filter(p => isSrcRoot(p) && !isTestFile(p))

// 防盗闸：变更明显落在源码/测试目录里，却一个都没被分类器识别 → 分类规则已失效。
// 不这里拦，后面就会一路走到「无业务文件 → 放行」，等于闸门自己关了。
const CLASSIFIED_ROOTS = ['server/src/', 'server/tests/', 'web/src/', 'desktop/src/', 'shared/src/', 'e2e/tests/']
const suspicious = changed.filter(p => CLASSIFIED_ROOTS.some(r => p.startsWith(r)))
if (suspicious.length > 0 && testFiles.length === 0 && bizFiles.length === 0) {
  failHard(`分类器异常：${suspicious.length} 个变更落在源码/测试目录下，却一个都没被识别（分类规则失效）`)
}

console.log(`[test-tamper] 基线 ${base}（${resolvedBase.slice(0, 7)}）→ HEAD，共 ${changed.length} 个变更文件`)

if (changed.length === 0) {
  console.log('[test-tamper] ✅ 无改动，放行')
  process.exit(0)
}

if (bizFiles.length === 0) {
  if (testFiles.length > 0) {
    console.log(`[test-tamper] ⚠️ 仅测试文件变更（${testFiles.length} 个），未阻塞——人工复核断言是否被改软：`)
    for (const f of testFiles) console.log(`  - ${f}`)
  } else {
    console.log('[test-tamper] ✅ 未触碰测试与业务源码，放行')
  }
  process.exit(0)
}

if (testFiles.length === 0) {
  console.log(`[test-tamper] ✅ 仅业务代码变更（${bizFiles.length} 个），测试未动，放行`)
  process.exit(0)
}

// 业务 + 测试同改 → 进入行级判定（v2）
console.log(`[test-tamper] 🔵 业务代码（${bizFiles.length} 个）与测试（${testFiles.length} 个）同时变更，进入行级判定：`)
console.log('  业务：')
for (const f of bizFiles.slice(0, 30)) console.log(`    - ${f}`)
if (bizFiles.length > 30) console.log(`    …（另 ${bizFiles.length - 30} 个）`)
console.log('  测试：')
for (const f of testFiles.slice(0, 30)) console.log(`    - ${f}`)
if (testFiles.length > 30) console.log(`    …（另 ${testFiles.length - 30} 个）`)

// ── 行级判定：只统计测试文件 diff 里被**删除**的行（改写 = 删旧 + 增新，同样命中）──
const diffText = execFileSync(
  'git',
  ['diff', '--unified=0', `${resolvedBase}...HEAD`, '--', ...testFiles],
  { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
)

// 防盗闸：git 说这些测试文件变了，却给不出任何 diff 内容 → 路径过滤或 git 行为异常。
// 此时若照旧往下走，删除计数必为 0，闸门就「自动放行」了——正是本仓历史上那类静默失效。
if (diffText.trim() === '') {
  failHard('行级判定异常：git 报告测试文件有变更，但 diff 为空（路径过滤或 git 行为异常）')
}

const classified = classifyDiff(diffText)
const { removed, added } = classified
const { cases: removedCases, asserts: removedAsserts } = removed
const { cases: addedCases, asserts: addedAsserts, skips: addedSkips } = added

console.log(`[test-tamper] 行级实测：新增用例 ${addedCases.length} / 新增断言 ${addedAsserts.length} / 新增跳过/独占用例 ${addedSkips.length}；` +
  `删除用例 ${removedCases.length} / 删除断言 ${removedAsserts.length}`)

if (!needsVerdict(classified)) {
  console.log('[test-tamper] ✅ 测试侧为纯新增（未删除任何用例声明或断言，也未新增跳过/独占用例），与业务变更同改无需裁决')
  if (ackReason) console.log(`[test-tamper]    （本次附带的裁决理由仅记录）：${ackReason}`)
  process.exit(0)
}

// 有删除或新增跳过/独占用例 → 需要裁决
if (removedCases.length > 0 || removedAsserts.length > 0) {
  const samples = [...removedCases, ...removedAsserts].slice(0, 8)
  console.log('[test-tamper] 被删除的行（最多展示 8 条）：')
  for (const s of samples) console.log('    ' + s.trim().slice(0, 140))
}
if (addedSkips.length > 0) {
  console.log('[test-tamper] 新增跳过/独占用例（最多展示 8 条）：')
  for (const s of addedSkips.slice(0, 8)) console.log('    ' + s.trim().slice(0, 140))
}

if (!ackReason) {
  console.error('[test-tamper] ❌ 测试文件里有用例/断言被删除或改写，或新增跳过/独占用例，未给出裁决理由，闸门失败。')
  console.error(`  须裁决：删除用例 ${removedCases.length} 条、删除断言 ${removedAsserts.length} 条、新增跳过/独占用例 ${addedSkips.length} 条`)
  console.error('  复核要点：测试是跟随【有意的行为变更】更新，还是在迎合新行为把断言改软或跳过用例？')
  console.error('  确认为前者后重跑并带理由：--ack-reason "<理由，须落入验收报告>"')
  process.exit(1)
}

console.log(`[test-tamper] ✅ 已给出裁决理由，放行：${ackReason}`)
process.exit(0)
