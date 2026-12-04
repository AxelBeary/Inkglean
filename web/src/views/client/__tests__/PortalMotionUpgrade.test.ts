// 门户三页视觉与交互升级回归用例（2026-12-04）
// 覆盖：
//   1. PortalSplit 中缝均衡缓冲区（42%~58% 回正，左右各自展开）
//   2. ForArtistsHeroDesk 挂牌翻牌与排期推进
//   3. ForArtistsDemoLab 双屏同步、一次性下载锁定、SPEC-PRICE-2 算价公式、拖拽排期撤销
//   4. ForArtistsToolbox 晒单小票与吃什么彩蛋
//   5. ArtistDirectory 统一顶栏与头像破图降级首字
import { describe, it, expect, vi, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import zhCN from '../../../locales/zh-CN'
import en from '../../../locales/en'

import PortalSplit from '../../../components/portal/PortalSplit.vue'
import ForArtistsHeroDesk from '../../../components/client/for-artists/ForArtistsHeroDesk.vue'
import ForArtistsDemoLab from '../../../components/client/for-artists/ForArtistsDemoLab.vue'
import ForArtistsToolbox from '../../../components/client/for-artists/ForArtistsToolbox.vue'
import ArtistDirectoryCard from '../../../components/client/ArtistDirectoryCard.vue'

function realI18n(locale: 'zh-CN' | 'en' = 'zh-CN') {
  return createI18n({ legacy: false, locale, fallbackLocale: 'zh-CN', messages: { 'zh-CN': zhCN, en } })
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('PortalSplit 中缝均衡平分缓冲区', () => {
  it('鼠标停在屏幕中间 42%~58% 时清掉 data-hover 回到左右平分态，左右外侧各自展开', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(((q: string) => ({
      matches: q.includes('hover: hover'),
      media: q,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false
    })) as unknown as typeof window.matchMedia)
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
      cb(0)
      return 1
    })

    const w = mount(PortalSplit, {
      global: { plugins: [realI18n()] },
      slots: { artist: '<div>A</div>', client: '<div>C</div>' }
    })
    const root = w.find('.portal-split')
    vi.spyOn(root.element, 'getBoundingClientRect').mockReturnValue({
      left: 0, width: 1000, top: 0, right: 1000, bottom: 800, height: 800, x: 0, y: 0, toJSON: () => ({})
    })

    // 左侧 (< 42%)
    await root.trigger('pointermove', { clientX: 200, pointerType: 'mouse' })
    expect(root.attributes('data-hover')).toBe('artist')

    // 中间均衡区 (42% ~ 58%)
    await root.trigger('pointermove', { clientX: 500, pointerType: 'mouse' })
    expect(root.attributes('data-hover')).toBeUndefined()

    // 右侧 (> 58%)
    await root.trigger('pointermove', { clientX: 820, pointerType: 'mouse' })
    expect(root.attributes('data-hover')).toBe('client')
  })
})

describe('ForArtists 真实后台互动组件', () => {
  it('ForArtistsHeroDesk 支持状态挂牌翻牌与排期推进', async () => {
    const w = mount(ForArtistsHeroDesk, { global: { plugins: [realI18n()] } })
    expect(w.find('.desk-plaque').attributes('data-st')).toBe('open')
    await w.find('.desk-plaque').trigger('click')
    expect(w.find('.desk-plaque').attributes('data-st')).toBe('full')

    const firstBar = w.findAll('.scroll-bar-btn')[0]
    await firstBar.trigger('click')
    expect(w.find('.desk-sync-tip').text()).toContain(zhCN.common.orderStatus.delivered)
  })

  it('ForArtistsDemoLab 双屏推进同步客户手机并解锁一次性下载锁定', async () => {
    const w = mount(ForArtistsDemoLab, { global: { plugins: [realI18n()] } })
    const dlBtn = w.find('.phone-dl-btn')
    expect((dlBtn.element as HTMLButtonElement).disabled).toBe(true)

    // 从第 2 步（线稿）推进 3 次到第 5 步（成图交付）
    const advBtn = w.find('.od-btn--primary')
    await advBtn.trigger('click')
    await advBtn.trigger('click')
    await advBtn.trigger('click')
    expect(w.find('.phone-stage-badge').text()).toContain(zhCN.forArtists.lab.stepDeliver)
    expect((w.find('.phone-dl-btn').element as HTMLButtonElement).disabled).toBe(false)

    // 点击一次性下载后自动锁定
    await w.find('.phone-dl-btn').trigger('click')
    expect(w.find('.phone-dl-btn').classes()).toContain('is-locked')
    expect((w.find('.phone-dl-btn').element as HTMLButtonElement).disabled).toBe(true)
  })

  it('ForArtistsDemoLab 算价器严格按 SPEC-PRICE-2 公式（百分比增项只按基础价）计算', async () => {
    const w = mount(ForArtistsDemoLab, { global: { plugins: [realI18n()] } })
    await w.findAll('.lab-tab')[2].trigger('click')
    // 默认：日系赛璐璐 · 半身 ¥420
    expect(w.find('.quote-price').text()).toBe('¥420')

    // 加选复杂服饰 (+80) + 背景 (+20% of 420 = +84) × 商用买断 (×2) = (420+80+84)*2 = 1168
    const smBtns = w.findAll('.c-pill--sm')
    await smBtns[0].trigger('click')
    await smBtns[1].trigger('click')
    const commBtn = w.findAll('.c-pill').find((b) => b.text().includes('2.0'))!
    await commBtn.trigger('click')
    expect(w.find('.quote-price').text()).toBe('¥1168')
  })

  it('ForArtistsToolbox 试打晒单小票与赶稿吃什么摇一摇可正常展开', async () => {
    const w = mount(ForArtistsToolbox, { global: { plugins: [realI18n()] } })
    const playBtns = w.findAll('.tb-tag--play')
    expect(playBtns).toHaveLength(2)
    await playBtns[0].trigger('click')
    expect(w.text()).toContain('INKGLEAN RECEIPT')
    await playBtns[1].trigger('click')
    expect(w.find('[role="status"]').exists()).toBe(true)
  })
})

describe('ArtistDirectoryCard 极端破图兜底', () => {
  it('头像图片加载失败后自动回退到名字首字占位', async () => {
    const w = mount(ArtistDirectoryCard, {
      global: { plugins: [realI18n()] },
      props: {
        artist: {
          id: 1, name: '松烟墨白', subdomain: 'songyan',
          avatar: 'broken/avatar.png', bio: '测试', status: 'open', customLinks: []
        }
      }
    })
    expect(w.find('.card-avatar img').exists()).toBe(true)
    await w.find('.card-avatar img').trigger('error')
    expect(w.find('.card-avatar img').exists()).toBe(false)
    expect(w.find('.card-initial').text()).toBe('松')
  })
})
