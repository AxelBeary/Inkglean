// vue-i18n 消息语法把 ASCII `|` 当复数形态分隔符：词条写 `A | B` 而调用方不传 n 时，
// 运行时只渲染 A。2026-12-08 深调实测：delivery.orderInfo（中英）丢画师名、
// forArtists.toolbox.receiptLine2/3（英）各丢后半行。
// 本用例用真实 locale 数据 + 真实 createI18n 渲染锁住用户可见结果（不是只查字符串里有没有 `｜`）。
import { describe, it, expect } from 'vitest'
import { createI18n } from 'vue-i18n'
import en from '../en'
import zhCN from '../zh-CN'

function translator(locale: 'en' | 'zh-CN') {
  return createI18n({ legacy: false, locale, messages: { en, 'zh-CN': zhCN } }).global.t
}

describe('locale 文案不被 vue-i18n 复数分隔符截断', () => {
  it('delivery.orderInfo 中英都保留画师名', () => {
    expect(translator('en')('delivery.orderInfo', { no: 'IG-2026-001', artist: 'Alice' })).toContain('Artist: Alice')
    expect(translator('zh-CN')('delivery.orderInfo', { no: 'IG-2026-001', artist: 'Alice' })).toContain('画师：Alice')
  })

  it('forArtists.toolbox 小票两行英文保留后半段', () => {
    expect(translator('en')('forArtists.toolbox.receiptLine2')).toContain('Order #IG-089')
    expect(translator('en')('forArtists.toolbox.receiptLine3')).toContain('¥504')
  })
})
