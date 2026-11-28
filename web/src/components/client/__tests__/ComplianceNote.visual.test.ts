// 2026-11-29 合规整改视觉规范（裁决书 U7 / 产品官 §5.3）源码级回归：
// 合规夹注只能是一道「折痕」——12px / --ink3 / 左侧 2px --line / 无底色 / 无圆角 / 无阴影；
// 禁用 --zs 朱砂（印章色）、禁用 el-card / el-alert 容器。
// happy-dom 不应用 scoped CSS，量不到像素，故按源码证据锁住（同 ComplianceFooterLinks.hit 口径）。
import { describe, it, expect } from 'vitest'
import noteSrc from '../ComplianceNote.vue?raw'
import contactSrc from '../../../views/client/order-form/ContactStep.vue?raw'

/** 取 CSS 规则块正文（`选择器 {` 到其后第一个 `}`） */
function cssRule(src: string, selector: string) {
  const start = src.indexOf(`${selector} {`)
  expect(start, `未找到选择器 ${selector}`).toBeGreaterThanOrEqual(0)
  return src.slice(start, src.indexOf('}', start))
}

describe('合规夹注视觉规范（U7）', () => {
  it('.compliance-note 用 12px / --ink3 / 左侧 2px --line，无底色/圆角/阴影', () => {
    const rule = cssRule(noteSrc, '.compliance-note')
    expect(rule).toContain('font-size: 12px')
    expect(rule).toContain('var(--ink3')
    expect(rule).toContain('border-left: 2px solid var(--line')
    expect(rule).toContain('background: none')
    expect(rule).toContain('border-radius: 0')
    expect(rule).toContain('box-shadow: none')
  })

  it('合规夹注不用 --zs 朱砂、不引入 el-card / el-alert（排除源码注释里的自述文字）', () => {
    expect(cssRule(noteSrc, '.compliance-note')).not.toContain('--zs')
    expect(noteSrc).not.toMatch(/<(el-card|el-alert)\b/)
    expect(noteSrc).not.toContain('el-card shadow')
  })
})

describe('最后一步（ContactStep）不再有法务墙', () => {
  it('不再引用橙色 Disclaimer / el-alert，合规文字只走夹注组件', () => {
    // 只看「实际引用」，不看源码注释（注释里会写「已删掉 Disclaimer」这类自述）
    expect(contactSrc).not.toMatch(/import\s+Disclaimer|<Disclaimer/)
    expect(contactSrc).not.toMatch(/<el-alert\b/)
    expect(contactSrc).toContain('ComplianceNote')
    // 第三个勾（服务条款/隐私政策）已前移第 1 步：本屏不再有 termsAgreed 绑定
    expect(contactSrc).not.toContain('termsAgreed')
  })
})
