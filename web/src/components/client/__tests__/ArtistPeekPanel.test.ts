// B5 预览面板：四条关闭路径里属于组件本体的三条（Esc / 点遮罩 / 关闭键），
// 加上焦点管理（打开进面板、关闭归还触发元素、Tab 不逃逸）与内容契约。
// 第四条（浏览器后退）由 ArtistDirectory 的历史记录负责，在 ArtistDirectory.test.ts 里锁。
import { describe, it, expect, afterEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import zhCN from '../../../locales/zh-CN'
import en from '../../../locales/en'
import ArtistPeekPanel from '../ArtistPeekPanel.vue'
import type { ArtistListItem } from '../../../api/types'

function realI18n(locale: 'zh-CN' | 'en' = 'zh-CN') {
  return createI18n({ legacy: false, locale, fallbackLocale: 'zh-CN', messages: { 'zh-CN': zhCN, en } })
}

const ARTIST: ArtistListItem = {
  id: 1,
  name: '墨白',
  subdomain: 'mobai',
  avatar: null,
  bio: '厚涂冷色，古风为主',
  status: 'open',
  customLinks: []
}

function mountPeek(artworks: Array<{ id: number; image_path: string }> = []) {
  return mount(ArtistPeekPanel, {
    props: { artist: ARTIST, artworks },
    global: { plugins: [realI18n()] },
    attachTo: document.body
  })
}

afterEach(() => {
  document.body.innerHTML = ''
  document.documentElement.lang = ''
  vi.restoreAllMocks()
})

describe('四条关闭路径（组件侧三条）', () => {
  it('Esc 关闭', async () => {
    const w = mountPeek()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(w.emitted('close')).toHaveLength(1)
    w.unmount()
  })

  it('点遮罩关闭', async () => {
    const w = mountPeek()
    await w.find('.peek-scrim').trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
    w.unmount()
  })

  it('点关闭键关闭', async () => {
    const w = mountPeek()
    await w.find('.peek-close').trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
    w.unmount()
  })
})

describe('焦点管理', () => {
  it('自动进入与归还焦点均不移动已还原的目录滚动', async () => {
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    const w = mountPeek()
    await w.vm.$nextTick()
    expect(document.activeElement).toBe(w.get('.peek-close').element)
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true })
    w.unmount()
    expect(document.activeElement).toBe(opener)
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true })
  })
  it('打开时焦点进入面板（落在关闭键上）', async () => {
    const w = mountPeek()
    await w.vm.$nextTick()
    await new Promise((r) => setTimeout(r, 0))
    expect(document.activeElement).toBe(w.find('.peek-close').element)
    w.unmount()
  })

  it('关闭（卸载）时焦点归还给打开前的元素', async () => {
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()
    const w = mountPeek()
    await w.vm.$nextTick()
    await new Promise((r) => setTimeout(r, 0))
    expect(document.activeElement).not.toBe(opener)
    w.unmount()
    expect(document.activeElement).toBe(opener)
  })

  it('Tab 在末位时回到首位（循环不逃逸）', async () => {
    const w = mountPeek()
    await w.vm.$nextTick()
    const focusables = w.findAll('a[href], button:not([disabled])')
    const last = focusables[focusables.length - 1].element as HTMLElement
    last.focus()
    const ev = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true })
    document.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(w.find('.peek-close').element)
    w.unmount()
  })

  it('打开时锁住页面滚动，关闭后恢复原值', async () => {
    document.documentElement.style.overflow = 'auto'
    const w = mountPeek()
    await w.vm.$nextTick()
    expect(document.documentElement.style.overflow).toBe('hidden')
    w.unmount()
    expect(document.documentElement.style.overflow).toBe('auto')
  })
})

describe('内容契约', () => {
  it('渲染名字 / @subdomain / bio / 状态抬眼', () => {
    const w = mountPeek()
    expect(w.find('.peek-name').text()).toBe('墨白')
    expect(w.find('.peek-slug').text()).toBe('@mobai')
    expect(w.find('.peek-bio').text()).toBe('厚涂冷色，古风为主')
    expect(w.find('.peek-eyebrow').text()).toContain(zhCN.common.status.open)
    w.unmount()
  })

  it('没有 bio 时给「还没有写简介」，不留空行', () => {
    const w = mount(ArtistPeekPanel, {
      props: { artist: { ...ARTIST, bio: null }, artworks: [] },
      global: { plugins: [realI18n()] }
    })
    expect(w.find('.peek-bio').text()).toBe(zhCN.landing.noBio)
    w.unmount()
  })

  it('作品最多 3 张；没有作品时给一句提示（不留空区块）', () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ id: i + 1, image_path: `a/${i}.png` }))
    const w = mount(ArtistPeekPanel, {
      props: { artist: ARTIST, artworks: many.slice(0, 3) },
      global: { plugins: [realI18n()] }
    })
    expect(w.findAll('.peek-work')).toHaveLength(3)
    w.unmount()

    const empty = mount(ArtistPeekPanel, {
      props: { artist: ARTIST, artworks: [] },
      global: { plugins: [realI18n()] }
    })
    expect(empty.find('.peek-works').exists()).toBe(false)
    expect(empty.text()).toContain(zhCN.artists.peekNoWorks)
    empty.unmount()
  })

  it('「前往主页」把 subdomain 抛给父级（父级负责 rememberLeave + push）', async () => {
    const w = mountPeek()
    await w.find('.peek-go').trigger('click')
    expect(w.emitted('go')?.[0]).toEqual(['mobai'])
    w.unmount()
  })

  it('对话框语义：role=dialog + aria-modal + 有可读标题', () => {
    const w = mountPeek()
    const root = w.find('.peek-root')
    expect(root.attributes('role')).toBe('dialog')
    expect(root.attributes('aria-modal')).toBe('true')
    expect(w.find('.peek-name').attributes('id')).toBe(root.attributes('aria-labelledby'))
    w.unmount()
  })

  it('en 下状态词条取英文', () => {
    const w = mount(ArtistPeekPanel, {
      props: { artist: ARTIST, artworks: [] },
      global: { plugins: [realI18n('en')] }
    })
    expect(w.find('.peek-eyebrow').text()).toContain(en.common.status.open)
    w.unmount()
  })

  it('W3-2：有价目概览、须知摘要与公告时正确展示，且无数据时优雅省略不臆造', () => {
    const richArtist: ArtistListItem = {
      ...ARTIST,
      announcement: '1月档期已开',
      priceSummary: { minPrice: 180, maxPrice: 520, styleNames: ['厚涂古风', '日系水彩'], sizeCount: 3 },
      noticeSummary: '草图免费修改 2 次，买断 ×2。'
    }
    const w = mount(ArtistPeekPanel, {
      props: { artist: richArtist, artworks: [] },
      global: { plugins: [realI18n('zh-CN')] }
    })
    expect(w.find('.peek-announcement-text').text()).toBe('1月档期已开')
    expect(w.find('.peek-price-range').text()).toBe('¥180 – ¥520')
    expect(w.find('.peek-price-count').text()).toBe('共 3 个公开档位')
    expect(w.findAll('.peek-style-tag').map((el) => el.text())).toEqual(['厚涂古风', '日系水彩'])
    expect(w.find('.peek-notice').text()).toBe('草图免费修改 2 次，买断 ×2。')
    expect(w.find('.peek-hint--foot').text()).toBe(zhCN.artists.peekMoreDetails)
    w.unmount()

    const minimal = mount(ArtistPeekPanel, {
      props: { artist: { ...ARTIST, priceSummary: null, noticeSummary: null, announcement: null }, artworks: [] },
      global: { plugins: [realI18n('zh-CN')] }
    })
    expect(minimal.find('.peek-announcement').exists()).toBe(false)
    expect(minimal.find('.peek-price-card').exists()).toBe(false)
    expect(minimal.find('.peek-notice').exists()).toBe(false)
    expect(minimal.find('.peek-hint--foot').text()).toBe(zhCN.artists.peekMoreOnPage)
    minimal.unmount()
  })

  it('W3-2：单一价格不显示区间破折号，且打开状态下切换语言实时同步货币符号', async () => {
    document.documentElement.lang = 'zh-CN'
    const i18n = realI18n('zh-CN')
    const singlePrice: ArtistListItem = {
      ...ARTIST,
      priceSummary: { minPrice: 260, maxPrice: 260, styleNames: ['Flat color'], sizeCount: 1 }
    }
    const w = mount(ArtistPeekPanel, {
      props: { artist: singlePrice, artworks: [] },
      global: { plugins: [i18n] }
    })
    expect(w.find('.peek-price-range').text()).toBe('¥260')

    document.documentElement.lang = 'en'
    i18n.global.locale.value = 'en'
    await w.vm.$nextTick()
    expect(w.find('.peek-price-range').text()).toBe('CN¥260')
    expect(w.find('.peek-price-count').text()).toBe('Open options: 1')
    w.unmount()
  })
})
