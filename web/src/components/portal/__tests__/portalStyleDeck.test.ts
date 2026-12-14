// 首屏右栏画师卡（PortalStyleDeck）· 行为级断言
// 基础交互与降级行为：
//   ① 无数据 → 4 张纯装饰渐变卡，整组对读屏隐藏、不可聚焦（与改造前一致）
//   ② 有代表作 → 前几个槽位变成指向 /artist/:subdomain 的真链接（真图 + 画师名 + 读屏标签）
//   ③ 数据少于 4 → 剩余槽位由渐变卡补齐；多于 4 → 只取前 4（顺序 = 后台编排顺序）
//   ④ 普通左键走 SPA（emit open，阻止整页跳转）；Ctrl/⌘/中键放行给浏览器（新标签页）
//   ⑤ 子域名做 URL 编码（防路径拼接出错）
import { afterEach, describe, it, expect, vi } from 'vitest'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import zhCN from '../../../locales/zh-CN'
import en from '../../../locales/en'
import PortalStyleDeck from '../PortalStyleDeck.vue'
import type { ShowcaseItem } from '../../../api/types'

function i18n() {
  return createI18n({ legacy: false, locale: 'zh-CN', fallbackLocale: 'zh-CN', messages: { en, 'zh-CN': zhCN } })
}

function item(id: number, subdomain: string, name: string): ShowcaseItem {
  return {
    id, subdomain, name, avatar: null, bio: null, status: 'open', customLinks: [], rank: id,
    cover: { id: id * 10, imagePath: `images/${id}/cover.png`, title: null, width: null, height: null }
  }
}

function mountDeck(cards?: ShowcaseItem[]) {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  return mount(PortalStyleDeck, { props: cards ? { cards } : {}, global: { plugins: [i18n()] } })
}

afterEach(() => { vi.unstubAllGlobals() })

describe('PortalStyleDeck · 右栏画师卡', () => {
  it('① 无数据：4 张装饰卡，全部 aria-hidden，没有任何链接', () => {
    const w = mountDeck()
    expect(w.findAll('.style-card')).toHaveLength(4)
    expect(w.findAll('a')).toHaveLength(0)
    for (const card of w.findAll('.style-card')) expect(card.attributes('aria-hidden')).toBe('true')
    expect(w.text()).toContain('厚涂 · 氛围')
  })

  it('② 有代表作：槽位变成画师主页链接，带真图、画师名与读屏标签', () => {
    const w = mountDeck([item(1, 'mobai', '墨白')])
    const link = w.get('a.style-card--link')
    expect(link.attributes('href')).toBe('/artist/mobai')
    expect(link.attributes('aria-label')).toBe('查看墨白的主页')
    expect(link.attributes('aria-hidden')).toBeUndefined()
    expect(link.get('img').attributes('src')).toBe('/uploads/images/1/cover.png')
    // 图是装饰性的（链接本身已有可读名称），alt 置空避免读屏念两遍
    expect(link.get('img').attributes('alt')).toBe('')
    expect(link.text()).toContain('墨白')
  })

  it('③ 少于 4 位由渐变卡补齐；多于 4 位只取前 4，顺序不变', () => {
    const two = mountDeck([item(1, 'a', '甲'), item(2, 'b', '乙')])
    expect(two.findAll('a')).toHaveLength(2)
    expect(two.findAll('[aria-hidden="true"].style-card')).toHaveLength(2)

    const six = mountDeck([1, 2, 3, 4, 5, 6].map(i => item(i, 's' + i, '画师' + i)))
    expect(six.findAll('a').map(a => a.attributes('href'))).toEqual(['/artist/s1', '/artist/s2', '/artist/s3', '/artist/s4'])
  })

  it('④ 普通左键 emit open 并阻止默认跳转；带修饰键放行', async () => {
    const w = mountDeck([item(1, 'mobai', '墨白')])
    const link = w.get('a')

    const plain = new MouseEvent('click', { button: 0, bubbles: true, cancelable: true })
    link.element.dispatchEvent(plain)
    expect(plain.defaultPrevented).toBe(true)
    expect(w.emitted('open')).toEqual([['mobai']])

    const withCtrl = new MouseEvent('click', { button: 0, ctrlKey: true, bubbles: true, cancelable: true })
    link.element.dispatchEvent(withCtrl)
    expect(withCtrl.defaultPrevented).toBe(false)
    expect(w.emitted('open')).toHaveLength(1)
  })

  it('⑤ 子域名做 URL 编码', () => {
    const w = mountDeck([item(1, 'a b/c', '怪名')])
    expect(w.get('a').attributes('href')).toBe('/artist/a%20b%2Fc')
  })

  it('封面失效时仅该槽回退，换图后可恢复', async () => {
    const second = item(2, 'b', '乙')
    const w = mountDeck([item(1, 'a', '甲'), second])
    await w.get('.sc-1 img').trigger('error')
    expect(w.get('.sc-1').attributes('aria-hidden')).toBe('true')
    expect(w.get('.sc-1').find('img').exists()).toBe(false)
    expect(w.get('a.sc-2').text()).toContain('乙')
    await w.setProps({ cards: [item(3, 'c', '丙'), second] })
    expect(w.get('a.sc-1 img').attributes('src')).toBe('/uploads/images/3/cover.png')
  })

  it('矮屏或窄屏不生成链接和原图，窗口变大时恢复', async () => {
    const media = Object.assign(new EventTarget(), { matches: false })
    vi.stubGlobal('matchMedia', () => media)
    const w = mount(PortalStyleDeck, { props: { cards: [item(1, 'a', '甲')] }, global: { plugins: [i18n()] } })
    expect(w.find('a, img').exists()).toBe(false)
    media.matches = true
    media.dispatchEvent(new Event('change'))
    await nextTick()
    expect(w.get('a').attributes('href')).toBe('/artist/a')
    w.unmount()
  })
})
