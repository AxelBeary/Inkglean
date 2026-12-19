import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { ref } from 'vue'
import { useQueueTimeline } from '../../composables/useQueueTimeline'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import {
  ElInput, ElPagination, ElRadioButton, ElRadioGroup, ElTable, ElTableColumn, ElTabs, ElTabPane
} from 'element-plus'
import { useArtistStore } from '../../stores/artist'
import { bindWorkbenchSession, lastWorkbenchRoute, rememberWorkbenchRoute, workbenchContext } from '../workbenchContext'
import ArtistLayoutRoute from '../../components/ArtistLayoutRoute.vue'
import OrderList from '../../views/artist/OrderList.vue'
import QueueBoard from '../../views/artist/QueueBoard.vue'
import Dashboard from '../../views/artist/Dashboard.vue'

const api = vi.hoisted(() => ({
  getProfile: vi.fn(), getOrders: vi.fn(), getQueue: vi.fn(),
  getDashboardPrefs: vi.fn(), getStats: vi.fn(), updateDeadline: vi.fn(), updateStartDate: vi.fn()
}))
vi.mock('../../api/index', () => ({ artistApi: api, authApi: {} }))
vi.mock('../../components/ArtistLayout.vue', () => ({
  default: { template: '<main class="el-main main-content"><div><slot /></div></main>' }
}))
vi.mock('../../utils/reconnect', () => ({ subscribeReconnect: () => () => {} }))
const alice = { id: 7, name: 'A', subdomain: 'alice', qqNumber: '' }
const bob = { ...alice, id: 8, subdomain: 'bob' }
const row = { id: 12, order_no: 'A012', status: 'wip', priority: 'medium', created_at: '2026-12-01 10:00' }

enableAutoUnmount(afterEach)
beforeEach(() => {
  vi.resetAllMocks()
  setActivePinia(createPinia())
  useArtistStore().applySession(alice, false)
  api.getProfile.mockResolvedValue(alice)
  api.getOrders.mockResolvedValue({ items: [row], total: 160 })
  api.getQueue.mockResolvedValue([])
  api.getDashboardPrefs.mockResolvedValue(null)
  api.getStats.mockResolvedValue({})
})
afterEach(() => {
  window.scrollTo(0, 0)
  localStorage.clear()
  sessionStorage.clear()
})

async function openPage(path: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: ArtistLayoutRoute, children: [
        { path: 'orders', component: OrderList },
        { path: 'orders/:id', component: { template: '<div />' } },
        { path: 'queue', component: QueueBoard },
        { path: 'dashboard', component: Dashboard }
      ] },
      { path: '/artists', component: { template: '<div />' } }
    ]
  })
  await router.push(path)
  const wrapper = mount(RouterView, {
    attachTo: document.body,
    global: {
      plugins: [router, createI18n({ legacy: false, globalInjection: false, missingWarn: false, fallbackWarn: false })],
      mocks: { $t: (key: string, args?: { y?: number; m?: number }) =>
        args?.m ? [args.y, args.m].join('-') : key },
      components: { ElInput, ElPagination, ElRadioButton, ElRadioGroup, ElTable, ElTableColumn, ElTabs, ElTabPane },
      directives: { loading: () => {} },
      stubs: {
        ElButton: { template: '<button><slot /></button>' }, ElTooltip: true, ElDialog: true,
        ElTag: true, ElProgress: true, ElImage: true, ElDatePicker: true, ElCard: true,
        InkEmpty: true, HySkeleton: true, Search: true, QueueBoardList: true, UndoToast: true,
        QuietNote: true, GreetingNote: true, PlaqueStatus: true, StatCards: true, SchedulePanels: true,
        LedgerTodo: true, ActivityFeed: true, DashboardAnnouncementCard: true, OnboardingCard: true,
        QuickActions: true, GuestbookReviewCard: true
      }
    }
  })
  await flushPromises()
  async function leave() {
    rememberWorkbenchRoute(router.currentRoute.value.fullPath, alice.id)
    await router.push('/artists')
    await flushPromises()
    expect(wrapper.find('.main-content').exists()).toBe(false)
  }
  async function resume() {
    await router.push(lastWorkbenchRoute(alice.id))
    await flushPromises()
  }
  return { wrapper, router, leave, resume }
}

describe('工作台返回地址', () => {
  it('只收后台白名单及单一合法参数，丢弃搜索、片段、外站和私有路径', () => {
    bindWorkbenchSession(useArtistStore())
    for (const [source, expected] of [
      ['/orders/42?from=queue&q=hidden#private', '/orders/42?from=queue'],
      ['/orders/42?from=orders&from=dashboard', '/orders/42'],
      ['/orders/42?from=unknown', '/orders/42'],
      ['/settings?tab=showcase&extra=private', '/settings?tab=showcase'],
      ['/settings?tab=other', '/settings'], ['/preferences?q=hidden', '/preferences'],
      ['/orders?status=active&q=hidden', '/orders?status=active'],
      ['/tools/clients?name=hidden', '/tools/clients'], ['/tools/image-resize', '/tools/image-resize'],
      ['/tools/unknown', '/dashboard'], ['/orders/new', '/dashboard'], ['/orders/42/a', '/dashboard'],
      ['/track/private', '/dashboard'], ['/delivery/private', '/dashboard'], ['/artists', '/dashboard'],
      ['//other/orders', '/dashboard'], ['/tools/../queue', '/dashboard']
    ]) {
      rememberWorkbenchRoute(source, alice.id)
      expect(lastWorkbenchRoute(alice.id), source).toBe(expected)
      expect(lastWorkbenchRoute(bob.id)).toBe('/dashboard')
    }
  })

  it('公开页期间重登同号、注销、换号和资料失效都清空上次位置', async () => {
    const { leave } = await openPage('/orders')
    await leave()
    const artist = useArtistStore()
    expect(lastWorkbenchRoute(alice.id)).toBe('/orders')
    artist.applySession(alice, false)
    expect(lastWorkbenchRoute(alice.id)).toBe('/dashboard')
    rememberWorkbenchRoute('/queue', alice.id)
    artist.resetSession()
    rememberWorkbenchRoute('/queue', alice.id)
    expect(lastWorkbenchRoute(alice.id)).toBe('/dashboard')
    artist.applySession(bob, false)
    rememberWorkbenchRoute('/orders', bob.id)
    rememberWorkbenchRoute('/queue', alice.id)
    expect(lastWorkbenchRoute(bob.id)).toBe('/orders')
    artist.profile = null
    artist.profile = bob
    expect(lastWorkbenchRoute(bob.id)).toBe('/dashboard')
  })
})

describe('工作台页面卸载再进入', () => {
  it('离开订单页先取滚动，返回时恢复全局守卫改变布局前的位置', async () => {
    const { router, wrapper, leave, resume } = await openPage('/orders?status=active')
    const main = () => wrapper.get<HTMLElement>('.main-content').element
    main().scrollTop = 84
    window.scrollTo(0, 360)
    // 真实路由在 beforeEach 摘除画师主题，浏览器随之调整滚动锚点。
    router.beforeEach(to => {
      if (to.path === '/artists') {
        window.scrollTo(0, 351)
        main().scrollTop = 0
      }
    })
    await leave()
    expect(workbenchContext().scroll.get('/orders')).toEqual({ main: 84, windowY: 360 })
    window.scrollTo(0, 0)
    await resume()
    await new Promise(requestAnimationFrame)
    expect(window.scrollY).toBe(360)
    expect(main().scrollTop).toBe(84)
  })

  it('返回订单等待数据时用户主动滚动，加载完毕不再抢回位置', async () => {
    const { wrapper, leave, resume } = await openPage('/orders')
    const main = () => wrapper.get<HTMLElement>('.main-content').element
    main().scrollTop = 84
    window.scrollTo(0, 360)
    await leave()
    window.scrollTo(0, 0)
    let finish!: () => void
    api.getOrders.mockReturnValueOnce(new Promise(resolve => {
      finish = () => resolve({ items: [row], total: 1 })
    }))
    await resume()
    window.dispatchEvent(new Event('wheel'))
    main().scrollTop = 17
    window.scrollTo(0, 23)
    finish()
    await flushPromises()
    await new Promise(requestAnimationFrame)
    expect(main().scrollTop).toBe(17)
    expect(window.scrollY).toBe(23)
  })

  it('离开守卫与卸载之间换号，旧订单页不得把快照写入新身份', async () => {
    const { router, wrapper, leave } = await openPage('/orders')
    const artist = useArtistStore()
    const previous = workbenchContext()
    wrapper.get<HTMLElement>('.main-content').element.scrollTop = 84
    router.beforeEach(() => {
      artist.applySession(bob, false)
      artist.beginSessionVerification()
    })
    await leave()
    expect(workbenchContext()).not.toBe(previous)
    expect(workbenchContext().artistId).toBe(bob.id)
    expect(workbenchContext().scroll.has('/orders')).toBe(false)
    expect(workbenchContext().orders).toBeUndefined()
    expect(lastWorkbenchRoute(bob.id)).toBe('/dashboard')
  })

  it('取消离开后再次导航，以第二次离开的位置为准', async () => {
    const { router, wrapper, leave } = await openPage('/orders')
    const main = wrapper.get<HTMLElement>('.main-content').element
    main.scrollTop = 12
    const unblock = router.beforeEach(() => false)
    await router.push('/artists')
    expect(router.currentRoute.value.path).toBe('/orders')
    unblock()
    main.scrollTop = 93
    await leave()
    expect(workbenchContext().scroll.get('/orders')?.main).toBe(93)
  })

  it('导航被取消后直接卸载，仍保存卸载时的新位置', async () => {
    const { router, wrapper } = await openPage('/orders')
    window.scrollTo(0, 360)
    router.beforeEach(() => false)
    await router.push('/artists')
    window.scrollTo(0, 127)
    wrapper.unmount()
    expect(workbenchContext().scroll.get('/orders')?.windowY).toBe(127)
  })

  it('列表进详情先保存列表位置，在路由平滑回顶前归零', async () => {
    const { router, wrapper } = await openPage('/orders')
    window.scrollTo(0, 360)
    await wrapper.get('.order-no-link').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/orders/12?from=orders')
    expect(workbenchContext().scroll.get('/orders')?.windowY).toBe(360)
    expect(window.scrollY).toBe(0)
  })

  it('冷启动订单首请求读取已确认账号的状态偏好', async () => {
    localStorage.setItem('orderlist_filter_memory:7', JSON.stringify({ filter: 'confirmed', composite: '' }))
    const { wrapper } = await openPage('/orders')

    expect(api.getOrders).toHaveBeenCalledTimes(1)
    expect(api.getOrders).toHaveBeenCalledWith('confirmed', expect.objectContaining({ page: 1 }))
    expect(wrapper.get<HTMLInputElement>('input[value="confirmed"]').element.checked).toBe(true)
  })

  it('按离开时的搜索、手选状态、表头和页码重新请求，搜索不落盘', async () => {
    const { wrapper, leave, resume } = await openPage('/orders?status=active')
    const heading = () => wrapper.findAll('th').find(th => th.text().includes('orderList.colTime'))!
    const search = () => wrapper.get<HTMLInputElement>('.ol-search input')
    await search().setValue('临时搜索词')
    wrapper.get<HTMLInputElement>('input[value="wip"]').element.click()
    await flushPromises()
    await heading().trigger('click')
    await flushPromises()
    await wrapper.get('.btn-next').trigger('click')
    await flushPromises()
    const params = { page: 2, sort: 'time_asc', q: '临时搜索词' }
    expect(api.getOrders).toHaveBeenLastCalledWith('wip', expect.objectContaining(params))
    await leave()
    expect(lastWorkbenchRoute(alice.id)).toBe('/orders?status=active')
    for (const storage of [localStorage, sessionStorage]) {
      for (let i = 0; i < storage.length; i++) {
        expect(storage.getItem(storage.key(i)!)).not.toContain('临时搜索词')
      }
    }
    api.getOrders.mockClear().mockResolvedValue({ items: [{ ...row, order_no: 'NEW' }], total: 160 })
    await resume()
    expect(api.getOrders).toHaveBeenCalledTimes(1)
    expect(api.getOrders).toHaveBeenCalledWith('wip', expect.objectContaining(params))
    expect(search().element.value).toBe('临时搜索词')
    expect(heading().classes()).toContain('ascending')
    expect(wrapper.get('.el-pager .is-active').text()).toBe('2')
    expect(wrapper.get('.order-card-no').text()).toContain('NEW')
  })

  it('离开期间末页消失时按最新总数重查有效页', async () => {
    const { wrapper, leave, resume } = await openPage('/orders')
    await wrapper.get('.btn-next').trigger('click')
    await flushPromises()
    await leave()
    api.getOrders.mockClear().mockResolvedValueOnce({ items: [], total: 1 })
      .mockResolvedValueOnce({ items: [row], total: 1 })
    await resume()
    expect(api.getOrders.mock.calls.map(call => call[1].page)).toEqual([2, 1])
    expect(wrapper.get('.order-card-no').text()).toContain('A012')
  })

  it('换号时同一路由重新加载，上一会话迟到的复合分页不能续查', async () => {
    let finish!: () => void
    api.getOrders.mockReturnValueOnce(new Promise(resolve => {
      finish = () => resolve({ items: [row], total: 10000 })
    }))
    const { wrapper } = await openPage('/orders?status=active')
    api.getOrders.mockResolvedValue({ items: [{ ...row, order_no: 'B012' }], total: 1 })
    useArtistStore().applySession(bob, false)
    await flushPromises()
    finish()
    await flushPromises()
    expect(api.getOrders).toHaveBeenCalledTimes(2)
    expect(wrapper.get('.order-card-no').text()).toContain('B012')
  })

  it('换号后不沿用前一位画师的排期视图、缩放或筛选', async () => {
    const { wrapper, leave, router } = await openPage('/queue')
    await wrapper.get('#tab-timeline').trigger('click')
    await flushPromises()
    const radio = (value: string) => wrapper.get<HTMLInputElement>('.tl input[value="' + value + '"]').element
    radio('false').click()
    radio('1m').click()
    await flushPromises()
    expect(radio('1m').checked).toBe(true)
    await leave()
    api.getProfile.mockResolvedValue(bob)
    useArtistStore().applySession(bob, false)
    await router.push('/queue')
    await flushPromises()
    expect(wrapper.get('#tab-board').classes()).toContain('is-active')
    expect(radio('2w').checked).toBe(true)
    expect(radio('true').checked).toBe(true)
  })

  it('时间条平移首个请求返回前换号，不以新账号续发改期请求', async () => {
    const artist = useArtistStore()
    bindWorkbenchSession(artist)
    let timeline!: ReturnType<typeof useQueueTimeline>
    mount({
      setup() {
        timeline = useQueueTimeline({
          calOrders: ref([]), getViewMode: () => 'timeline', findOrder: () => row,
          onRefreshAll: vi.fn(), dateKey: d => d.toISOString().slice(0, 10),
          parseDate: () => null, markDragHappened: vi.fn()
        })
      },
      template: '<div />'
    }, { global: { plugins: [createI18n({ legacy: false })] } })
    let finish!: () => void
    api.updateDeadline.mockReturnValueOnce(new Promise(resolve => { finish = () => resolve({ version: 2 }) }))
    timeline.tlDrag.value = {
      today: new Date(2030, 1, 1),
      edge: 'move', orderId: row.id, startDate: new Date(2030, 1, 1), endDate: new Date(2030, 1, 4),
      oldStartDate: '2030-02-01', oldDeadline: '2030-02-04', noDeadline: false,
      startX: 0, pointerX: 0, pointerY: 0, dayDelta: 1
    }
    const pending = timeline.onTlHandleUp()
    expect(api.updateDeadline).toHaveBeenCalledTimes(1)
    artist.applySession(bob, false)
    finish()
    await pending
    expect(api.updateStartDate).not.toHaveBeenCalled()
    expect(timeline.undoToastVisible.value).toBe(false)
  })

  it('月历月份和视图随工作台恢复，不受另一标签页改写偏好影响', async () => {
    const { wrapper, leave, resume } = await openPage('/queue')
    await wrapper.get('#tab-calendar').trigger('click')
    await flushPromises()
    const initial = wrapper.get('.cal-head-title').text()
    await wrapper.get('[aria-label="queue.calNext"]').trigger('click')
    const month = wrapper.get('.cal-head-title').text()
    expect(month).not.toBe(initial)
    await leave()
    localStorage.setItem('queue_view_mode:7', 'board')
    await resume()
    expect(wrapper.get('#tab-calendar').classes()).toContain('is-active')
    expect(wrapper.get('.cal-head-title').text()).toBe(month)
  })

  it('时间条等待正式和缓冲队列加载，恢复全部筛选、缩放与水平滚动', async () => {
    const { wrapper, leave, resume } = await openPage('/queue')
    await wrapper.get('#tab-timeline').trigger('click')
    await flushPromises()
    const radio = (value: string) => wrapper.get<HTMLInputElement>('.tl input[value="' + value + '"]').element
    radio('false').click()
    radio('3m').click()
    await flushPromises()
    const canvas = () => wrapper.get<HTMLElement>('.tl-scroll')
    canvas().element.scrollLeft = 317
    await canvas().trigger('scroll')
    await leave()
    localStorage.setItem('queue_tl_zoom:7', '1m')
    let finish!: () => void
    api.getQueue.mockResolvedValueOnce([]).mockReturnValueOnce(new Promise(resolve => {
      finish = () => resolve([])
    }))
    await resume()
    expect(canvas().element.scrollLeft).toBe(0)
    finish()
    await flushPromises()
    expect(canvas().element.scrollLeft).toBe(317)
    expect(radio('false').checked).toBe(true)
    expect(radio('3m').checked).toBe(true)
  })

  it('仪表盘返回只跳过本次默认落地，正常新进仍按偏好跳转', async () => {
    const { router, leave, resume } = await openPage('/dashboard')
    await leave()
    api.getProfile.mockResolvedValue({ ...alice, dashboard_default_panel: 'orders' })
    await resume()
    expect(router.currentRoute.value.path).toBe('/dashboard')
    expect(api.getStats).toHaveBeenCalledTimes(2)
    await router.push('/artists')
    await router.push('/dashboard')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/orders')
  })
})
