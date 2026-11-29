// B5 「返回全部画师」：只在从列表点进来时出现（rememberLeave/consumeLeave 契约）
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import zhCN from '../../../locales/zh-CN'
import { rememberLeave, rememberList } from '../../../utils/navMemory'

const back = vi.hoisted(() => vi.fn())

import ArtistBackToDirectory from '../ArtistBackToDirectory.vue'

const i18n = createI18n({ legacy: false, locale: 'zh-CN', fallbackLocale: 'zh-CN', messages: { 'zh-CN': zhCN } })

function mountBack(subdomain = 'mobai') {
  return mount(ArtistBackToDirectory, { props: { subdomain }, global: { plugins: [i18n] } })
}

beforeEach(() => {
  back.mockClear()
  window.sessionStorage.clear()
  // 组件直接调 window.history.back()（与 router.back() 等价，见组件内注释）
  vi.spyOn(window.history, 'back').mockImplementation(back)
})

describe('显示条件', () => {
  it('从列表点进来（rememberLeave 打过标记）→ 显示', async () => {
    rememberLeave('mobai')
    const w = mountBack('mobai')
    await flushPromises()
    expect(w.find('.back-fab').exists()).toBe(true)
  })

  it('直接开画师页（无标记）→ 不显示，不给假的「返回列表」', async () => {
    const w = mountBack('mobai')
    await flushPromises()
    expect(w.find('.back-fab').exists()).toBe(false)
  })

  it('标记是别的画师 → 不显示', async () => {
    rememberLeave('other')
    const w = mountBack('mobai')
    await flushPromises()
    expect(w.find('.back-fab').exists()).toBe(false)
  })

  it('标记一次性：看过一次后重挂不再显示', async () => {
    rememberLeave('mobai')
    const first = mountBack('mobai')
    await flushPromises()
    expect(first.find('.back-fab').exists()).toBe(true)
    first.unmount()
    const second = mountBack('mobai')
    await flushPromises()
    expect(second.find('.back-fab').exists()).toBe(false)
  })
})

describe('点击行为', () => {
  it('有可退条目 → history.back()（列表自己还原滚动与筛选）', async () => {
    // vue-router 把 back/current/forward 写在 history.state 里；本用例模拟「上一条是列表」
    window.history.replaceState({ back: '/artists', current: '/artist/mobai', forward: null }, '')
    rememberLeave('mobai')
    const w = mountBack('mobai')
    await flushPromises()
    await w.find('.back-fab').trigger('click')
    expect(back).toHaveBeenCalledTimes(1)
  })

  it('没有可退条目 → 退回 lastList() 记的那条列表（整页跳转）', async () => {
    // 清掉 history.state 的 back（模拟历史被整理/直接打开）
    window.history.replaceState({ back: null, current: '/artist/mobai', forward: null }, '')
    rememberLeave('mobai')
    rememberList('/artists?q=墨&status=open')
    const assign = vi.fn()
    const orig = window.location
    Object.defineProperty(window, 'location', {
      writable: true,
      configurable: true,
      value: { ...orig, assign }
    })
    const w = mountBack('mobai')
    await flushPromises()
    await w.find('.back-fab').trigger('click')
    expect(back).not.toHaveBeenCalled()
    expect(assign).toHaveBeenCalledWith('/artists?q=墨&status=open')
    Object.defineProperty(window, 'location', { writable: true, configurable: true, value: orig })
  })

  it('连 lastList 都没有 → 回 /artists 默认页', async () => {
    window.history.replaceState({ back: null, current: '/artist/mobai', forward: null }, '')
    rememberLeave('mobai')
    const assign = vi.fn()
    const orig = window.location
    Object.defineProperty(window, 'location', {
      writable: true,
      configurable: true,
      value: { ...orig, assign }
    })
    const w = mountBack('mobai')
    await flushPromises()
    await w.find('.back-fab').trigger('click')
    expect(assign).toHaveBeenCalledWith('/artists')
    Object.defineProperty(window, 'location', { writable: true, configurable: true, value: orig })
  })
})