// 手机宽度下同意勾选文字必须可换行。
// happy-dom 不应用 scoped CSS、量不到布局，故按源码证据锁住（同 ComplianceNote.visual.test.ts 口径）。
// 回归背景（2026-12-08 深调）：Element Plus 的 .el-checkbox / .el-checkbox__label 默认 nowrap，
// 下单页两条长同意句被卡片裁掉——en 条款同意单行 520px，375px 视口卡片只有 358px，合规文字不可读。
import { describe, it, expect } from 'vitest'
import stepOneSrc from '../StepOneConsent.vue?raw'
import detailSrc from '../DetailStep.vue?raw'

/** 取 CSS 规则块正文（`选择器 {` 到其后第一个 `}`） */
function cssRule(src: string, selector: string) {
  const start = src.indexOf(`${selector} {`)
  expect(start, `未找到选择器 ${selector}`).toBeGreaterThanOrEqual(0)
  return src.slice(start, src.indexOf('}', start))
}

const CASES = [
  { name: 'StepOneConsent 条款/18+ 同意', src: stepOneSrc, sel: '.consent-adult-check' },
  { name: 'DetailStep 参考图出境同意', src: detailSrc, sel: '.ref-consent-check' }
] as const

describe('同意勾选在窄屏可换行（不被 nowrap 裁切）', () => {
  for (const c of CASES) {
    it(`${c.name}：勾选框根与 label 都放开 white-space`, () => {
      expect(cssRule(c.src, c.sel)).toContain('white-space: normal')
      expect(cssRule(c.src, `${c.sel} :deep(.el-checkbox__label)`)).toContain('white-space: normal')
    })
  }
})
