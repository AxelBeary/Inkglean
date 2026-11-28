// 主页（根域名 Landing）· 首屏层级与下滑区 —— **B4 迁移版**
//
// 2026-11-29 一号裁决 A：旧「画师目录」区 #artist-directory 已撤除（冻结视觉稿无此区）。
// 本文件原 6 例里，4 例测目录区，现迁移到承接同一职能的作品墙；2 例原样保留。
//
// 迁移对照（原用例 → 现用例）：
//   ① 首屏 h1 + 主行动，层级 h1→h2→h3 不跳级
//        → 迁移：改为断言「h1 有 / h2 分区恰好 3 个（作品墙·双栏·开源条）/ h1 之后不直接跳 h3」，
//          旧断言依赖 h3 数量=3（目录区 3 张卡），撤目录后该口径失效
//   ② 目录计数是事实数字                    → **迁移+改写**：计数条随目录区退场，
//          改为断言「作品墙渲染的块数 = 接口返回条数」（同样是「事实数字」契约，宿主换了）
//   ③ 画师卡可访问名含状态（P1-3）           → 迁移：作品墙块同样带 aria-label 含状态
//   ④ 画师向横幅逐字引用定稿话术              → 原样保留（B4 硬约束）
//   ⑤ en 下主行动与目录标题取英文词条         → 迁移：「目录标题」→「作品墙标题」
//   ⑥ 根域名使用 ClientFloatingActions      → 原样保留
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia } from 'pinia'
import zhCN from '../../../locales/zh-CN'
import en from '../../../locales/en'

// 数据层打桩口径同 LandingPage.states.test.ts：必须打 composable，打 api 走不到（USE_MOCK=true）
const showcaseState = {
  items: { value: [] as Array<Record<string, unknown>> },
  loading: { value: false },
  error: { value: false },
  load: vi.fn()
}
const versionState = {
  result: { value: { live: true, tag: 'v1.2.0', publishedAt: null, url: null } as Record<string, unknown> | null },
  loading: { value: false },
  load: vi.fn()
}
vi.mock('../../../composables/usePortalShowcase', () => ({
  usePortalShowcase: () => showcaseState,
  useGithubVersion: () => versionState
}))
vi.mock('../../../api/index', () => ({
  portalApi: { getShowcase: vi.fn(), getGithubVersion: vi.fn() },
  artistPublicApi: { getAll: vi.fn().mockResolvedValue([]) }
}))
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn() })
}))
vi.mock('element-plus', async (importOriginal) => {
  const actual = await importOriginal<typeof import('element-plus')>()
  return {
    ...actual,
    ElMessage: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() })
  }
})

import LandingPage from '../LandingPage.vue'
// 源码级断言用 ?raw（同 ComplianceFooterLinks.hit.test.ts 口径）：渲染面被桩替换后测不出
import landingSource from '../LandingPage.vue?raw'

function realI18n(locale: 'zh-CN' | 'en' = 'zh-CN') {
  return createI18n({ legacy: false, locale, fallbackLocale: 'zh-CN', messages: { en, 'zh-CN': zhCN } })
}

const SHOWCASE = [
  { id: 1, subdomain: 'mobai', name: '墨白', avatar: null, bio: '厚涂 · 冷色', status: 'open', customLinks: [], rank: 0 },
  { id: 2, subdomain: 'qingzhi', name: '青栀', avatar: null, bio: '水彩 · 人物', status: 'open', customLinks: [], rank: 1 },
  { id: 3, subdomain: 'shiqi', name: '拾七', avatar: null, bio: '水墨 · 场景', status: 'full', customLinks: [], rank: 2 }
]

function mountPage(locale: 'zh-CN' | 'en' = 'zh-CN') {
  return mount(LandingPage, {
    global: {
      plugins: [createPinia(), realI18n(locale)],
      stubs: {
        ClientFloatingActions: true,
        ThemePicker: true,
        ComplianceFooterLinks: true,
        Disclaimer: true,
        RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
        'el-tag': { props: ['type'], template: '<span class="el-tag"><slot /></span>' },
        'el-card': { template: '<article class="el-card"><slot /></article>' },
        'el-icon': { template: '<span class="el-icon"><slot /></span>' }
      }
    }
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  showcaseState.items.value = []
  showcaseState.loading.value = false
  showcaseState.error.value = false
  versionState.result.value = { live: true, tag: 'v1.2.0', publishedAt: null, url: null }
})

describe('首屏与下滑区层级（方向 A · B4 迁移版）', () => {
  it('首屏有 h1 与主行动按钮，且 h1 之后不直接跳 h3', async () => {
    showcaseState.items.value = SHOWCASE
    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.find('h1').exists()).toBe(true)
    expect(wrapper.find('.hero-cta').text()).toBe(zhCN.landing.browseArtists)
    // 旧断言是「h3 恰好 3 个」（目录区 3 张卡）；撤目录后该口径随宿主失效。
    // 改为锁真正的层级契约：h1 之后必须经过 h2 才到 h3，不许跳级。
    const headings = wrapper.findAll('h1, h2, h3').map((h) => Number(h.element.tagName.slice(1)))
    expect(headings[0]).toBe(1)
    for (let i = 1; i < headings.length; i++) {
      expect(headings[i] - headings[i - 1]).toBeLessThanOrEqual(1)
    }
    // 下滑区三个一级区段各自有 h2 标题
    expect(wrapper.findAll('main h2')).toHaveLength(3)
  })

  it('作品墙块数 = 接口返回条数（原「目录计数是事实数字」契约，宿主换到作品墙）', async () => {
    showcaseState.items.value = SHOWCASE
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.findAll('.tile')).toHaveLength(SHOWCASE.length)
    expect(wrapper.find('.showcase-empty').exists()).toBe(false)
  })

  it('作品墙块的可访问名含状态（读屏能听到可约性，P1-3 迁移）', async () => {
    showcaseState.items.value = SHOWCASE
    const wrapper = mountPage()
    await flushPromises()
    const label = wrapper.find('.tile').attributes('aria-label')
    expect(label).toContain('墨白')
    expect(label).toContain(zhCN.common.status.open)
    // 已排满的那条也要读出来
    const fullLabel = wrapper.findAll('.tile')[2].attributes('aria-label')
    expect(fullLabel).toContain(zhCN.common.status.full)
  })

  it('画师向横幅引用 REQ-044 定稿话术（逐字），且带画师登录入口', async () => {
    showcaseState.items.value = []
    const wrapper = mountPage()
    await flushPromises()
    const banner = wrapper.find('.artist-banner')
    expect(banner.exists()).toBe(true)
    // REQ-044:37 已拍板「不得自行改动此句」——锁住逐字一致，防后续被顺手改写
    expect(banner.find('.banner-desc').text()).toBe(
      '把 QQ 接单、Excel 记账、备忘录排期，换成一个网站——客户自助下单查单，你只管画。'
    )
    expect(banner.find('a.banner-cta').attributes('href')).toBe('/login')
  })

  it('en 下主行动与作品墙标题取英文词条', async () => {
    showcaseState.items.value = SHOWCASE
    const wrapper = mountPage('en')
    await flushPromises()
    expect(wrapper.find('.hero-cta').text()).toBe(en.landing.browseArtists)
    expect(wrapper.find('h2.sec-title').text()).toBe(en.portal.showcase.title)
  })
})

describe('主题/语言控件收敛到客户端统一浮窗（Q3 兜底 (b)）', () => {
  it('根域名使用 ClientFloatingActions，页头不再内联 ThemePicker', () => {
    expect(landingSource).toContain('ClientFloatingActions')
    expect(landingSource).not.toContain('import ThemePicker')
    expect(landingSource).not.toContain('<ThemePicker')
  })
})

describe('目录区撤除后的结构契约（裁决 A）', () => {
  it('页面不再渲染 #artist-directory，也不再有画师目录网格', async () => {
    showcaseState.items.value = SHOWCASE
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.find('#artist-directory').exists()).toBe(false)
    expect(wrapper.find('.artist-grid').exists()).toBe(false)
    expect(landingSource).not.toContain('id="artist-directory"')
  })

  it('主行动滚动落点改指 #showcase（与冻结视觉稿同 id），不再指向已撤的目录', () => {
    expect(landingSource).toContain('scrollToShowcase')
    expect(landingSource).not.toContain('scrollToDirectory')
    // 落点元素必须真的存在，否则主行动点了没反应
    expect(landingSource).toContain('getElementById(\'showcase\')')
  })

  it('本页不再请求 /api/artists（撤目录后无消费方）', () => {
    expect(landingSource).not.toContain('artistPublicApi')
    expect(landingSource).not.toContain('getAll()')
  })
})
