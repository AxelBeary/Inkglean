#!/usr/bin/env node
/**
 * 生产构建 CSS 级联与命令式动效回归探针（REQ-046 W4-4）
 *
 * 防线来源：
 * 1) Vite 8 / Rolldown 分包层序防线：入口 CSS 中 Element Plus（--el-color-primary）必须位于
 *    自定义纸墨主题（--bg-page）之前，防止三方基础样式反盖主题令牌；
 * 2) 2026-12-12 生产事故防线：FoodMenu 飘字节点（.food-mote）由命令式 DOM 挂载，拿不到 SFC
 *    scoped 属性（[data-v-*]）；若构建/重构误将其放回 scoped 或丢弃 @keyframes food-mote-drift，
 *    开发环境或 jsdom 单测均难以察觉，生产构建会退化为静止菜名；
 * 3) 入口产物完整性：index.html 引用的 JS/CSS 静态资源须真实存在且非空。
 *
 * 用法：
 *   node scripts/check-dist-css-probe.mjs [webDistDir]
 * 默认检查仓库根下的 web/dist。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')
const distDir = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(repoRoot, 'web', 'dist')

const errors = []

const indexHtmlPath = path.join(distDir, 'index.html')
if (!fs.existsSync(indexHtmlPath)) {
  console.error(`❌ [check-dist-css-probe] 未找到构建产物：${indexHtmlPath}（请先运行 web build）`)
  process.exit(1)
}

const indexHtml = fs.readFileSync(indexHtmlPath, 'utf8')
const entryCssHrefs = [...indexHtml.matchAll(/<link\b([^>]*)>/gi)]
  .map((m) => m[1])
  .filter((attrs) => /\brel=["']stylesheet["']/i.test(attrs))
  .map((attrs) => attrs.match(/\bhref=["']([^"']+\.css)["']/i)?.[1])
  .filter(Boolean)
const entryJsSrcs = [...indexHtml.matchAll(/<script\b([^>]*)>/gi)]
  .map((m) => m[1])
  .filter((attrs) => /\btype=["']module["']/i.test(attrs))
  .map((attrs) => attrs.match(/\bsrc=["']([^"']+\.js)["']/i)?.[1])
  .filter(Boolean)

if (entryCssHrefs.length === 0) {
  errors.push('index.html 未引用任何入口 CSS 文件')
}
if (entryJsSrcs.length === 0) {
  errors.push('index.html 未引用任何入口 module JS 文件')
}

function resolveDistAsset(href) {
  const rel = href.replace(/^\/+/, '')
  return path.join(distDir, rel)
}

for (const href of [...entryCssHrefs, ...entryJsSrcs]) {
  const full = resolveDistAsset(href)
  if (!fs.existsSync(full) || fs.statSync(full).size === 0) {
    errors.push(`入口资源缺失或为空：${href}`)
  }
}

// 1) 入口 CSS 级联顺序：Element Plus base (--el-color-primary) 必须先于 theme.css (--bg-page)
const entryCssCombined = entryCssHrefs
  .map(resolveDistAsset)
  .filter((p) => fs.existsSync(p))
  .map((p) => fs.readFileSync(p, 'utf8'))
  .join('\n')

const elPrimaryIdx = entryCssCombined.indexOf('--el-color-primary')
const bgPageIdx = entryCssCombined.indexOf('--bg-page')
if (elPrimaryIdx === -1) {
  errors.push('入口 CSS 缺少 --el-color-primary（Element Plus 基础样式未打入入口包）')
}
if (bgPageIdx === -1) {
  errors.push('入口 CSS 缺少 --bg-page（theme.css 主题令牌未打入入口包）')
}
if (elPrimaryIdx !== -1 && bgPageIdx !== -1 && elPrimaryIdx >= bgPageIdx) {
  errors.push(
    `入口 CSS 级联倒置：--el-color-primary (offset ${elPrimaryIdx}) 晚于 --bg-page (offset ${bgPageIdx})，存在覆盖纸墨主题风险`
  )
}

// 2) FoodMenu 命令式 DOM 动效探针（.food-mote 必须无 scoped [data-v-*] 属性且包含绝对定位 + 关键帧）
const assetsDir = path.join(distDir, 'assets')
const cssFiles = fs.existsSync(assetsDir)
  ? fs.readdirSync(assetsDir).filter((f) => f.endsWith('.css')).map((f) => path.join(assetsDir, f))
  : []

let foundUnscopedMote = false
let foundKeyframes = false
let foundReducedMotion = false

const unscopedMoteRe = /(?:^|[},;\s])\.food-mote\s*\{([^}]+)\}/g
const keyframesRe = /@keyframes\s+food-mote-drift\s*\{/
// 严格限定在单个 @media (prefers-reduced-motion: reduce) { ... } 块内命中 .food-mote 降级（禁止跨块误匹配）
const reducedMotionRe =
  /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{(?:[^{}]|\{[^{}]*\})*\.food-mote\b[^{]*\{[^}]*(?:animation\s*:\s*none|opacity\s*:\s*0)/i

for (const file of cssFiles) {
  const content = fs.readFileSync(file, 'utf8')
  if (!content.includes('food-mote')) continue

  for (const match of content.matchAll(unscopedMoteRe)) {
    const body = match[1]
    if (/position\s*:\s*absolute/i.test(body) && /food-mote-drift/.test(body)) {
      foundUnscopedMote = true
      break
    }
  }
  if (keyframesRe.test(content)) foundKeyframes = true
  if (reducedMotionRe.test(content)) foundReducedMotion = true
}

if (!foundUnscopedMote) {
  errors.push('产物 CSS 缺少非 scoped 的 .food-mote{position:absolute;...food-mote-drift...} 规则（命令式 DOM 残影将失效）')
}
if (!foundKeyframes) {
  errors.push('产物 CSS 缺少 @keyframes food-mote-drift 关键帧定义')
}
if (!foundReducedMotion) {
  errors.push('产物 CSS 缺少位于 @media (prefers-reduced-motion: reduce) 块内的 .food-mote 降级规则')
}

if (errors.length > 0) {
  console.error(`❌ [check-dist-css-probe] 发现 ${errors.length} 项生产 CSS/动效回归：`)
  for (const err of errors) console.error(`  - ${err}`)
  process.exit(1)
}

console.log(
  `✅ [check-dist-css-probe] 通过（入口 CSS 级联 ${elPrimaryIdx} < ${bgPageIdx}，扫描 ${cssFiles.length} 个 CSS 产物，命令式 .food-mote 动效与降级完整）`
)
