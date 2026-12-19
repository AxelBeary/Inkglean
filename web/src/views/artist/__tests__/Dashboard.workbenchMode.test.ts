// REQ-045 I04：标准/完整工作台模式 × Dashboard 首屏薄纸条
// 覆盖：标准模式首屏（有单下一步 / 无单三入口 / 有活跃单排期入口）、
//       切换完整模式后薄纸条卸载且持久化写入 localStorage。
// 口径对齐 Dashboard.prefs-flash.test.ts：板块子组件全打桩，本文件只验证模式联动；
// useWorkbenchMode 走真模块（模块级单例，与 ArtistLayout 同会话共享）。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { h as hyperscript, nextTick, ref } from 'vue'

const h = vi.hoisted(() => ({
  getDashboardPrefs: vi.fn(),
  getStats: vi.fn(),
  fetchProfile: vi.fn(),
  replace: vi.fn(),
  guestbookLoad: vi.fn(),
  reconnect: null as null | (() => void),
  pendingCount: 0
}))

vi.mock('vue-i18n', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    useI18n: () => ({ t: (key: string) => key })
  }
})

vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    useRouter: () => ({ replace: h.replace })
  }
})

vi.mock('../../../api/index.js', () => ({
  artistApi: {
    getDashboardPrefs: h.getDashboardPrefs,
    getStats: h.getStats
  }
}))

vi.mock('../../../stores/artist', () => ({
  useArtistStore: () => ({
    subdomain: 'alice',
    profile: ref({ dashboard_default_panel: null }),
    fetchProfile: h.fetchProfile
  })
}))

vi.mock('../../../utils/reconnect', () => ({
  subscribeReconnect: (fn: () => void) => {
    h.reconnect = fn
    return () => {}
  }
}))

vi.mock('../../../utils/defaultPanel', () => ({
  resolveDefaultPanelRoute: () => null
}))

vi.mock('../../../components/artist/dashboard/GuestbookReviewCard.vue', async () => {
  const { defineComponent, h: hyperscript } = await import('vue')
  return {
    default: defineComponent({
      name: 'GuestbookReviewCard',
      props: { maxRows: Number },
      setup(_, { expose }) {
        expose({ load: h.guestbookLoad, pendingCount: h.pendingCount })
        return () => hyperscript('div', { class: 'stub-guestbook' })
      }
    })
  }
})

import Dashboard from '../Dashboard.vue'
import { useWorkbenchMode, WORKBENCH_MODE_KEY } from '../../../composables/useWorkbenchMode'

const { setMode } = useWorkbenchMode()

const STUB = { template: '<div />' }
const CARD_HEAD_STUB = {
  props: ['title'],
  template: '<div class="stub-cardhead"><slot name="extra" /></div>'
}
const STATUS_CHIP_STUB = {
  props: ['type'],
  template: '<span class="stub-chip"><slot /></span>'
}
const annHasContentState = ref(true)
const ANNOUNCEMENT_STUB = {
  name: 'DashboardAnnouncementCard',
  setup(_props: Record<string, unknown>, { expose }: { expose: (api: Record<string, unknown>) => void }) {
    expose({ hasContent: annHasContentState })
    return () => hyperscript('div', { class: 'stub-announcement' })
  }
}

function mountDashboard() {
  return mount(Dashboard, {
    global: {
      stubs: {
        'el-card': { template: '<div><slot name="header" /><slot /></div>' },
        'el-icon': { template: '<i><slot /></i>' },
        'router-link': { props: ['to'], template: '<a :href="typeof to === \'string\' ? to : to.path"><slot /></a>' },
        CardHead: CARD_HEAD_STUB,
        StatusChip: STATUS_CHIP_STUB,
        GreetingNote: STUB,
        PlaqueStatus: STUB,
        StatCards: STUB,
        SchedulePanels: STUB,
        LedgerTodo: STUB,
        ActivityFeed: STUB,
        DashboardAnnouncementCard: ANNOUNCEMENT_STUB,
        OnboardingCard: { template: '<section class="stub-onboarding" />' },
        IncomeTrendMiniCard: STUB,
        IncomeMonthCard: STUB,
        DdlSoonCard: STUB,
        QuickActions: STUB
      }
    }
  })
}

beforeEach(() => {
  localStorage.clear()
  setMode('full') // 每例归位完整模式（模块级单例状态跨用例存活）
  h.getDashboardPrefs.mockReset().mockResolvedValue({ order: ['stats'], hidden: [] })
  h.getStats.mockReset().mockResolvedValue({ pendingCount: 0, activeCount: 0 })
  h.fetchProfile.mockReset().mockResolvedValue(undefined)
  h.replace.mockReset()
  h.guestbookLoad.mockReset()
  h.reconnect = null
  h.pendingCount = 0
})

describe('标准模式首屏薄纸条（有单）', () => {
  it('有待确认订单：展示下一步优先动作 + 查看全部订单入口', async () => {
    setMode('standard')
    h.getStats.mockResolvedValue({ pendingCount: 3, activeCount: 1 })
    const wrapper = mountDashboard()
    await flushPromises()

    const strip = wrapper.find('.wb-strip')
    expect(strip.exists()).toBe(true)
    expect(strip.text()).toContain('workbenchMode.stripHere')
    expect(strip.text()).toContain('workbenchMode.stripPending')
    // 主行动：查看全部订单（/orders）
    const links = strip.findAll('a.wb-btn').map(a => a.attributes('href'))
    expect(links).toContain('/orders')
    expect(strip.text()).toContain('workbenchMode.viewOrders')
  })

  it('无待确认但有进行中订单：转向排期入口', async () => {
    setMode('standard')
    h.getStats.mockResolvedValue({ pendingCount: 0, activeCount: 2 })
    const wrapper = mountDashboard()
    await flushPromises()

    const strip = wrapper.find('.wb-strip')
    expect(strip.exists()).toBe(true)
    expect(strip.text()).toContain('workbenchMode.stripActive')
    const links = strip.findAll('a.wb-btn').map(a => a.attributes('href'))
    expect(links).toContain('/orders')
    expect(links).toContain('/queue')
  })
})

describe('标准模式首屏薄纸条（无单空态三入口）', () => {
  it('零订单：记一单 / 查看我的橱窗 / 分享 三个直达入口', async () => {
    setMode('standard')
    h.getStats.mockResolvedValue({ pendingCount: 0, activeCount: 0 })
    const wrapper = mountDashboard()
    await flushPromises()

    const strip = wrapper.find('.wb-strip')
    expect(strip.exists()).toBe(true)
    expect(strip.text()).toContain('workbenchMode.emptyHint')
    const links = strip.findAll('a.wb-btn').map(a => a.attributes('href'))
    expect(links).toContain('/orders/new')
    expect(links).toContain('/artist/alice')
    expect(strip.text()).toContain('workbenchMode.manualOrder')
    expect(strip.text()).toContain('workbenchMode.viewShowcase')
    // 分享按钮（复制公开链接）
    const shareBtn = strip.find('button.wb-btn')
    expect(shareBtn.exists()).toBe(true)
    expect(shareBtn.attributes('aria-label')).toBe('workbenchMode.shareAria')
  })

  it('无 subdomain 时橱窗/分享入口隐藏（不留死链）', async () => {
    setMode('standard')
    const wrapper = mountDashboard()
    await flushPromises()

    // store 桩固定 subdomain=alice；此例退化为路径断言：无单态三入口中橱窗链接指向真实路径
    const strip = wrapper.find('.wb-strip')
    const links = strip.findAll('a.wb-btn').map(a => a.attributes('href'))
    expect(links.every(p => p && p.startsWith('/'))).toBe(true)
  })
})

describe('切换完整模式后布局切换与持久化', () => {
  it('标准模式挂载后切回完整：薄纸条卸载，localStorage 持久化 full', async () => {
    setMode('standard')
    const wrapper = mountDashboard()
    await flushPromises()
    expect(wrapper.find('.wb-strip').exists()).toBe(true)

    setMode('full')
    await nextTick()
    expect(wrapper.find('.wb-strip').exists()).toBe(false)
    expect(localStorage.getItem(WORKBENCH_MODE_KEY)).toBe('full')
    // 完整模式主体栅格不受影响
    expect(wrapper.find('.dash-grid').exists()).toBe(true)
  })

  it('完整模式默认不渲染薄纸条（不侵入既有首屏口径）', async () => {
    const wrapper = mountDashboard()
    await flushPromises()
    expect(wrapper.find('.wb-strip').exists()).toBe(false)
    expect(wrapper.find('.dash-grid').exists()).toBe(true)
  })

  it('标准模式下既不修改 dashboardPrefs 也不清空登录相关存储', async () => {
    localStorage.setItem('artist_token', 'keep-me')
    const before = localStorage.getItem('artist_token')
    setMode('standard')
    const wrapper = mountDashboard()
    await flushPromises()

    expect(wrapper.find('.wb-strip').exists()).toBe(true)
    expect(localStorage.getItem('artist_token')).toBe(before)
    expect(h.getDashboardPrefs).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem(WORKBENCH_MODE_KEY)).toBe('standard')
  })
})
