// 后台布局会话强校验测试（G-1 / P2-8）
// 覆盖：/api/auth/me 401/403 → 复用登出逻辑清标记跳登录；isAdmin 与本地标记不符 → 以服务端为准修正；
//       成功 → 不跳转；ArtistLayout 留言角标带 status 过滤单请求取 total（尾巴批 F0182 返工）
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { defineComponent, h as createVNode, onMounted, reactive, type Component } from 'vue'
import { lastWorkbenchRoute } from '../../utils/workbenchContext'
import ArtistLayoutRoute from '../ArtistLayoutRoute.vue'
import { ElMessage } from 'element-plus'

// happy-dom 无 matchMedia addEventListener，补齐
if (!window.matchMedia) {
  window.matchMedia = (() => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {}
  })) as unknown as typeof window.matchMedia
}

interface ArtistProfileStub {
  id?: number
  subdomain?: string
  guestbook_enabled?: number
  statsEnabled?: boolean
  home_takedown?: { at: string; reason: string }
}

interface ArtistStoreStub {
  subdomain?: string
  artistName: string
  profile: ArtistProfileStub | null
  loggedIn: boolean
  sessionVerified: boolean
  sessionRevision: number
  isAdmin: boolean
  resetSession: () => void
  setAdminFlag: (isAdmin: boolean) => void
  applySession: (profile: { id: number; name: string; subdomain: string; qqNumber: string }, isAdmin: boolean) => void
  finishSessionVerification: () => void
  beginSessionVerification: () => void
  fetchProfile: () => Promise<unknown>
  $onAction: (callback: unknown, detached?: boolean) => void
  $subscribe: (callback: unknown, options?: unknown) => void
}

interface ThemeStoreStub {
  enterArtistScope: () => void
  leaveArtistScope: () => void
}

interface LayoutMenuGroup {
  items: Array<{ index: string }>
}

interface LayoutVm {
  menuGroups: LayoutMenuGroup[]
  pendingMsgCount: number
}

const h = vi.hoisted(() => ({
  getMe: vi.fn(),
  getProfile: vi.fn(),
  getMessages: vi.fn(),
  getStats: vi.fn(),
  getAnnouncement: vi.fn(),
  getDashboardPrefs: vi.fn(),
  fetchProfile: vi.fn(),
  privateRequest: vi.fn(),
  resetSession: vi.fn(),
  setAdminFlag: vi.fn(),
  push: vi.fn(),
  startTour: vi.fn(),
  routeName: 'ArtistDashboard',
  routePath: '/dashboard',
  artistStore: null as ArtistStoreStub | null,
  themeStore: null as ThemeStoreStub | null
}))

const capability = vi.hoisted(() => vi.fn().mockResolvedValue({ directoryEnabled: true }))
vi.mock('../../api/modules/site-capabilities', () => ({ siteCapabilitiesApi: { public: capability } }))
vi.mock('vue-router', () => ({
  useRoute: () => ({ path: h.routePath.split('?')[0], fullPath: h.routePath }),
  useRouter: () => ({
    push: h.push,
    currentRoute: { value: { name: h.routeName, meta: { requiresAdmin: h.routeName === 'AdminDashboard' } } }
  })
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: { value: 'zh-CN' } })
}))

vi.mock('../../i18n/index.js', () => ({
  default: { global: { t: (key: string) => key } },
  setLocale: vi.fn()
}))

vi.mock('../../utils/track.js', () => ({
  trackEvent: vi.fn()
}))

vi.mock('../../composables/useTour', () => ({ start: h.startTour }))

// 818-E: ArtistLayout 内挂了 TourOverlay（其 useTour 依赖真 router 实例），
// 布局会话测试不关心导览，stub 掉避免 vue-router mock 缺 createRouter
vi.mock('../artist/tour/TourOverlay.vue', () => ({ default: { name: 'TourOverlayStub', template: '<div />' } }))

vi.mock('../../api/index.js', () => ({
  authApi: { me: h.getMe },
  artistApi: {
    getMe: h.getMe,
    getProfile: h.getProfile,
    getMessages: h.getMessages,
    // REQ-043 I4: 公告入口数据（无公告 = 不显示入口）
    getAnnouncement: h.getAnnouncement,
    getDashboardPrefs: h.getDashboardPrefs,
    // I0（REQ-039）: 待确认订单角标轮询数据源
    getStats: h.getStats
  }
}))

vi.mock('../../stores/artist.js', () => ({
  useArtistStore: () => h.artistStore
}))

vi.mock('../../stores/theme.js', () => ({
  useThemeStore: () => h.themeStore
}))

vi.mock('../../components/ThemeToggle.vue', () => ({
  default: { name: 'ThemeToggle', template: '<span />' }
}))

vi.mock('../../components/artist/visual/SealStamp.vue', () => ({
  default: { name: 'SealStamp', template: '<span />' }
}))

import ArtistLayout from '../ArtistLayout.vue'
import AdminLayout from '../admin/AdminLayout.vue'

const EP_STUBS = {
  'el-container': { template: '<div><slot /></div>' },
  'el-aside': { template: '<aside><slot /></aside>' },
  'el-main': { template: '<main><slot /></main>' },
  'el-tooltip': { template: '<span><slot /></span>' },
  'el-badge': { template: '<span><slot /></span>' },
  'el-icon': { template: '<i><slot /></i>' },
  'el-button': { template: '<button><slot /></button>' },
  'el-drawer': { template: '<div><slot /><slot name="header" /></div>' },
  'el-dialog': { template: '<div><slot /></div>' },
  'el-header': { template: '<header><slot /></header>' },
  'router-link': { props: ['to'], template: '<a :href="to" @click.prevent><slot /></a>' },
  'router-view': { template: '<div />' },
  Teleport: { template: '<div><slot /></div>' }
}
const PrivateRouteStub = defineComponent({
  setup() {
    onMounted(() => h.privateRequest(h.artistStore!.profile?.id))
    return () => createVNode('div', { class: 'private-child' }, 'private')
  }
})

function freshStores() {
  h.artistStore = reactive({
    artistName: 'Alice',
    profile: null,
    loggedIn: true,
    sessionVerified: false,
    sessionRevision: 0,
    isAdmin: false,
    resetSession: h.resetSession,
    // issue #52-3：服务端修正 isAdmin 必须走 store action（内存 + 持久标记同源）
    setAdminFlag: h.setAdminFlag,
    applySession: vi.fn((profile: { id: number; subdomain: string }, isAdmin: boolean) => {
      h.artistStore!.profile = profile
      h.artistStore!.subdomain = profile.subdomain
      h.artistStore!.isAdmin = isAdmin
      h.artistStore!.loggedIn = true
      h.artistStore!.sessionVerified = true
      h.artistStore!.sessionRevision++
    }),
    finishSessionVerification: vi.fn(() => { h.artistStore!.sessionVerified = true }),
    beginSessionVerification: vi.fn(() => { h.artistStore!.sessionVerified = false; h.artistStore!.sessionRevision++ }),
    // 0817：布局 onMounted 预拉 profile（导航开关判定依赖）
    fetchProfile: h.fetchProfile,
    $onAction: vi.fn(),
    $subscribe: vi.fn()
  })
  h.themeStore = { enterArtistScope: vi.fn(), leaveArtistScope: vi.fn() }
}

const mountedWrappers: Array<{ unmount(): void }> = []

function mountLayout(component: Component) {
  const wrapper = mount(component, {
    global: {
      mocks: {
        $t: (key: string, params?: unknown) => (params ? `${key}:${JSON.stringify(params)}` : key),
        $route: { path: '/dashboard' }
      },
      stubs: EP_STUBS
    }
  })
  mountedWrappers.push(wrapper)
  return wrapper
}

function mountArtistRoute() {
  const wrapper = mount(ArtistLayoutRoute, {
    attachTo: document.body,
    global: {
      mocks: { $t: (key: string) => key, $route: { path: '/dashboard' } },
      stubs: { ...EP_STUBS, 'router-view': PrivateRouteStub }
    }
  })
  mountedWrappers.push(wrapper)
  return wrapper
}

beforeEach(() => {
  localStorage.clear()
  h.getMe.mockReset()
  h.getProfile.mockReset().mockImplementation(async () => h.artistStore!.profile)
  h.getMe.mockResolvedValue({ id: 1, name: 'Alice', subdomain: 'alice', qq_number: '', isAdmin: false })
  h.getMessages.mockReset().mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 100 })
  h.getStats.mockReset().mockResolvedValue({ pendingCount: 0 })
  h.getAnnouncement.mockReset().mockResolvedValue(null)
  h.getDashboardPrefs.mockReset().mockResolvedValue({ pageAlign: 'center', pageMax: 1350 })
  h.fetchProfile.mockReset().mockResolvedValue(undefined)
  h.privateRequest.mockReset()
  h.resetSession.mockReset()
  h.resetSession.mockImplementation(() => {
    h.artistStore!.sessionRevision++
    h.artistStore!.loggedIn = false
    h.artistStore!.sessionVerified = false
    h.artistStore!.profile = null
    h.artistStore!.isAdmin = false
  })
  h.setAdminFlag.mockReset().mockImplementation((value: boolean) => { h.artistStore!.isAdmin = value })
  vi.spyOn(ElMessage, 'warning').mockImplementation(() => ({ close: vi.fn() }))
  h.push.mockReset()
  h.routeName = 'ArtistDashboard'
  h.routePath = '/dashboard'
  freshStores()
})

afterEach(() => {
  // I0（REQ-039）: ArtistLayout 新增 5 分钟轮询，卸载组件释放 interval，避免测试挂起
  for (const w of mountedWrappers.splice(0)) w.unmount()
  vi.restoreAllMocks()
})

describe('ArtistLayout 会话强校验（G-1）', () => {
  it('冷启动有账号筛选偏好时先核对资料，首个订单子页只挂载 B', async () => {
    h.routePath = '/orders'
    localStorage.setItem('orderlist_filter_memory:1', JSON.stringify({ filter: 'confirmed', composite: '' }))
    const bob = { id: 2, name: 'Bob', subdomain: 'bob' }
    h.getMe.mockResolvedValueOnce({ id: 1, subdomain: 'alice' }).mockResolvedValueOnce(bob)
    h.getProfile.mockResolvedValueOnce(bob)
    mountArtistRoute()
    await flushPromises()
    expect(h.privateRequest).toHaveBeenCalledExactlyOnceWith(2)
    expect(h.getMe).toHaveBeenCalledTimes(2)
  })

  it('补全资料发现换号后自动重新核验，旧请求不阻塞新账号资料', async () => {
    h.routePath = '/orders'
    let finish!: () => void
    h.fetchProfile.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
    const wrapper = mountArtistRoute()
    await flushPromises()
    expect(h.fetchProfile).toHaveBeenCalledTimes(1)
    h.getMe.mockResolvedValueOnce({ id: 2, subdomain: 'bob', name: 'Bob' })
    h.artistStore!.beginSessionVerification()
    await flushPromises()
    expect(h.getMe).toHaveBeenCalledTimes(2)
    expect(h.fetchProfile).toHaveBeenCalledTimes(2)
    finish()
    await flushPromises()
    expect(wrapper.get('.avatar-link').attributes('href')).toBe('/artist/bob')
  })

  it('旧核验返回 A，完整资料已是 B，只有 B 的新核验能放行子页和轮询', async () => {
    const alice = { id: 1, subdomain: 'alice', guestbook_enabled: 1 }
    const bob = { id: 2, subdomain: 'bob', guestbook_enabled: 1 }
    h.artistStore!.profile = alice
    let release!: (value: unknown) => void
    h.getMe.mockResolvedValueOnce(alice).mockReturnValueOnce(new Promise(resolve => { release = resolve }))
    h.getProfile.mockResolvedValueOnce(bob)
    const wrapper = mountArtistRoute()
    await flushPromises()
    expect(h.privateRequest).not.toHaveBeenCalled()
    expect(h.getStats).not.toHaveBeenCalled()
    expect(wrapper.find('.showcase-nav').exists()).toBe(false)
    expect(h.getMe).toHaveBeenCalledTimes(2)
    release(bob)
    await flushPromises()
    expect(h.privateRequest).toHaveBeenCalledExactlyOnceWith(2)
    expect(h.getStats).toHaveBeenCalledTimes(1)
    expect(wrapper.get('.avatar-link').attributes('href')).toBe('/artist/bob')
  })

  it('两次核验均与资料身份冲突时保持隔离，允许重试', async () => {
    h.artistStore!.profile = { id: 1, subdomain: 'alice' }
    h.getProfile.mockResolvedValue({ id: 2, subdomain: 'bob' })
    const wrapper = mountArtistRoute()
    await flushPromises()
    expect(h.privateRequest).not.toHaveBeenCalled()
    expect(h.getMe).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.session-verification-retry').exists()).toBe(true)
    expect(h.resetSession).not.toHaveBeenCalled()
  })

  it.each(['visibilitychange', 'pageshow', 'storage'])('已核验订单页收到 %s 后隔离旧页面，核验成功才恢复轮询', async event => {
    h.routePath = '/orders'
    const wrapper = mountArtistRoute()
    await flushPromises()
    expect(h.privateRequest).toHaveBeenCalledExactlyOnceWith(1)
    let release!: (value: unknown) => void
    h.getMe.mockReturnValueOnce(new Promise(resolve => { release = resolve }))
    if (event === 'storage') window.dispatchEvent(new StorageEvent('storage', { key: 'artist_session_change' }))
    else if (event === 'pageshow') window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
    else document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    expect(wrapper.find('.private-child').exists()).toBe(false)
    expect(h.getMe).toHaveBeenCalledTimes(2)
    expect(h.getStats).toHaveBeenCalledTimes(1)
    expect(h.getMessages).toHaveBeenCalledTimes(1)
    release({ id: 2, subdomain: 'bob', name: 'Bob' })
    await flushPromises()
    expect(h.privateRequest.mock.calls).toEqual([[1], [2]])
    expect(h.getStats).toHaveBeenCalledTimes(2)
    expect(wrapper.get('.avatar-link').attributes('href')).toBe('/artist/bob')
  })

  it('me 401 → 复用登出逻辑（清标记 + 跳登录）', async () => {
    localStorage.setItem('artist_logged_in', '1')
    h.getMe.mockRejectedValue(Object.assign(new Error('unauth'), { status: 401 }))

    await mountLayout(ArtistLayout)
    await flushPromises()

    expect(h.resetSession).toHaveBeenCalledTimes(1)
    expect(h.push).toHaveBeenCalledWith({ name: 'ArtistLogin' })
    expect(h.artistStore!.isAdmin).toBe(false)
  })

  it('me 403 → 同样登出跳转', async () => {
    localStorage.setItem('artist_logged_in', '1')
    h.getMe.mockRejectedValue(Object.assign(new Error('forbidden'), { status: 403 }))

    await mountLayout(ArtistLayout)
    await flushPromises()

    expect(h.resetSession).toHaveBeenCalledTimes(1)
    expect(h.push).toHaveBeenCalledWith({ name: 'ArtistLogin' })
  })

  it('isAdmin 与本地标记不符 → 以服务端为准，走 setAdminFlag 同步持久标记（issue #52-3）', async () => {
    localStorage.setItem('artist_logged_in', '1')
    localStorage.setItem('artist_is_admin', '0')
    h.artistStore!.profile = { id: 1, subdomain: 'alice', guestbook_enabled: 1, statsEnabled: true }
    h.getMe.mockResolvedValue({ id: 1, name: 'Alice', subdomain: 'alice', qq_number: '', isAdmin: true })

    await mountLayout(ArtistLayout)
    await flushPromises()

    // 修订 REQ-043 I6-e：只改内存会让被提权/降级者下次刷新又拿旧标记过守卫
    expect(h.setAdminFlag).toHaveBeenCalledWith(true)
    expect(h.push).not.toHaveBeenCalled()
  })

  it('成功且标记一致 → 不跳转不登出，也不重写持久标记', async () => {
    localStorage.setItem('artist_logged_in', '1')
    localStorage.setItem('artist_is_admin', '0')
    h.getMe.mockResolvedValue({ id: 1, name: 'Alice', subdomain: 'alice', qq_number: '', isAdmin: false })

    await mountLayout(ArtistLayout)
    await flushPromises()

    expect(h.artistStore!.isAdmin).toBe(false)
    expect(h.setAdminFlag).not.toHaveBeenCalled()
    expect(localStorage.getItem('artist_is_admin')).toBe('0')
    expect(h.resetSession).not.toHaveBeenCalled()
    expect(h.push).not.toHaveBeenCalled()
  })

  it('留言角标带 status 过滤单请求取 total（尾巴批 F0182 返工）', async () => {
    localStorage.setItem('artist_logged_in', '1')
    h.getMe.mockResolvedValue({ id: 1, name: 'Alice', subdomain: 'alice', qq_number: '', isAdmin: false })
    h.getMessages.mockResolvedValue({
      items: [{ id: 1, status: 'pending' }],
      total: 2,
      page: 1,
      pageSize: 1
    })

    const wrapper = await mountLayout(ArtistLayout)
    await flushPromises()

    // F0182 返工：角标不再全量翻页，单请求带 status 过滤直接读 total
    expect(h.getMessages).toHaveBeenCalledWith({ page: 1, pageSize: 1, status: 'pending' })
    expect(h.getMessages).toHaveBeenCalledTimes(1)
    expect((wrapper.vm as unknown as LayoutVm).pendingMsgCount).toBe(2)
    expect(wrapper.exists()).toBe(true)
  })

  it('F0183 返工: 待审超 100 条仍单请求不低估（服务端 status 过滤取 total）', async () => {
    localStorage.setItem('artist_logged_in', '1')
    h.getMe.mockResolvedValue({ id: 1, name: 'Alice', subdomain: 'alice', qq_number: '', isAdmin: false })
    h.getMessages.mockResolvedValue({
      items: [{ id: 1, status: 'pending' }],
      total: 150,
      page: 1,
      pageSize: 1
    })

    const wrapper = await mountLayout(ArtistLayout)
    await flushPromises()
    // 关键回归点：旧口径超 100 必发第 2 页翻页累计；新口径单请求即准确
    expect(h.getMessages).toHaveBeenCalledTimes(1)
    expect((wrapper.vm as unknown as LayoutVm).pendingMsgCount).toBe(150)
  })

  it('820-L：留言关闭 → 菜单过滤 /guestbook 且角标不发请求', async () => {
    localStorage.setItem('artist_logged_in', '1')
    h.getMe.mockResolvedValue({ id: 1, name: 'Alice', subdomain: 'alice', qq_number: '', isAdmin: false })
    h.artistStore!.profile = { id: 1, subdomain: 'alice', guestbook_enabled: 0, statsEnabled: true }

    const wrapper = await mountLayout(ArtistLayout)
    await flushPromises()

    const paths = (wrapper.vm as unknown as LayoutVm).menuGroups.flatMap(g => g.items.map(i => i.index))
    expect(paths).not.toContain('/guestbook')
    expect(paths).toContain('/stats')
    // 关闭时角标轮询直接短路，不请求留言列表
    expect(h.getMessages).not.toHaveBeenCalled()
    expect((wrapper.vm as unknown as LayoutVm).pendingMsgCount).toBe(0)
  })

  it('820-L：统计未开（默认）→ 菜单过滤 /stats；开启后恢复', async () => {
    localStorage.setItem('artist_logged_in', '1')
    h.getMe.mockResolvedValue({ id: 1, name: 'Alice', subdomain: 'alice', qq_number: '', isAdmin: false })
    h.artistStore!.profile = { id: 1, subdomain: 'alice', guestbook_enabled: 1, statsEnabled: false }

    const wrapper = await mountLayout(ArtistLayout)
    await flushPromises()

    const paths = (wrapper.vm as unknown as LayoutVm).menuGroups.flatMap(g => g.items.map(i => i.index))
    expect(paths).not.toContain('/stats')
    expect(paths).toContain('/guestbook')

    // 管理员开启后导航恢复（mock store 为普通对象无响应式，重挂载验证）
    h.artistStore!.profile = { id: 1, subdomain: 'alice', guestbook_enabled: 1, statsEnabled: true }
    const wrapper2 = await mountLayout(ArtistLayout)
    await flushPromises()
    const paths2 = (wrapper2.vm as unknown as LayoutVm).menuGroups.flatMap(g => g.items.map(i => i.index))
    expect(paths2).toContain('/stats')
  })

  it('0817 报障：profile 未加载（未知态）→ /stats 按「未开」隐藏且预拉 profile', async () => {
    localStorage.setItem('artist_logged_in', '1')
    h.getMe.mockResolvedValue({ id: 1, name: 'Alice', subdomain: 'alice', qq_number: '', isAdmin: false })
    // freshStores 默认 profile: null —— 刷新/直达首载的真实形态

    const wrapper = await mountLayout(ArtistLayout)
    await flushPromises()

    const paths = (wrapper.vm as unknown as LayoutVm).menuGroups.flatMap(g => g.items.map(i => i.index))
    expect(paths).not.toContain('/stats')
    // 留言默认开：未知态维持显示（两向各自对齐默认值口径）
    expect(paths).toContain('/guestbook')
    // 布局预拉 profile 缩短未知窗口期
    expect(h.fetchProfile).toHaveBeenCalled()
  })

  it('待确认订单角标轮询读取 getStats.pendingCount（I0/REQ-039）', async () => {
    localStorage.setItem('artist_logged_in', '1')
    h.getMe.mockResolvedValue({ id: 1, name: 'Alice', subdomain: 'alice', qq_number: '', isAdmin: false })
    h.getStats.mockResolvedValue({ pendingCount: 3 })

    const wrapper = await mountLayout(ArtistLayout)
    await flushPromises()

    expect(h.getStats).toHaveBeenCalled()
    expect(wrapper.exists()).toBe(true)
  })
})

describe('AdminLayout 会话强校验（G-1）', () => {
  it('管理页入口从管理员切到普通画师时提示并强制回工作台', async () => {
    h.routeName = 'AdminDashboard'
    h.artistStore!.isAdmin = true
    h.artistStore!.profile = { id: 7, subdomain: 'alice' }
    h.getMe.mockResolvedValue({ id: 8, name: 'Beatrice', subdomain: 'bea', qq_number: '', isAdmin: false })
    mountLayout(AdminLayout)
    await flushPromises()
    expect(h.artistStore!.profile?.id).toBe(8)
    expect(h.artistStore!.isAdmin).toBe(false)
    expect(ElMessage.warning).toHaveBeenCalledWith('router.insufficientPermission')
    expect(h.push).toHaveBeenCalledWith({ name: 'ArtistDashboard' })
  })

  it('me 401 → 复用登出逻辑（清标记 + 跳登录）', async () => {
    localStorage.setItem('artist_logged_in', '1')
    h.routeName = 'AdminDashboard'
    h.getMe.mockRejectedValue(Object.assign(new Error('unauth'), { status: 401 }))

    await mountLayout(AdminLayout)
    await flushPromises()

    expect(h.resetSession).toHaveBeenCalledTimes(1)
    expect(h.push).toHaveBeenCalledWith({ name: 'ArtistLogin' })
  })

  it('isAdmin 与本地标记不符 → 以服务端为准，走 setAdminFlag 同步持久标记（issue #52-3）', async () => {
    localStorage.setItem('artist_logged_in', '1')
    localStorage.setItem('artist_is_admin', '1')
    h.artistStore!.isAdmin = true
    h.artistStore!.profile = { id: 1, subdomain: 'alice', guestbook_enabled: 1, statsEnabled: true }
    h.getMe.mockResolvedValue({ id: 1, name: 'Alice', subdomain: 'alice', qq_number: '', isAdmin: false })

    await mountLayout(AdminLayout)
    await flushPromises()

    expect(h.setAdminFlag).toHaveBeenCalledWith(false)
    expect(h.resetSession).not.toHaveBeenCalled()
  })
})

it('常驻文字导航与头像指向本人，复核关闭后只保留工作台与本人', async () => {
  h.artistStore!.subdomain = 'alice'
  h.artistStore!.profile = { id: 7, subdomain: 'alice', guestbook_enabled: 1, statsEnabled: true }
  h.getMe.mockResolvedValue({ id: 7, name: 'Alice', subdomain: 'alice', qq_number: '', isAdmin: false })
  const w = mountLayout(ArtistLayout)
  expect(w.find('.showcase-nav a[href="/artists"]').exists()).toBe(false)
  await flushPromises()
  const destinations = () => w.findAll('.showcase-nav a').map(a => a.attributes('href'))
  expect(destinations()).toEqual(['/dashboard', '/artist/alice', '/artists'])
  expect(w.get('.avatar-link').attributes('href')).toBe('/artist/alice')
  expect(w.get('.showcase-nav').text()).toContain('showcaseNav.mine')
  capability.mockResolvedValueOnce({ directoryEnabled: false })
  document.dispatchEvent(new Event('visibilitychange'))
  await flushPromises()
  expect(destinations()).toEqual(['/dashboard', '/artist/alice'])
})

it('服务端身份核验完成前隐藏旧本人链接并阻止资料请求，确认后使用服务端账号', async () => {
  h.artistStore!.profile = { id: 7, subdomain: 'alice', guestbook_enabled: 1, statsEnabled: true }
  h.artistStore!.loggedIn = true
  h.artistStore!.sessionVerified = false
  h.getMe.mockImplementation(() => new Promise(resolve => {
    window.setTimeout(() => resolve({ id: 8, name: 'Beatrice', subdomain: 'bea', qq_number: '', isAdmin: false }), 20)
  }))
  h.fetchProfile.mockImplementation(async () => {
    h.artistStore!.profile = { id: 8, subdomain: 'bea', guestbook_enabled: 1, statsEnabled: true }
    h.artistStore!.subdomain = 'bea'
  })

  const w = mountLayout(ArtistLayout)
  expect(w.find('.showcase-nav').exists()).toBe(false)
  expect(w.find('.avatar-link').exists()).toBe(false)
  expect(h.fetchProfile).not.toHaveBeenCalled()
  expect(h.getDashboardPrefs).not.toHaveBeenCalled()
  expect(h.getAnnouncement).not.toHaveBeenCalled()
  expect(h.getStats).not.toHaveBeenCalled()
  expect(h.getMessages).not.toHaveBeenCalled()

  await new Promise(resolve => window.setTimeout(resolve, 30))
  await flushPromises()

  expect(h.artistStore!.profile?.id).toBe(8)
  expect(w.find('.showcase-nav a[href="/artist/bea"]').exists()).toBe(true)
  expect(w.find('.showcase-nav a[href="/artist/alice"]').exists()).toBe(false)
  expect(h.fetchProfile).toHaveBeenCalledTimes(1)
  expect(h.getDashboardPrefs).toHaveBeenCalledTimes(1)
  expect(h.getAnnouncement).toHaveBeenCalledTimes(1)
  expect(h.getStats).toHaveBeenCalledTimes(1)
  expect(h.getMessages).toHaveBeenCalledTimes(1)
})

it('冷启动订单页资料加载较慢时点击逛逛，来源仍绑定到已核验账号', async () => {
  h.routePath = '/orders?status=confirmed'
  h.artistStore!.profile = null
  h.artistStore!.loggedIn = true
  h.fetchProfile.mockImplementation(() => new Promise(() => undefined))

  const w = mountArtistRoute()
  await flushPromises()

  expect(h.artistStore!.applySession).toHaveBeenCalledWith({ id: 1, name: 'Alice', subdomain: 'alice', qqNumber: '' }, false, false)
  expect(h.fetchProfile).toHaveBeenCalledTimes(1)
  await w.get('.showcase-nav a[href="/artists"]').trigger('click')
  expect(lastWorkbenchRoute(1)).toBe('/orders?status=confirmed')
})

it('真实布局入口在会话核验暂时失败时隐藏旧本人链接和私有子页，提供可重试恢复', async () => {
  h.artistStore!.profile = {
    id: 7, subdomain: 'alice', guestbook_enabled: 1, statsEnabled: true,
    home_takedown: { at: '2026-12-01', reason: '旧账号下架原因' }
  }
  h.artistStore!.subdomain = 'alice'
  h.artistStore!.loggedIn = true
  h.artistStore!.sessionVerified = true
  h.getMe
    .mockRejectedValueOnce(Object.assign(new Error('service unavailable'), { status: 503 }))
    .mockResolvedValueOnce({ id: 8, name: 'Beatrice', subdomain: 'bea', qq_number: '', isAdmin: false })

  const wrapper = mountArtistRoute()
  await flushPromises()

  expect(wrapper.find('.home-takedown-banner').exists()).toBe(false)
  expect(wrapper.find('.private-child').exists()).toBe(false)
  expect(wrapper.find('.showcase-nav').exists()).toBe(false)
  expect(wrapper.find('.avatar-link').exists()).toBe(false)
  expect(h.fetchProfile).not.toHaveBeenCalled()
  expect(h.getDashboardPrefs).not.toHaveBeenCalled()
  expect(h.getAnnouncement).not.toHaveBeenCalled()
  expect(h.getStats).not.toHaveBeenCalled()
  expect(h.getMessages).not.toHaveBeenCalled()
  expect(h.privateRequest).not.toHaveBeenCalled()
  expect(wrapper.text()).toContain('sessionVerification.failed')
  const retry = wrapper.find('button[aria-label="sessionVerification.retry"]')
  expect(retry.exists()).toBe(true)
  expect(retry.element.tagName).toBe('BUTTON')
  expect(retry.attributes('type')).toBe('button')
  expect(retry.element.hasAttribute('disabled')).toBe(false)
  const button = wrapper.get<HTMLButtonElement>('button.session-verification-retry').element
  expect(button.tabIndex).toBe(0)
  button.focus()
  expect(document.activeElement).toBe(button)

  await retry.trigger('click')
  await flushPromises()

  expect(h.getMe).toHaveBeenCalledTimes(2)
  expect(wrapper.find('.session-verification-error').exists()).toBe(false)
  expect(wrapper.find('.private-child').exists()).toBe(true)
  expect(wrapper.find('.showcase-nav a[href="/artist/bea"]').exists()).toBe(true)
  expect(wrapper.find('.showcase-nav a[href="/artist/alice"]').exists()).toBe(false)
  expect(h.fetchProfile).toHaveBeenCalledTimes(1)
  expect(h.getDashboardPrefs).toHaveBeenCalledTimes(1)
  expect(h.getStats).toHaveBeenCalledTimes(1)
  expect(h.getMessages).toHaveBeenCalledTimes(1)
  expect(h.privateRequest).toHaveBeenCalledTimes(1)
  expect(h.privateRequest).toHaveBeenCalledWith(8)
  expect(h.getAnnouncement).toHaveBeenCalledTimes(1)
})

it('断网后回到前台仅重试一次，核验未完成时不启动私有请求或轮询', async () => {
  h.artistStore!.profile = { id: 7, subdomain: 'alice', guestbook_enabled: 1 }
  h.artistStore!.subdomain = 'alice'
  let finish!: (value: unknown) => void
  h.getMe.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const interval = vi.spyOn(globalThis, 'setInterval')
  const wrapper = mountArtistRoute()
  await flushPromises()
  expect(wrapper.get('[role="alert"]').text()).toContain('sessionVerification.failed')
  expect(h.getMe).toHaveBeenCalledTimes(1)

  document.dispatchEvent(new Event('visibilitychange'))
  document.dispatchEvent(new Event('visibilitychange'))
  await flushPromises()
  expect(h.getMe).toHaveBeenCalledTimes(2)
  expect(wrapper.get<HTMLButtonElement>('.session-verification-retry').element.disabled).toBe(true)
  expect(wrapper.find('a[href="/artist/alice"]').exists()).toBe(false)
  expect(wrapper.find('.private-child').exists()).toBe(false)
  expect(h.privateRequest).not.toHaveBeenCalled()
  expect(h.fetchProfile).not.toHaveBeenCalled()
  expect(h.getDashboardPrefs).not.toHaveBeenCalled()
  expect(h.getAnnouncement).not.toHaveBeenCalled()
  expect(h.getStats).not.toHaveBeenCalled()
  expect(h.getMessages).not.toHaveBeenCalled()
  expect(interval.mock.calls.filter(([, delay]) => delay === 300_000)).toHaveLength(0)

  finish({ id: 8, name: 'Beatrice', subdomain: 'bea', qq_number: '', isAdmin: false })
  await flushPromises()
  expect(wrapper.find('.session-verification-error').exists()).toBe(false)
  expect(wrapper.get('.avatar-link').attributes('href')).toBe('/artist/bea')
  expect(h.privateRequest).toHaveBeenCalledExactlyOnceWith(8)
  expect(h.fetchProfile).toHaveBeenCalledTimes(1)
  expect(h.getStats).toHaveBeenCalledTimes(1)
  expect(h.getMessages).toHaveBeenCalledTimes(1)
  expect(interval.mock.calls.filter(([, delay]) => delay === 300_000)).toHaveLength(1)
})

it('布局重试等待时禁用重复操作，布局离开后忽略迟到核验响应', async () => {
  h.artistStore!.profile = { id: 7, subdomain: 'alice', guestbook_enabled: 1, statsEnabled: true }
  h.artistStore!.subdomain = 'alice'
  h.getMe.mockRejectedValueOnce(Object.assign(new Error('offline'), { status: 503 }))
  let resolveRetry: ((value: unknown) => void) | undefined
  h.getMe.mockImplementationOnce(() => new Promise(resolve => { resolveRetry = resolve }))
  const wrapper = mountArtistRoute()
  await flushPromises()

  const retry = wrapper.find('button[aria-label="sessionVerification.retry"]')
  await retry.trigger('click')
  await flushPromises()
  expect(h.getMe).toHaveBeenCalledTimes(2)
  expect(wrapper.find('button[aria-label="sessionVerification.retry"]').element.hasAttribute('disabled')).toBe(true)
  await retry.trigger('click')
  expect(h.getMe).toHaveBeenCalledTimes(2)

  mountedWrappers.pop()!.unmount()
  resolveRetry?.({ id: 8, name: 'Beatrice', subdomain: 'bea', qq_number: '', isAdmin: false })
  await flushPromises()

  expect(h.artistStore!.profile).toEqual({ id: 7, subdomain: 'alice', guestbook_enabled: 1, statsEnabled: true })
  expect(h.artistStore!.sessionVerified).toBe(false)
  expect(h.fetchProfile).not.toHaveBeenCalled()
  expect(h.getDashboardPrefs).not.toHaveBeenCalled()
})

it.each(['退出', 'applySession'] as const)('重试期间%s后丢弃迟到的旧身份核验响应', async (changeSession) => {
  h.artistStore!.profile = { id: 7, subdomain: 'alice', guestbook_enabled: 1, statsEnabled: true }
  h.artistStore!.subdomain = 'alice'
  h.getMe.mockRejectedValueOnce(Object.assign(new Error('offline'), { status: 503 }))
  let resolveRetry: ((value: unknown) => void) | undefined
  h.getMe.mockImplementationOnce(() => new Promise(resolve => { resolveRetry = resolve }))

  const wrapper = mountArtistRoute()
  await flushPromises()
  await wrapper.get('button[aria-label="sessionVerification.retry"]').trigger('click')
  await flushPromises()

  expect(h.getMe).toHaveBeenCalledTimes(2)
  if (changeSession === '退出') {
    h.artistStore!.resetSession()
  } else {
    h.artistStore!.applySession(
      { id: 9, name: 'Carol', subdomain: 'carol', qqNumber: '' },
      false
    )
  }
  await flushPromises()
  expect(wrapper.find('.session-verification-error').exists()).toBe(false)
  resolveRetry?.({ id: 8, name: 'Beatrice', subdomain: 'bea', qq_number: '', isAdmin: false })
  await flushPromises()

  expect(h.artistStore!.profile?.id).toBe(changeSession === '退出' ? undefined : 9)
  expect(h.artistStore!.profile?.subdomain).toBe(changeSession === '退出' ? undefined : 'carol')
  expect(h.fetchProfile).not.toHaveBeenCalled()
  expect(h.getDashboardPrefs).not.toHaveBeenCalled()
  expect(h.getAnnouncement).not.toHaveBeenCalled()
  expect(h.getStats).not.toHaveBeenCalled()
  expect(h.getMessages).not.toHaveBeenCalled()
  if (changeSession === '退出') {
    expect(h.privateRequest).not.toHaveBeenCalled()
    expect(wrapper.find('.private-child').exists()).toBe(false)
  } else {
    // applySession 开启的是新会话，其私有子页可挂载；只有旧 auth/me 响应必须被丢弃。
    expect(h.privateRequest).toHaveBeenCalledTimes(1)
    expect(h.privateRequest).toHaveBeenCalledWith(9)
    expect(wrapper.find('.private-child').exists()).toBe(true)
  }
})
