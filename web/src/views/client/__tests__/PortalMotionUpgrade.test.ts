// 门户三页视觉与交互升级回归用例（2026-12-04）
// 覆盖：
//   1. PortalSplit 中缝均衡缓冲区（42%~58% 回正、50% mouseenter 不抢写、触屏笔记本防锁死）
//   2. PortalFloatingNav 隐藏态 inert 防键盘焦点黑洞
//   3. ForArtistsHeroDesk 真实两态挂牌（open⇄break）与排期条只读摘要
//   4. ForArtistsDemoLab 双屏推进、终态禁用打回、一次性下载锁定、滑动取消回弹+键盘确认、SPEC-PRICE-2 算价、Firefox 拖拽+撤销+缓冲区空态、换装工坊无障碍色名
//   5. ForArtistsToolbox 晒单小票与吃什么彩蛋
//   6. ArtistDirectoryToolbar 切换语言标签重算滑条 + ArtistDirectoryCard/ArtistPeekPanel 破图与 URL 变更重置
import { describe, it, expect, vi, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import zhCN from '../../../locales/zh-CN'
import en from '../../../locales/en'

import PortalSplit from '../../../components/portal/PortalSplit.vue'
import PortalFloatingNav from '../../../components/portal/PortalFloatingNav.vue'
import ForArtistsHeroDesk from '../../../components/client/for-artists/ForArtistsHeroDesk.vue'
import ForArtistsDemoLab from '../../../components/client/for-artists/ForArtistsDemoLab.vue'
import ForArtistsToolbox from '../../../components/client/for-artists/ForArtistsToolbox.vue'
import ArtistDirectoryCard from '../../../components/client/ArtistDirectoryCard.vue'
import ArtistDirectoryToolbar from '../../../components/client/ArtistDirectoryToolbar.vue'
import ArtistPeekPanel from '../../../components/client/ArtistPeekPanel.vue'

function realI18n(locale: 'zh-CN' | 'en' = 'zh-CN') {
  return createI18n({ legacy: false, locale, fallbackLocale: 'zh-CN', messages: { 'zh-CN': zhCN, en } })
}

function mockHoverMatchMedia(matches = true) {
  vi.spyOn(window, 'matchMedia').mockImplementation(((q: string) => ({
    matches: q.includes('hover: hover') ? matches : false,
    media: q,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false
  })) as unknown as typeof window.matchMedia)
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('PortalSplit 中缝均衡平分缓冲区与防竞态', () => {
  it('鼠标停在屏幕中间 42%~58% 时清掉 data-hover 回到左右平分态，且 50% 边界 mouseenter 不抢写', async () => {
    mockHoverMatchMedia(true)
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

    // 跨过 50% 中线进入右半区（51% 仍在 42%~58% 内），mouseenter 不得抢写成 client
    await w.find('.pane-right').trigger('mouseenter', { clientX: 510 })
    expect(root.attributes('data-hover')).toBeUndefined()

    // 右侧 (> 58%)
    await root.trigger('pointermove', { clientX: 820, pointerType: 'mouse' })
    expect(root.attributes('data-hover')).toBe('client')
  })

  it('双输入触屏笔记本（hover:hover）在 touch 点击后不锁死 data-hover', async () => {
    mockHoverMatchMedia(true)
    const w = mount(PortalSplit, {
      global: { plugins: [realI18n()] },
      slots: { artist: '<div>A</div>', client: '<div>C</div>' }
    })
    const root = w.find('.portal-split')
    await root.trigger('pointerdown', { pointerType: 'touch' })
    await w.find('.pane-left').trigger('mouseenter', { clientX: 120 })
    expect(root.attributes('data-hover')).toBeUndefined()
  })
})

describe('PortalFloatingNav 隐藏态无障碍守卫', () => {
  it('首屏未滚动时挂 aria-hidden="true" 与 inert，避免 Tab 掉入隐藏链接黑洞', () => {
    const w = mount(PortalFloatingNav, {
      global: {
        plugins: [realI18n()],
        stubs: { RouterLink: { template: '<a><slot /></a>' } }
      }
    })
    const header = w.find('.portal-float-nav')
    expect(header.attributes('aria-hidden')).toBe('true')
    expect(header.attributes('inert')).toBeDefined()
  })
})

describe('ForArtists 真实后台互动组件', () => {
  it('ForArtistsHeroDesk 挂牌遵循真实两态（open⇄break），点击排期条展示只读摘要不虚构推进', async () => {
    const w = mount(ForArtistsHeroDesk, { global: { plugins: [realI18n()] } })
    expect(w.find('.desk-plaque').attributes('data-st')).toBe('open')
    await w.find('.desk-plaque').trigger('click')
    expect(w.find('.desk-plaque').attributes('data-st')).toBe('break')
    await w.find('.desk-plaque').trigger('click')
    expect(w.find('.desk-plaque').attributes('data-st')).toBe('open')

    const firstBar = w.findAll('.scroll-bar-btn')[0]
    await firstBar.trigger('click')
    expect(w.find('.desk-sync-tip').text()).toContain('12-14')
    expect(w.find('.desk-sync-tip').text()).toContain(zhCN.forArtists.desk.stepPolish)
  })

  it('ForArtistsDemoLab 双屏推进、终态禁用打回、一次性下载锁定与滑动取消回弹/键盘确认', async () => {
    const w = mount(ForArtistsDemoLab, { global: { plugins: [realI18n()] } })
    const dlBtn = w.find('.phone-dl-btn')
    expect((dlBtn.element as HTMLButtonElement).disabled).toBe(true)

    // 滑动取消：拖到 60 松手自动回弹归零；点键盘直达确认生效
    await w.find('.od-btn--danger').trigger('click')
    const range = w.find('.slide-cancel input[type="range"]')
    await range.setValue('60')
    await range.trigger('change')
    expect((range.element as HTMLInputElement).value).toBe('0')
    await w.find('.slide-kb-btn').trigger('click')
    expect(w.find('.sync-notice').text()).toContain(zhCN.forArtists.lab.slideConfirmed)

    // 从第 2 步（线稿）推进 3 次到第 5 步（成图交付），同时清空旧取消提示并禁用打回修改
    const advBtn = w.find('.od-btn--primary')
    await advBtn.trigger('click')
    expect(w.find('.sync-notice').exists()).toBe(false)
    await advBtn.trigger('click')
    await advBtn.trigger('click')
    expect(w.find('.phone-stage-badge').text()).toContain(zhCN.forArtists.lab.stepDeliver)
    expect((w.find('.od-btn--warn').element as HTMLButtonElement).disabled).toBe(true)
    expect((w.find('.phone-dl-btn').element as HTMLButtonElement).disabled).toBe(false)

    // 点击一次性下载后自动锁定
    await w.find('.phone-dl-btn').trigger('click')
    expect(w.find('.phone-dl-btn').classes()).toContain('is-locked')
    expect((w.find('.phone-dl-btn').element as HTMLButtonElement).disabled).toBe(true)
  })

  it('ForArtistsDemoLab 排期看板支持 Firefox dataTransfer 拖拽、撤销与缓冲区转入后空态提示', async () => {
    const w = mount(ForArtistsDemoLab, { global: { plugins: [realI18n()] } })
    await w.find('#lab-tab-queue').trigger('click')

    const setData = vi.fn()
    const items = w.findAll('.q-item')
    const firstTitleBefore = items[0].find('b').text()
    await items[0].trigger('dragstart', { dataTransfer: { effectAllowed: '', setData } })
    expect(setData).toHaveBeenCalledWith('text/plain', '0')
    await items[1].trigger('drop')
    expect(w.findAll('.q-item')[1].find('b').text()).toBe(firstTitleBefore)

    // 撤销恢复原顺序
    await w.find('.undo-toast button').trigger('click')
    expect(w.findAll('.q-item')[0].find('b').text()).toBe(firstTitleBefore)

    // 切缓冲区并转入唯一候补单，切回缓冲区展示空态
    await w.findAll('.zone-pill')[1].trigger('click')
    await w.find('.q-btn--deliver').trigger('click')
    await w.findAll('.zone-pill')[1].trigger('click')
    expect(w.find('.q-empty').text()).toBe(zhCN.forArtists.lab.bufferEmpty)
  })

  it('ForArtistsDemoLab 算价器严格按 SPEC-PRICE-2 公式（百分比增项只按基础价）计算', async () => {
    const w = mount(ForArtistsDemoLab, { global: { plugins: [realI18n()] } })
    await w.find('#lab-tab-calc').trigger('click')
    expect(w.find('.quote-price').text()).toBe('¥420')

    // 加选复杂服饰 (+80) + 背景 (+20% of 420 = +84) × 商用买断 (×2) = (420+80+84)*2 = 1168
    const smBtns = w.findAll('.c-pill--sm')
    await smBtns[0].trigger('click')
    await smBtns[1].trigger('click')
    const commBtn = w.findAll('.c-pill').find((b) => b.text().includes('2.0'))!
    await commBtn.trigger('click')
    expect(w.find('.quote-price').text()).toBe('¥1168')
  })

  it('ForArtistsDemoLab 主页换装工坊色点使用本地化色名而非裸 hex', async () => {
    const w = mount(ForArtistsDemoLab, { global: { plugins: [realI18n()] } })
    await w.find('#lab-tab-settings').trigger('click')
    const dots = w.findAll('.accent-dot')
    expect(dots).toHaveLength(5)
    expect(dots[0].attributes('aria-label')).toBe(zhCN.pref.accentNames.teal)
    await dots[2].trigger('click')
    // 2026-12-10 debug 批：demo 改用与 ThemePicker 同源的 id（不再用色名字符串作 key），
    // 第三档语义仍是「蓝」，同时钉住 id → 色名的映射没被重排
    expect(dots[2].attributes('aria-label')).toBe(zhCN.pref.accentNames.blue)
    expect(w.find('.tpl-stage').attributes('data-demo-accent')).toBe('3')
  })

  it('ForArtistsToolbox 试打晒单小票与赶稿吃什么摇一摇可正常展开', async () => {
    const w = mount(ForArtistsToolbox, { global: { plugins: [realI18n()] } })
    const playBtns = w.findAll('.tb-tag--play')
    expect(playBtns).toHaveLength(2)
    await playBtns[0].trigger('click')
    expect(w.text()).toContain('INKGLEAN RECEIPT')
    await playBtns[1].trigger('click')
    expect(w.findAll('.tb-easter')).toHaveLength(2)
  })
})

describe('ArtistDirectory 滑条监听与头像破图降级重置', () => {
  it('头像图片加载失败后回退到名字首字，换新头像 URL 后自动恢复渲染 img', async () => {
    const baseArtist = {
      id: 1,
      subdomain: 'songyan',
      name: '松烟',
      avatar: 'broken.webp',
      bio: '测试画师',
      status: 'open' as const,
      styles: [],
      customLinks: []
    }
    const w = mount(ArtistDirectoryCard, {
      global: { plugins: [realI18n()] },
      props: { artist: baseArtist }
    })
    expect(w.find('.card-avatar img').exists()).toBe(true)
    await w.find('.card-avatar img').trigger('error')
    expect(w.find('.card-avatar img').exists()).toBe(false)
    expect(w.find('.card-initial').text()).toBe('松')

    await w.setProps({ artist: { ...baseArtist, avatar: 'fixed.webp' } })
    expect(w.find('.card-avatar img').exists()).toBe(true)
  })

  it('ArtistPeekPanel 同画师更新 avatar 后重置 avatarBroken 状态', async () => {
    const baseArtist = {
      id: 7,
      subdomain: 'songyan',
      name: '松烟',
      avatar: 'bad.webp',
      bio: '测试画师',
      status: 'open' as const,
      styles: [],
      customLinks: []
    }
    const w = mount(ArtistPeekPanel, {
      global: { plugins: [realI18n()] },
      props: { artist: baseArtist, artworks: [] }
    })
    await w.find('img.peek-avatar-img').trigger('error')
    expect(w.find('img.peek-avatar-img').exists()).toBe(false)

    await w.setProps({ artist: { ...baseArtist, avatar: 'ok.webp' } })
    expect(w.find('img.peek-avatar-img').exists()).toBe(true)
  })

  it('ArtistDirectoryToolbar 芯片 label 变化（中英切换）会触发滑条重新测量', async () => {
    const chipsZh = [
      { id: 'all' as const, label: '全部', n: 5, active: true },
      { id: 'open' as const, label: '可约稿', n: 3, active: false }
    ]
    const w = mount(ArtistDirectoryToolbar, {
      global: { plugins: [realI18n()] },
      props: { modelValue: '', chips: chipsZh }
    })
    const nav = w.find('.tb-chips')
    const btns = nav.findAll<HTMLButtonElement>('.tb-chip')
    Object.defineProperty(btns[0].element, 'offsetWidth', { configurable: true, get: () => 80 })
    Object.defineProperty(btns[0].element, 'offsetLeft', { configurable: true, get: () => 4 })
    Object.defineProperty(btns[0].element, 'offsetTop', { configurable: true, get: () => 4 })
    Object.defineProperty(btns[1].element, 'offsetWidth', { configurable: true, get: () => 96 })
    Object.defineProperty(btns[1].element, 'offsetLeft', { configurable: true, get: () => 88 })
    Object.defineProperty(btns[1].element, 'offsetTop', { configurable: true, get: () => 4 })

    // 切换英文标签且变更宽度，确认滑条宽度跟随刷新
    Object.defineProperty(btns[0].element, 'offsetWidth', { configurable: true, get: () => 124 })
    await w.setProps({
      chips: [
        { id: 'all' as const, label: 'All artists', n: 5, active: true },
        { id: 'open' as const, label: 'Open now', n: 3, active: false }
      ]
    })
    await nextTick()
    await nextTick()
    expect(w.find('.tb-chip-slider').attributes('style')).toContain('124px')
  })
})
