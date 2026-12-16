// 直接访问、重挂和浏览历史均不可影响显式目录目的地。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import zhCN from '../../../locales/zh-CN'
import { rememberLeave, rememberList } from '../../../utils/navMemory'

const back = vi.hoisted(() => vi.fn())

import ArtistBackToDirectory from '../ArtistBackToDirectory.vue'

const i18n = createI18n({ legacy: false, locale: 'zh-CN', fallbackLocale: 'zh-CN', messages: { 'zh-CN': zhCN } })

function mountBack(subdomain = 'mobai') {
  return mount(ArtistBackToDirectory, { props: { subdomain }, global: {
    plugins: [i18n],
    stubs: { RouterLink: { props: ['to'], template: '<a :href="to" @click.prevent><slot /></a>' } }
  } })
}

beforeEach(() => {
  back.mockClear()
  window.sessionStorage.clear()
  // 无论上一条是什么，均不得盲退。
  vi.spyOn(window.history, 'back').mockImplementation(back)
})

describe('显示条件', () => {
  it('从列表点进来（rememberLeave 打过标记）→ 显示', async () => {
    rememberLeave('mobai')
    const w = mountBack('mobai')
    await flushPromises()
    expect(w.find('.back-fab').exists()).toBe(true)
  })

  it('直接开画师页（无标记）→ 显示逛逛，不给假的「返回列表」', async () => {
    const w = mountBack('mobai')
    await flushPromises()
    expect(w.get('.back-fab').attributes('href')).toBe('/artists')
    expect(w.get('.back-fab').text()).toBe(zhCN.showcaseNav.browse)
  })

  it('标记是别的画师 → 显示逛逛', async () => {
    rememberLeave('other')
    const w = mountBack('mobai')
    await flushPromises()
    expect(w.get('.back-fab').attributes('href')).toBe('/artists')
    expect(w.get('.back-fab').text()).toBe(zhCN.showcaseNav.browse)
  })

  it('标记一次性：重挂后入口仍在，文案恢复逛逛', async () => {
    rememberLeave('mobai')
    const first = mountBack('mobai')
    await flushPromises()
    expect(first.find('.back-fab').exists()).toBe(true)
    first.unmount()
    const second = mountBack('mobai')
    await flushPromises()
    expect(second.get('.back-fab').attributes('href')).toBe('/artists')
    expect(second.get('.back-fab').text()).toBe(zhCN.showcaseNav.browse)
  })
})

describe('点击行为', () => {
  it('上一条是列表，仍显式回目录', async () => {
    window.history.replaceState({ back: '/artists', current: '/artist/mobai', forward: null }, '')
    rememberLeave('mobai')
    const w = mountBack()
    await flushPromises()
    await w.get('.back-fab').trigger('click')
    expect(back).not.toHaveBeenCalled()
    expect(w.get('.back-fab').attributes('href')).toBe('/artists')
    expect(w.get('.back-fab').text()).toBe(zhCN.artists.backToList)
  })

  it('没有可退条目 → 退回 lastList 记的筛选及预览', async () => {
    window.history.replaceState({ back: null }, '')
    rememberLeave('mobai')
    rememberList('/artists?q=墨&status=open#peek=mobai')
    const w = mountBack()
    await flushPromises()
    await w.get('.back-fab').trigger('click')
    expect(back).not.toHaveBeenCalled()
    expect(w.get('.back-fab').attributes('href')).toBe('/artists?q=墨&status=open#peek=mobai')
  })

  it('连 lastList 都没有 → 回 /artists 默认页', async () => {
    window.history.replaceState({ back: null }, '')
    rememberLeave('mobai')
    const w = mountBack()
    await flushPromises()
    await w.get('.back-fab').trigger('click')
    expect(w.get('.back-fab').attributes('href')).toBe('/artists')
    expect(back).not.toHaveBeenCalled()
  })

  it('上一条是私密页时忽略历史，重挂仍保留目录上下文', async () => {
    window.history.replaceState({ back: '/delivery' }, '')
    rememberList('/artists?q=ink#peek=mobai')
    const w = mountBack()
    await w.get('.back-fab').trigger('click')
    expect(back).not.toHaveBeenCalled()
    expect(w.get('.back-fab').attributes('href')).toBe('/artists?q=ink#peek=mobai')
  })
})
