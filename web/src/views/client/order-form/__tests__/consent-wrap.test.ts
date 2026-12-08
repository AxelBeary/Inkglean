// 手机宽度下同意勾选文字必须可换行，且勾选框高度随内容撑开。
// happy-dom 不应用 scoped CSS、量不到布局，故按源码证据锁住（同 ComplianceNote.visual.test.ts 口径）。
// 回归背景（2026-12-08 深调）：Element Plus 的 .el-checkbox / .el-checkbox__label 默认 nowrap，
// 下单页两条长同意句被卡片裁掉——en 条款同意单行 520px，375px 视口卡片只有 358px，合规文字不可读。
// PR146 审计 M1：.el-checkbox 另有固定 height: 32px，只放开换行会让多行文字竖向溢出、压到下方夹注，
// 故根规则还须 height: auto。
// 判定按「同一 <style> 内所有同名选择器规则、后者覆盖前者」取最终值：末尾再追加一条 nowrap 也能抓到。
import { describe, it, expect } from 'vitest'
import stepOneSrc from '../StepOneConsent.vue?raw'
import detailSrc from '../DetailStep.vue?raw'

/** 取 <style> 区内某选择器的最终声明值（所有同名规则按源码顺序层叠，后者覆盖前者；!important 优先） */
function finalDecl(src: string, selector: string, prop: string): string | undefined {
  const styles = [...src.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n')
  const css = styles.replace(/\/\*[\s\S]*?\*\//g, '')
  let value: string | undefined
  let important = false
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = m[1].split(',').map(s => s.trim().replace(/\s+/g, ' '))
    if (!selectors.includes(selector)) continue
    for (const decl of m[2].split(';')) {
      const idx = decl.indexOf(':')
      if (idx < 0 || decl.slice(0, idx).trim() !== prop) continue
      const raw = decl.slice(idx + 1).trim()
      const imp = /!important$/.test(raw)
      if (important && !imp) continue
      value = raw.replace(/\s*!important$/, '')
      important = imp
    }
  }
  return value
}

const CASES = [
  { name: 'StepOneConsent 条款/18+ 同意', src: stepOneSrc, sel: '.consent-adult-check' },
  { name: 'DetailStep 参考图出境同意', src: detailSrc, sel: '.ref-consent-check' }
] as const

describe('同意勾选在窄屏可换行（不被 nowrap 裁切、不被固定高度挤出重叠）', () => {
  for (const c of CASES) {
    it(`${c.name}：勾选框根与 label 最终 white-space 为 normal，根高度随内容`, () => {
      expect(finalDecl(c.src, c.sel, 'white-space')).toBe('normal')
      expect(finalDecl(c.src, c.sel, 'height')).toBe('auto')
      expect(finalDecl(c.src, `${c.sel} :deep(.el-checkbox__label)`, 'white-space')).toBe('normal')
    })
  }

  it('判定器自检：末尾追加的同名 nowrap 规则会覆盖前面的 normal', () => {
    const src = '<style scoped>\n.a { white-space: normal; }\n.b { color: red; }\n.a { white-space: nowrap; }\n</style>'
    expect(finalDecl(src, '.a', 'white-space')).toBe('nowrap')
  })
})
