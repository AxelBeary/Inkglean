// 门户首屏分屏（B3）· 行为级断言
// 锁六条（对应看板卡验收清单）：
//   ① 两侧面板都在，文案取真实 i18n（中英各一）
//   ② 接缝用 clip-path + @property；悬停只在 (hover:hover) 生效
//   ③ 记忆走 safe 封装：存储禁用时降级 50/50 不抛错；回头客**不跳过**选择
//   ④ 加载掩护：首屏零数据依赖 + 真实进度线（fonts.ready / load / 2.5s 超时），无遮罩层
//   ⑤ 手机 52/48 是上下分屏；横屏与 max-height:500px 切回左右（源码级，断点断言靠实拍终判）
//   ⑥ 所有可点目标 ≥44px（样式声明级）
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import zhCN from '../../../locales/zh-CN'
import en from '../../../locales/en'

import PortalSplit from '../PortalSplit.vue'
import SplitPaneArtist from '../SplitPaneArtist.vue'
import SplitPaneClient from '../SplitPaneClient.vue'
import PortalProgress from '../PortalProgress.vue'
import { PORTAL_MEMORY_KEY } from '../types'

// 源码级断言（断点/动画等纯 CSS 事实用 ?raw 读得到，渲染面测不出）
import splitSource from '../PortalSplit.vue?raw'
import artistSource from '../SplitPaneArtist.vue?raw'
import clientSource from '../SplitPaneClient.vue?raw'
import progressSource from '../PortalProgress.vue?raw'
import hintSource from '../PortalSeamHint.vue?raw'

function realI18n(locale: 'zh-CN' | 'en' = 'zh-CN') {
  return createI18n({ legacy: false, locale, fallbackLocale: 'zh-CN', messages: { en, 'zh-CN': zhCN } })
}

function mountSplit(locale: 'zh-CN' | 'en' = 'zh-CN') {
  return mount(PortalSplit, {
    global: { plugins: [realI18n(locale)] },
    slots: {
      artist: { template: '<div class="slot-artist">A</div>' },
      client: { template: '<div class="slot-client">C</div>' }
    }
  })
}

/** 造一个可控的 matchMedia：默认「没有悬停能力」（触屏） */
function stubMatchMedia(hoverSupported: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation(((query: string) => ({
    matches: query.includes('hover: hover') ? hoverSupported : false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false
  })) as unknown as typeof window.matchMedia)
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('① 两侧面板拆分与文案', () => {
  it('左右两个面板都在，且各自渲染 slot 内容', () => {
    stubMatchMedia(false)
    const wrapper = mountSplit()
    expect(wrapper.find('.pane-left').exists()).toBe(true)
    expect(wrapper.find('.pane-right').exists()).toBe(true)
    expect(wrapper.find('.slot-artist').text()).toBe('A')
    expect(wrapper.find('.slot-client').text()).toBe('C')
  })

  it('左面板文案取真实 zh 词条（标题 / 副句 / 两个按钮一字不差）', () => {
    const wrapper = mount(SplitPaneArtist, { global: { plugins: [realI18n()] } })
    expect(wrapper.find('.eyebrow').text()).toBe('我是画师')
    expect(wrapper.find('.display').text()).toBe('把接单、记账、排期，收进一个后台。')
    expect(wrapper.find('.lead').text()).toBe('客户自助下单、查进度；你只管画，以及收钱。')
    const btns = wrapper.findAll('.btn').map((b) => b.text())
    expect(btns[0]).toContain('登录 / 注册')
    expect(btns[1]).toBe('它是什么？')
  })

  it('右面板文案取真实 zh 词条，主行动指向 /artists', () => {
    const wrapper = mount(SplitPaneClient, {
      global: { plugins: [realI18n()] },
      props: { openCount: 12 }
    })
    expect(wrapper.find('.eyebrow').text()).toBe('我要约稿')
    expect(wrapper.find('.modern').text()).toBe('找到正在接稿的画师。')
    expect(wrapper.find('.btn-glow').attributes('href')).toBe('/artists')
    expect(wrapper.find('.pane-foot').text()).toContain('12')
    expect(wrapper.find('.pane-foot').text()).toContain('精选画师')
  })

  it('左面板主按钮「登录 / 注册」指向 /login 并发 login；「它是什么？」指向 /for-artists（2026-12-08 改口）', async () => {
    const wrapper = mount(SplitPaneArtist, { global: { plugins: [realI18n()] } })
    // 主按钮与 /for-artists 首屏 CTA 同文案同去向（forArtists.ctaLogin）；防回归：曾停在介绍页、进不了登录。
    expect(wrapper.find('.btn-ink').attributes('href')).toBe('/login')
    expect(wrapper.find('.btn-ink').text()).toContain(zhCN.forArtists.ctaLogin)
    expect(wrapper.find('.btn-ghost').attributes('href')).toBe('/for-artists')
    expect(wrapper.html()).not.toContain('#portal-what')
    await wrapper.find('.btn-ink').trigger('click')
    expect(wrapper.emitted('login')).toHaveLength(1)
    expect(wrapper.emitted('enter')).toBeUndefined()
    await wrapper.find('.btn-ghost').trigger('click')
    expect(wrapper.emitted('enter')).toHaveLength(1)
  })

  it('「它是什么？」不再发出 what 事件（已随锚点方案一并移除，不留死代码）', () => {
    const wrapper = mount(SplitPaneArtist, { global: { plugins: [realI18n()] } })
    expect(wrapper.find('.btn-ghost').attributes('href')).toBe('/for-artists')
    expect(artistSource).not.toContain("'what'")
  })

  it('en 下两侧都取英文词条（中英成对，不回落中文）', () => {
    const left = mount(SplitPaneArtist, { global: { plugins: [realI18n('en')] } })
    const right = mount(SplitPaneClient, {
      global: { plugins: [realI18n('en')] },
      props: { openCount: 12 }
    })
    expect(left.find('.display').text()).toBe(en.portal.artistTitle)
    expect(right.find('.modern').text()).toBe(en.portal.clientTitle)
    expect(left.find('.display').text()).not.toBe(zhCN.portal.artistTitle)
  })
})

describe('② 接缝：clip-path + @property + 悬停仅 hover:hover', () => {
  it('@property --seam 已注册为 length-percentage 且 inherits（否则 transition 退化成跳变）', () => {
    expect(splitSource).toContain('@property --seam')
    expect(splitSource).toMatch(/syntax:\s*'<length-percentage>'/)
    expect(splitSource).toContain('inherits: true')
    // @property 必须落在非 scoped 的 style 块里
    const globalBlock = splitSource.split('<style>')[1]?.split('</style>')[0] ?? ''
    expect(globalBlock).toContain('@property --seam')
  })

  it('接缝位移只改 --seam：clip-path 引用 var(--seam)，没有拿 width/flex-grow 做位移', () => {
    expect(splitSource).toContain('clip-path: polygon(0 0, var(--seam) 0')
    expect(splitSource).toMatch(/transition:\s*--seam/)
  })

  it('触屏（hover:none）下 mouseenter 不改变接缝', async () => {
    stubMatchMedia(false)
    const wrapper = mountSplit()
    await wrapper.find('.pane-left').trigger('mouseenter')
    expect(wrapper.find('.portal-split').attributes('data-hover')).toBeUndefined()
  })

  it('鼠标设备下 hover 左侧 → 接缝偏向左侧（data-hover=artist）；移开即复位', async () => {
    stubMatchMedia(true)
    const wrapper = mountSplit()
    await wrapper.find('.pane-left').trigger('mouseenter')
    expect(wrapper.find('.portal-split').attributes('data-hover')).toBe('artist')
    await wrapper.find('.pane-left').trigger('mouseleave')
    expect(wrapper.find('.portal-split').attributes('data-hover')).toBeUndefined()
  })

  it('hover 规则被包在 (hover: hover) 媒体查询里（CSS 侧双保险）', () => {
    expect(splitSource).toContain('@media (hover: hover)')
    const hoverBlocks = splitSource.match(/@media \(hover: hover\)[\s\S]*?\n\}/g) ?? []
    // 至少两处：PortalSplit 的 data-hover 定义 + 按钮 hover 反馈（按钮在各自面板里）
    expect(hoverBlocks.length).toBeGreaterThanOrEqual(1)
    // 面板按钮的 hover 反馈同样只在鼠标设备
    expect(artistSource).toContain('@media (hover: hover)')
    expect(clientSource).toContain('@media (hover: hover)')
  })
})

describe('③ 键盘 ← → / Enter', () => {
  it('← 聚焦画师侧，→ 聚焦客户侧', async () => {
    stubMatchMedia(false)
    const wrapper = mountSplit()
    const root = wrapper.find('.portal-split')
    await root.trigger('keydown', { key: 'ArrowLeft' })
    expect(root.attributes('data-active')).toBe('artist')
    await root.trigger('keydown', { key: 'ArrowRight' })
    expect(root.attributes('data-active')).toBe('client')
  })

  it('Enter 进入聚焦侧并 emit enter', async () => {
    stubMatchMedia(false)
    const wrapper = mountSplit()
    const root = wrapper.find('.portal-split')
    await root.trigger('keydown', { key: 'ArrowLeft' })
    await root.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('enter')).toEqual([['artist']])
  })

  it('没聚焦任何一侧时 Enter 不猜边（不 emit）', async () => {
    stubMatchMedia(false)
    const wrapper = mountSplit()
    await wrapper.find('.portal-split').trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('enter')).toBeUndefined()
  })

  it('焦点在内部按钮上时不抢键（Enter 必须激活那个按钮）', async () => {
    stubMatchMedia(false)
    const wrapper = mount(PortalSplit, {
      global: { plugins: [realI18n()] },
      slots: {
        artist: '<button class="inner-btn">go</button>',
        client: '<div>C</div>'
      }
    })
    await wrapper.find('.inner-btn').trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('enter')).toBeUndefined()
  })
})

describe('④ 记忆：safe 封装 + 存储禁用降级 + 回头客不跳过选择', () => {
  it('存过 artist → 接缝默认偏左（data-mem=artist），但两侧面板一个不少', async () => {
    stubMatchMedia(false)
    localStorage.setItem(PORTAL_MEMORY_KEY, 'artist')
    const wrapper = mountSplit()
    await flushPromises()
    expect(wrapper.find('.portal-split').attributes('data-mem')).toBe('artist')
    // 「回头客不跳过选择」——这是制作人明确要求：记忆只改接缝位置，不隐藏任何一侧
    expect(wrapper.find('.pane-left').exists()).toBe(true)
    expect(wrapper.find('.pane-right').exists()).toBe(true)
    expect(wrapper.find('.slot-artist').exists()).toBe(true)
    expect(wrapper.find('.slot-client').exists()).toBe(true)
  })

  it('存过 client → data-mem=client', async () => {
    stubMatchMedia(false)
    localStorage.setItem(PORTAL_MEMORY_KEY, 'client')
    const wrapper = mountSplit()
    await flushPromises()
    expect(wrapper.find('.portal-split').attributes('data-mem')).toBe('client')
  })

  it('存储里是垃圾值 → 当作没存过（50/50），不抛错', async () => {
    stubMatchMedia(false)
    localStorage.setItem(PORTAL_MEMORY_KEY, '{{{nonsense')
    const wrapper = mountSplit()
    await flushPromises()
    expect(wrapper.find('.portal-split').attributes('data-mem')).toBeUndefined()
  })

  it('存储被禁用（getItem/setItem 抛 SecurityError）→ 降级 50/50，不抛错，面板照常', async () => {
    stubMatchMedia(false)
    const boom = () => {
      throw new Error('SecurityError: storage disabled')
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(boom)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(boom)

    const wrapper = mountSplit()
    await flushPromises()
    expect(wrapper.find('.portal-split').attributes('data-mem')).toBeUndefined()
    // 点面板仍能进入（记忆失败不等于功能失败）
    await wrapper.find('.pane-left').trigger('click')
    expect(wrapper.emitted('enter')).toEqual([['artist']])
  })

  it('进入某侧时把选择写进存储（safe 封装，键名固定）', async () => {
    stubMatchMedia(false)
    const wrapper = mountSplit()
    await wrapper.find('.pane-right').trigger('click')
    expect(localStorage.getItem(PORTAL_MEMORY_KEY)).toBe('client')
  })

  it('记忆读写在源码里必须走 utils/storage 的 safe 封装，不许裸用 localStorage', () => {
    expect(splitSource).toContain("from '../../utils/storage'")
    expect(splitSource).toContain('safeGetItem')
    expect(splitSource).toContain('safeSetItem')
    // 「window.localStorage」/「localStorage.」裸调都不允许（注释里提到名字不算）
    expect(splitSource).not.toMatch(/[^a-zA-Z]localStorage\s*\./)
  })
})

describe('⑤ 加载掩护：零数据依赖 + 真实进度线 + 无遮罩层', () => {
  it('首屏组件不发起任何请求（PortalSplit / 两侧面板都不 import api）', () => {
    for (const src of [splitSource, artistSource, clientSource]) {
      expect(src).not.toContain('/api/')
      expect(src).not.toContain('fetch(')
    }
  })

  it('进度线绑的是 fonts.ready 与 load 两个真事件，不是假进度', () => {
    expect(progressSource).toContain('fonts')
    expect(progressSource).toContain('.ready')
    expect(progressSource).toContain("addEventListener('load'")
    // 没有 setInterval 假跑（注释里提到这个词不算，要的是没有任何 setInterval( 调用）
    expect(progressSource).not.toMatch(/setInterval\s*\(/)
  })

  it('2.5s 超时强制完成（字体/load 迟迟不来也不能一直挂着）', () => {
    expect(progressSource).toContain('2500')
    expect(progressSource).toContain('setTimeout')
  })

  it('不是遮罩层：progress 根元素 pointer-events:none，且不覆盖整屏', () => {
    expect(progressSource).toContain('pointer-events: none')
    // 高度 2px 的线，不是全屏盖布
    expect(progressSource).toMatch(/height:\s*2px/)
  })

  it('load 已完成的页面（SPA 切进来）不会卡在未完成态', async () => {
    const readyStateSpy = vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete')
    const wrapper = mount(PortalProgress, { global: { plugins: [realI18n()] } })
    await flushPromises()
    expect(wrapper.find('.portal-progress').classes()).toContain('portal-progress--done')
    readyStateSpy.mockRestore()
    wrapper.unmount()
  })
})

describe('⑥ 断点与可点目标（源码级；真实像素由实拍兜底）', () => {
  it('手机竖屏是上下 52/48，不是 50/50', () => {
    expect(splitSource).toMatch(/minmax\(min-content,\s*52fr\)\s*minmax\(min-content,\s*48fr\)/)
  })

  it('竖屏恢复满宽内容列（否则手机上文字只占 38%）', () => {
    const portrait = splitSource.split('orientation: portrait')[1] ?? ''
    expect(portrait).toContain('width: 100%')
  })

  it('横屏与 max-height:500px 切回左右分屏', () => {
    expect(splitSource).toContain('(max-width: 820px) and (orientation: landscape)')
    const compact = splitSource.split('orientation: landscape')[1] ?? ''
    expect(compact).toContain('(max-height: 500px)')
    expect(compact).toContain('grid-template-columns: repeat(2, minmax(0, 1fr))')
    expect(compact).toMatch(/\.portal-split::before\s*\{[^}]*clip-path: polygon/)
    expect(compact).not.toMatch(/\.pane(?:-left|-right)?\s*\{[^}]*(?:position: absolute|clip-path:)/)
  })

  it('两个按钮都 ≥44px 高（桌面 48 / 窄屏 44）', () => {
    for (const src of [artistSource, clientSource]) {
      expect(src).toMatch(/min-height:\s*48px/)
      expect(src).toMatch(/min-height:\s*44px/)
    }
  })

  it('reduce-motion 让接缝位移时长归零', () => {
    expect(splitSource).toContain('@media (prefers-reduced-motion: reduce)')
    expect(splitSource).toMatch(/transition-duration:\s*0\.01ms/)
  })
})

describe('⑧ 主题开关锚点和分屏提示布局', () => {
  it('移动端外观按钮独立于两侧入口，靠顶部展示', async () => {
    stubMatchMedia(false)
    const wrapper = mount(PortalSplit, {
      global: { plugins: [realI18n()] },
      slots: { preferences: '<button>外观</button>' }
    })
    const control = wrapper.get('.portal-preferences button')
    expect(control.element.closest('.pane')).toBeNull()
    await control.trigger('click')
    expect(wrapper.emitted('enter')).toBeUndefined()
    expect(splitSource).toMatch(/\.portal-preferences\s*\{\s*top: 12px;\s*bottom: auto;/)
    const portrait = clientSource.split('orientation: portrait')[1] ?? ''
    expect(portrait).not.toContain('padding-right: 60px')
  })

  it('桌面右面板页脚给角落主题开关留位', () => {
    expect(clientSource).toMatch(/\.pane-foot\s*\{[^}]*padding-right:\s*104px/)
  })

  it('竖屏接缝提示锚定在左下角', () => {
    const portrait = hintSource.split('orientation: portrait')[1] ?? ''
    expect(portrait).toContain('left: 14px')
    expect(portrait).toContain('right: auto')
  })

  it('极矮竖屏（≤600px 高）隐藏提示，不压主行动按钮', () => {
    expect(hintSource).toMatch(/orientation: portrait\) and \(max-height: 600px/)
  })

  it('竖屏内容为往下看提示留足空间，隐藏提示时收回留白', () => {
    const portrait = splitSource.split('orientation: portrait')[1] ?? ''
    expect(portrait).toMatch(/padding:\s*16px 20px 48px/)
    expect(portrait).toContain('padding-bottom: 20px')
    expect(splitSource).toMatch(/max-height: 600px\)\s*\{\s*\.pane-right \.pane-inner\s*\{\s*padding-bottom: 16px/)
  })
})

describe('⑦ 首屏在 375×667 内塞得下——按实拍基准锁排版预算', () => {
  it('竖屏标题/副句/按钮的纵向预算不超过 52% 屏高的一半量级（数值回归阀）', () => {
    // 这里锁的是「不回到设计稿之前那种大字大间距」：竖屏档 display ≤1.85rem、btn 44px
    const portrait = artistSource.split('orientation: portrait')[1] ?? ''
    expect(portrait).toContain('min-height: 44px')
    expect(portrait).toMatch(/clamp\(1\.4rem,\s*6\.4vw,\s*1\.85rem\)/)
  })
})
