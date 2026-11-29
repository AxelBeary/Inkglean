// 门户双主题 token 层：机械断言（B2 / t-mwzxgnvm-o3sbix）
//
// 存在的唯一理由：**三份 AI 原型的暗色模式全是空的**
// （v3 有 751 行 CSS、两套主题、季节皮肤，html.dark 一次都没出现）。
// 光靠人眼看不出来，所以把「两套给全」和「暗色四件事」变成机械断言。
//
// 为什么住 web/scripts/__tests__：需要 node:fs 读 css 原文，
// 而 src/ 的 tsconfig 只挂 vite/client 类型（不加 node types，避免把 node 全局带进浏览器代码）。
// 与 check-i18n.test.ts 同一归口，vitest include 也已覆盖本目录。
import { describe, it, expect } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

// 路径口径：npm scripts 的 cwd = web/（与 check-i18n.ts 同一套）。
// 先断言文件存在——路径漂移时要响，不能静默读到空串然后全绿。
const CSS_PATH = join(process.cwd(), 'src/styles/portal-tokens.css')
if (!existsSync(CSS_PATH)) {
  throw new Error('portal-tokens.css 不存在，测试路径口径已漂移：' + CSS_PATH)
}
// 统一换行再断言：本文件用 NL(LF) 拼多行片段做 contains 断言，而 .gitattributes 只有
// `* text=auto`（没有 *.css 规则）→ Windows checkout 得到 CRLF、Linux/CI 得到 LF。
// 不归一化的话，同一份提交会在 Linux CI 绿、在 Windows 本地红（实测：master 上
// accept.ps1 的 web vitest 因此整道判红，而 CI 七 job 全绿）。
// 归一化只影响本测试的读入视图，不改磁盘文件、不放松任何断言。
const portalCss = readFileSync(CSS_PATH, 'utf8').replace(/\r\n/g, '\n')

const NL = String.fromCharCode(10)
const CR = String.fromCharCode(13)

/**
 * 去注释副本：**所有结构性断言都跑在它上面**。
 * 原文里有大量「⛔ 禁止 flex-grow」「不碰 --pal-*」这类讲解性注释，
 * 直接断言原文会把「注释里提到的禁用词」当成违规（假红）。
 */
const code = portalCss.replace(/\/\*[\s\S]*?\*\//g, '')

/** 取出某个选择器块的花括号正文（本文件的选择器没有嵌套规则，简单配对够用） */
function blockOf(css: string, selector: string): string {
  const start = css.indexOf(selector + ' {')
  if (start < 0) throw new Error('找不到选择器 ' + selector)
  let depth = 1
  let i = css.indexOf('{', start) + 1
  const from = i
  while (i < css.length && depth > 0) {
    if (css[i] === '{') depth++
    else if (css[i] === '}') depth--
    i++
  }
  return css.slice(from, i - 1)
}

/** 按声明语句劈开取某个自定义属性的值；没有则 null */
function valueOf(block: string, name: string): string | null {
  for (const raw of block.replaceAll(CR, '').split(';')) {
    const decl = raw.trim()
    if (decl.startsWith(name + ':')) return decl.slice(name.length + 1).trim()
  }
  return null
}

/** 该块里声明过（且有值）的自定义属性名集合 */
function declaredVars(block: string): Set<string> {
  const names = new Set<string>()
  for (const raw of block.replaceAll(CR, '').split(';')) {
    const decl = raw.trim()
    const colon = decl.indexOf(':')
    if (colon > 2 && decl.startsWith('--')) names.add(decl.slice(0, colon).trim())
  }
  return names
}

const lightBlock = blockOf(code, 'html[data-portal]')
const darkBlock = blockOf(code, 'html.dark[data-portal]')

/** 亮色块声明的全部 token —— 暗色块必须逐个覆盖 */
const LIGHT_VARS = [...declaredVars(lightBlock)].sort()

// 亮色有、暗色允许不重复的：目前为空。
// 加条目必须在这里写清理由，否则「两套给全」的门就自己开了。
const DARK_OPTIONAL: string[] = []

describe('portal-tokens.css：亮/暗两套值给全', () => {
  it('亮色块声明了门户全部四组 token（纸/墨/下滑/状态/接缝）', () => {
    const need = [
      '--paper', '--paper2', '--ink', '--ink-soft', '--line', '--seal', '--seal-soft',
      '--grain-color', '--grain-opacity', '--grain-blend',
      '--night', '--night2', '--on-night', '--on-night-dim', '--jade', '--jade-lite',
      '--hub-bg', '--hub-card', '--hub-line', '--hub-art1', '--hub-art2', '--hub-art3', '--hub-art-ink',
      '--st-open', '--st-full', '--st-break', '--st-hidden',
      '--seam', '--seam-skew', '--seam-dur', '--seam-ease', '--seam-hair'
    ]
    const declared = declaredVars(lightBlock)
    const missing = need.filter((n) => !declared.has(n))
    expect(missing, '亮色块缺少：' + missing.join(', ')).toEqual([])
  })

  it('暗色块与亮色块逐个对齐（漏一个 = 暗色那项没做，会静默回落成亮色值）', () => {
    const declared = declaredVars(darkBlock)
    const missing = LIGHT_VARS.filter((n) => !declared.has(n) && !DARK_OPTIONAL.includes(n))
    expect(missing, '暗色块缺少：' + missing.join(', ')).toEqual([])
  })

  it('作用域是新的 data-portal；不写进 :root、不碰 --pal- 与后台作用域', () => {
    expect(code).not.toContain(':root {')
    expect(code).not.toContain(':root,')
    expect(code).not.toContain('--pal-')
    expect(code).not.toContain('data-artist-theme')
    expect(code).toContain('html[data-portal] {')
    expect(code).toContain('html.dark[data-portal] {')
  })
})

describe('暗色四件事：逐条机械化', () => {
  it('(a) 纸噪点：亮 multiply + 黑颜料 → 暗 soft-light + 白颜料（否则整片发脏）', () => {
    expect(valueOf(lightBlock, '--grain-blend')).toBe('multiply')
    expect(valueOf(darkBlock, '--grain-blend')).toBe('soft-light')
    expect(valueOf(lightBlock, '--grain-color')).toBe('#000')
    expect(valueOf(darkBlock, '--grain-color')).toBe('#fff')
  })

  it('(b) 两栏靠色温（不是明度）：纸侧暖褐 / 墨侧冷青 / 明度接近 / 暗色有发丝光', () => {
    const rgb = (hex: string): number[] => {
      const h = hex.slice(1)
      return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16))
    }
    const lum = (hex: string): number => {
      const [r, g, b] = rgb(hex).map((v) => v / 255)
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const paper = valueOf(darkBlock, '--paper') as string
    const night = valueOf(darkBlock, '--night') as string
    expect(paper).toMatch(/^#[0-9a-fA-F]{6}$/)
    expect(night).toMatch(/^#[0-9a-fA-F]{6}$/)
    const pr = rgb(paper)[0]
    const pb = rgb(paper)[2]
    const nr = rgb(night)[0]
    const nb = rgb(night)[2]
    expect(pr, '纸侧应偏暖（R > B）').toBeGreaterThan(pb)
    expect(nb, '墨侧应偏冷（B > R）').toBeGreaterThan(nr)
    // 明度接近才说明「不是靠明度区分的」——两边已拉开时这条断言就失去意义
    expect(Math.abs(lum(paper) - lum(night)), '暗色两栏明度应接近').toBeLessThan(0.09)
    // 发丝光：亮 transparent（不画），暗确有一道半透明白
    expect(valueOf(lightBlock, '--seam-hair')).toBe('transparent')
    expect(valueOf(darkBlock, '--seam-hair')).toContain('rgba(255, 255, 255')

    // 并且必须真的画得出来：发丝光层不能靠 box-shadow（clip-path 会连阴影一起裁掉，
    // 2026-11-29 像素实测坐实——只写声明就是「有 token、无渲染」）
    expect(code).toContain('.portal-seam-hair')

    expect(code).not.toContain('box-shadow: 1px 0 0 var(--seam-hair)')
  })

  it('(c) 作品占位：亮米黄三档 → 暗暖灰三档，三档真的分得开且都偏暖', () => {
    const trio = (block: string): string[] =>
      ['--hub-art1', '--hub-art2', '--hub-art3'].map((n) => valueOf(block, n) as string)
    const light = trio(lightBlock)
    const dark = trio(darkBlock)
    for (const hex of [...light, ...dark]) expect(hex).toMatch(/^#[0-9a-fA-F]{6}$/)
    expect(new Set(dark).size, '暗色三档不能糊成一档').toBe(3)
    for (const hex of dark) {
      const h = hex.toLowerCase().slice(1)
      const r = parseInt(h.slice(0, 2), 16)
      const g = parseInt(h.slice(2, 4), 16)
      const b = parseInt(h.slice(4, 6), 16)
      expect(r, hex + ' 应偏暖（R ≥ G）').toBeGreaterThanOrEqual(g)
      expect(g, hex + ' 应偏暖（G ≥ B）').toBeGreaterThanOrEqual(b)
    }
    expect(dark).not.toEqual(light)
  })

  it('(d) 状态色只引用 theme.css 既有变量，不新造色值（亮暗同源引用）', () => {
    const allowed = ['var(--color-success)', 'var(--color-warning)', 'var(--color-info)', 'var(--text-muted)']
    for (const n of ['--st-open', '--st-full', '--st-break', '--st-hidden']) {
      const dark = valueOf(darkBlock, n)
      const light = valueOf(lightBlock, n)
      expect(dark, '暗色块缺 ' + n).not.toBeNull()
      expect(allowed, n + ' 必须引用 theme.css 既有变量，实际是 ' + String(dark)).toContain(dark)
      expect(light, '亮色块应与暗色同源引用 ' + n).toBe(dark)
    }
  })
})

describe('接缝位移：clip-path + @property，零布局重排', () => {
  it('注册了 @property --seam（未注册的自定义属性不插值，位移会瞬移）', () => {
    expect(code).toContain('@property --seam')
    expect(code).toContain("syntax: '<percentage>'")
    expect(code).toContain('inherits: true')
  })

  it('只改 clip-path 的 --seam，不用 flex-grow / width 做分屏动画', () => {
    expect(code).toContain('transition: --seam')
    expect(code).toContain('clip-path: polygon(')
    expect(code).not.toContain('flex-grow')
    const transitionLines = code
      .replaceAll(CR, '')
      .split('\n')
      .filter((l: string) => l.includes('transition:'))
    expect(transitionLines.length).toBeGreaterThan(0)
    for (const l of transitionLines) expect(l).not.toContain('width')
  })

  it('prefers-reduced-motion 下接缝时长归零（后台减少动效开关同口径）', () => {
    const at = code.indexOf('@media (prefers-reduced-motion: reduce)')
    expect(at, '缺少 prefers-reduced-motion 块').toBeGreaterThan(-1)
    expect(code.slice(at, at + 400)).toContain('--seam-dur: 0s')
    expect(code).toContain('html[data-portal][data-reduce-motion]')
  })
})

describe('季节皮肤：只留接口不填内容', () => {
  it('留了 data-season 覆盖位与「亮暗必须成对」的写法注释', () => {
    expect(portalCss).toContain('data-season')
    expect(portalCss).toContain("html.dark[data-season='spring'][data-portal]")
  })

  it('没有任何具体的季节覆盖规则（只允许注释态形状示例）', () => {
    expect(code).not.toContain('[data-season=')
  })
})

describe('B5 合流：15 个 --portal-* 消费键 + 两个旧名别名', () => {
  // B5（全部画师页）的 15 个组件只认这些键。实测出处：hp-b5 侧
  // grep -o 'var(--portal-*' 逐个计数，15 个全部 > 0。
  const B5_KEYS = [
    '--portal-bg', '--portal-line', '--portal-line-strong', '--portal-r-card',
    '--portal-r-ctl', '--portal-r-pill', '--portal-seal', '--portal-shadow-card',
    '--portal-shadow-pop', '--portal-st-break', '--portal-st-full', '--portal-st-open',
    '--portal-surface', '--portal-text', '--portal-text-dim'
  ]

  it('15 个键在亮/暗两个块里都有值（少一个 = 状态点变透明/圆角归零/抽屉没阴影）', () => {
    for (const block of [lightBlock, darkBlock]) {
      const declared = declaredVars(block)
      const missing = B5_KEYS.filter((k) => !declared.has(k))
      expect(missing, '缺：' + missing.join(', ')).toEqual([])
      for (const k of B5_KEYS) expect(valueOf(block, k), k).toBeTruthy()
    }
  })

  it('--r-card / --r-pill 旧名别名两套都在（LandingStatePanel.vue:42/:64 直接读）', () => {
    // ⚠ 这四条断言是「测不出来的视觉退化」的唯一防线：
    // B5 那 76 例单测即使这两个别名消失也全绿，只有人眼能看出圆角变直角。
    for (const block of [lightBlock, darkBlock]) {
      expect(valueOf(block, '--r-card')).toBe('var(--portal-r-card)')
      expect(valueOf(block, '--r-pill')).toBe('var(--portal-r-pill)')
    }
  })

  it('两个作用域同时生效：.portal-scope 与 html[data-portal]（含各自的暗色形态）', () => {
    // 精确到「块开头」：只 contain 会在删掉亮色选择器时被暗色块里的同名串蒙混过去
    // （M8 变异实测：删掉 .portal-scope, 后旧断言仍绿）。
    expect(code).toContain(['.portal-scope,', 'html[data-portal] {'].join(NL))
    expect(code).toContain(['html.dark .portal-scope,', 'html.dark[data-portal] {'].join(NL))
  })

  it('B5 键全部是 var() 映射，不新造色值', () => {
    for (const block of [lightBlock, darkBlock]) {
      for (const k of B5_KEYS) {
        const v = valueOf(block, k) as string
        // 允许：var(...) 引用，或纯长度/数值（--portal-r-* 是 12px/8px/999px）
        const ok = v.startsWith('var(') || /^[0-9.]+px$/.test(v)
        expect(ok, k + ' = ' + v + ' 既不是 var() 也不是纯长度').toBe(true)
      }
    }
  })

  it('不收录 B5 那 3 个用量为 0 的 -soft 变体', () => {
    expect(code).not.toContain('--portal-st-open-soft')
    expect(code).not.toContain('--portal-st-full-soft')
    expect(code).not.toContain('--portal-st-break-soft')
  })
})

describe('接缝视图的内容列锁宽（英文长标题不被切断）', () => {
  const VUE_PATH = join(process.cwd(), 'src/views/portal/PortalPreview.vue')
  const vuesrc = existsSync(VUE_PATH) ? readFileSync(VUE_PATH, 'utf8') : ''

  it('两栏内容列都有宽度上限，且真的挂到 38vw（接缝最大行程 62%）', () => {
    expect(vuesrc, '找不到走查页 PortalPreview.vue').toBeTruthy()
    expect(vuesrc).toContain('.pp-paper > * { max-width')
    expect(vuesrc).toContain('.pp-night-copy > * { max-width')
    // 上限必须真的跟 38vw 挂钩，写成 100% 等于没锁（英文长标题就会被 clip-path 切断）
    expect(vuesrc).toMatch(/38vw/)
  })

  it('接缝只用 clip-path 裁剪，内容列宽度不随 --seam 变化（零重排）', () => {
    const start = vuesrc.indexOf('.pp-paper {')
    const paperRule = vuesrc.slice(start, vuesrc.indexOf('}', start))
    expect(paperRule).toContain('clip-path')
    expect(paperRule).not.toContain('width:')
  })
})
