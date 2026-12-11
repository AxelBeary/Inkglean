// B2 首屏字体分层守卫（2026-12-05）：霞鹜文楷 7 包的码位分层不许悄悄退化
// 背景：旧分包按码位升序均分，首屏 i18n 文案的字散落在全部 6 包 → 首屏实际下载 1.62 MB；
// 改成两级分层后，zh-CN.ts 的字全部落在 00 包，首屏只需 1 个 woff2。这条性质靠人记会失效，
// 所以钉成用例：改了文案/换了分包/手改了 font.css，这里先红。
//
// 为什么落在 scripts/__tests__/ 而不是 src/__tests__/：
// 本用例要读真实文件（font.css / _unicodes.txt / coverage.json），需要 node:fs；
// web/tsconfig.json 的 types 只有 vite/client（没有 node），src 域里用 node:fs 会让
// npm run typecheck 报 TS2307。scripts/ 走 tsconfig.scripts.json（types: ["node"]），
// 既有 CSS 守卫 web/scripts/__tests__/portal-tokens.test.ts 就是同一口径。
// 码位清单由 scripts/subset_wencai.py 生成（coverage.json），本用例不引 fontTools，只解析清单。
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// vitest 从 web/ 起跑（与 portal-tokens.test.ts 同口径）
const FONT_DIR = join(process.cwd(), 'src/assets/fonts/wencai')
const read = (name: string) => readFileSync(join(FONT_DIR, name), 'utf8')
const ZH_LOCALE = ['src/locales/zh-CN.ts', '../shared/src/locales/zh-CN.ts']
  .map(path => readFileSync(join(process.cwd(), path), 'utf8')).join('')

interface Chunk {
  file: string
  tier: number
  count: number
  bytes: number
  ranges: string
}

interface CoverageDoc {
  declaredTotal: number
  chunks: Chunk[]
  tier0: { zhHan: number; symbols: number; screenExtra: number[] }
}

const coverage = JSON.parse(read('coverage.json')) as CoverageDoc

/** 'U+0020-007E, U+00B0' → 码位集合（含端点） */
function expand(ranges: string): Set<number> {
  const out = new Set<number>()
  for (const part of ranges.split(',')) {
    const token = part.trim()
    if (!token) continue
    const m = /^U\+([0-9A-F]{4,5})(?:-([0-9A-F]{4,5}))?$/.exec(token)
    if (!m) throw new Error('unicode-range 片段无法解析: ' + token)
    const start = parseInt(m[1], 16)
    const end = m[2] ? parseInt(m[2], 16) : start
    for (let cp = start; cp <= end; cp++) out.add(cp)
  }
  return out
}

const chunkSets = coverage.chunks.map((c) => ({ file: c.file, cps: expand(c.ranges) }))
const tier0 = chunkSets.find((c) => c.file === 'lxgw-wenkai-00.woff2')!
const isHan = (cp: number) => (cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3400 && cp <= 0x4dbf) || (cp >= 0xf900 && cp <= 0xfaff)

/** 模拟浏览器：一个字符会命中哪些包（按 unicode-range 匹配） */
function hitChunks(cp: number): string[] {
  return chunkSets.filter((c) => c.cps.has(cp)).map((c) => c.file)
}

describe('霞鹜文楷两级分层（首屏 00 包）', () => {
  it('00 包覆盖 zh-CN.ts 里的全部汉字', () => {
    const han = [...new Set([...ZH_LOCALE].map((ch) => ch.codePointAt(0)!))].filter(isHan)
    expect(han.length).toBeGreaterThan(500) // 中文文案不可能退化成几十个字
    const uncovered = han.filter((cp) => !tier0.cps.has(cp))
    expect(uncovered.map((cp) => String.fromCodePoint(cp)).join('')).toBe('')
  })

  it('只渲染 zh-CN.ts 文案时命中且仅命中 00 包', () => {
    const cps = new Set([...ZH_LOCALE].map((ch) => ch.codePointAt(0)!))
    const hits = new Set<string>()
    for (const cp of cps) for (const file of hitChunks(cp)) hits.add(file)
    expect([...hits]).toEqual(['lxgw-wenkai-00.woff2'])
  })

  it('00 包含 ASCII 可见字符与中文标点（符号层不许被误删）', () => {
    for (const cp of [0x20, 0x41, 0x61, 0x30, 0x7e /* ASCII 可见区 */, 0x3001, 0x3002, 0xff0c, 0x2014, 0x2026]) {
      expect(tier0.cps.has(cp), 'U+' + cp.toString(16).toUpperCase()).toBe(true)
    }
  })

  it('7 包声明集合 == _unicodes.txt，零丢零叠', () => {
    const declared = new Set([...read('_unicodes.txt').matchAll(/U\+([0-9A-F]{4,5})/g)].map((m) => parseInt(m[1], 16)))
    expect(declared.size).toBe(coverage.declaredTotal)
    const seen = new Map<number, string>()
    for (const chunk of chunkSets) {
      for (const cp of chunk.cps) {
        expect(seen.has(cp), '码位重叠 U+' + cp.toString(16)).toBe(false)
        seen.set(cp, chunk.file)
      }
    }
    const missing = [...declared].filter((cp) => !seen.has(cp))
    const extra = [...seen.keys()].filter((cp) => !declared.has(cp))
    expect({ missing, extra }).toEqual({ missing: [], extra: [] })
  })

  it('font.css 的 unicode-range 与 coverage.json 逐包一致（产物与清单不许漂移）', () => {
    const css = read('font.css')
    const blocks = [...css.matchAll(/@font-face \{([\s\S]*?)\n\}/g)].map((m) => m[1])
    expect(blocks.length).toBe(coverage.chunks.length)
    for (const [i, block] of blocks.entries()) {
      const file = /url\('\.\/([^']+)'\)/.exec(block)?.[1]
      const ranges = /unicode-range: ([^;]+);/.exec(block)?.[1]
      expect(file).toBe(coverage.chunks[i].file)
      expect(expand(ranges!)).toEqual(chunkSets[i].cps)
    }
  })

  it('@font-face 声明口径不变（family/weight/style/display 四件套）', () => {
    const css = read('font.css')
    const faces = css.match(/@font-face \{[\s\S]*?\n\}/g) ?? []
    expect(faces.length).toBeGreaterThan(0)
    for (const face of faces) {
      expect(face).toContain("font-family: 'LXGW WenKai';")
      expect(face).toContain('font-weight: 400;')
      expect(face).toContain('font-style: normal;')
      expect(face).toContain('font-display: swap;')
    }
  })
})
