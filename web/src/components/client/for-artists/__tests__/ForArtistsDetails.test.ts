// /for-artists「这些小事，也替你想到了」陈列段（2026-12-08 P4）
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import zhCN from '../../../../locales/zh-CN'
import en from '../../../../locales/en'
import ForArtistsDetails from '../ForArtistsDetails.vue'

function mountIn(locale: 'zh-CN' | 'en') {
  // 不设 fallback：en 缺键会原样吐出 key，下面的断言能抓到
  const i18n = createI18n({ legacy: false, locale, messages: { 'zh-CN': zhCN, en }, missingWarn: false, fallbackWarn: false })
  return mount(ForArtistsDetails, { global: { plugins: [i18n] } })
}

describe('ForArtistsDetails', () => {
  it('4 组 × 3 条，渲染条数与词条一致；中文无 key 外露', () => {
    const w = mountIn('zh-CN')
    expect(w.findAll('.dt-group')).toHaveLength(4)
    expect(w.findAll('.dt-item')).toHaveLength(12)
    expect(w.text()).not.toContain('forArtists.details')
    expect(w.find('.dt-item strong').text()).toBe(zhCN.forArtists.details.i1t)
  })

  it('英文界面全部为英文（无中文回落、无 key 外露）', () => {
    const w = mountIn('en')
    expect(w.findAll('.dt-item')).toHaveLength(12)
    expect(w.text()).not.toMatch(/[\u4e00-\u9fff]/)
    expect(w.text()).not.toContain('forArtists.details')
  })

  it('中文每条说明 ≤ 28 字（文案约束）', () => {
    const d = zhCN.forArtists.details as Record<string, string>
    for (let n = 1; n <= 12; n += 1) expect([...d[`i${n}d`]].length).toBeLessThanOrEqual(28)
  })
})
