import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, createApp, h, nextTick } from 'vue'
import type { App } from 'vue'
import { createPinia } from 'pinia'
import { useHomeCloudData } from '../components/home/homeCloudData'
import { useAuthStore } from '../stores/auth'
import * as api from '../api/artist'
import { notify } from '../bridge'

vi.mock('../api/artist', () => ({
  fetchSchedule: vi.fn(), fetchTodos: vi.fn(), fetchIncomeOverview: vi.fn(),
  fetchRevenue: vi.fn(), fetchMessages: vi.fn(), fetchOrders: vi.fn(),
  fetchDeadlineSoon: vi.fn(), fetchProfile: vi.fn()
}))
vi.mock('../bridge', () => ({ isDesktop: () => true, notify: vi.fn(async () => {}) }))

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

function orders(total: number): Awaited<ReturnType<typeof api.fetchOrders>> {
  return { items: [], total, truncated: total > 0 }
}

let app: App | undefined
let root: HTMLElement | undefined
function mountCloud() {
  const pinia = createPinia()
  const auth = useAuthStore(pinia)
  auth.artist = { id: 1, name: '画师甲', qqNumber: '10001', subdomain: null }
  auth.token = 'test-session-a'
  let state!: ReturnType<typeof useHomeCloudData>
  root = document.createElement('div')
  app = createApp({ setup() {
    state = useHomeCloudData(computed(() => auth.mode === 'cloud'))
    return () => h('output', state.ordersTotal.value)
  } })
  app.use(pinia).mount(root)
  return { auth, state, root }
}

beforeEach(() => {
  vi.resetAllMocks()
  localStorage.clear()
  for (const method of Object.values(api)) vi.mocked(method).mockRejectedValue(new Error('offline'))
  vi.mocked(api.fetchOrders).mockResolvedValue(orders(0))
})
afterEach(() => {
  app?.unmount()
  app = undefined
  root?.remove()
  root = undefined
  localStorage.clear()
})

describe('首页云端请求的会话与组件生命周期', () => {
  it('当前会话仍渲染成功数据，并在退出时同步清空', async () => {
    const { auth, state, root } = mountCloud()
    vi.mocked(api.fetchOrders).mockResolvedValue(orders(3))
    await state.loadAll()
    await nextTick()
    expect(root.textContent).toBe('3')
    auth.token = null
    expect(state.ordersTotal.value).toBe(0)
    expect(state.orders.value).toBeNull()
    expect(state.lastRefresh.value).toBeNull()
  })

  it('退出后丢弃在途响应，也不发送旧账号的截稿通知', async () => {
    const { auth, state } = mountCloud()
    const pendingOrders = deferred<Awaited<ReturnType<typeof api.fetchOrders>>>()
    vi.mocked(api.fetchOrders).mockReturnValue(pendingOrders.promise)
    vi.mocked(api.fetchDeadlineSoon).mockResolvedValue({ items: [{
      id: 701, orderNo: 'OLD-701', clientName: '旧账号客户', deadline: '2026-12-24', daysLeft: 0
    }] })
    const loading = state.loadAll()
    auth.token = null
    await nextTick()
    pendingOrders.resolve(orders(7))
    await loading
    expect(state.ordersTotal.value).toBe(0)
    expect(state.deadlines.value).toBeNull()
    expect(state.lastRefresh.value).toBeNull()
    expect(notify).not.toHaveBeenCalled()
  })

  it.each(['token', 'artist'] as const)('云端模式下 %s 改变也使旧响应失效', async (change) => {
    const { auth, state } = mountCloud()
    const pendingOrders = deferred<Awaited<ReturnType<typeof api.fetchOrders>>>()
    vi.mocked(api.fetchOrders).mockReturnValue(pendingOrders.promise)
    const loading = state.loadAll()
    if (change === 'token') auth.token = 'test-session-b'
    else auth.artist = { id: 2, name: '画师乙', qqNumber: '10002', subdomain: null }
    pendingOrders.resolve(orders(7))
    await loading
    expect(auth.mode).toBe('cloud')
    expect(state.ordersTotal.value).toBe(0)
    expect(state.lastRefresh.value).toBeNull()
  })

  it('退出后立即重新登录仍拒绝旧会话响应', async () => {
    const { auth, state } = mountCloud()
    const pendingOrders = deferred<Awaited<ReturnType<typeof api.fetchOrders>>>()
    vi.mocked(api.fetchOrders).mockReturnValue(pendingOrders.promise)
    const loading = state.loadAll()
    auth.token = null
    auth.token = 'test-session-b'
    pendingOrders.resolve(orders(7))
    await loading
    expect(state.ordersTotal.value).toBe(0)
  })

  it('组件卸载后不回填数据、不再发起请求', async () => {
    const { state } = mountCloud()
    const pendingOrders = deferred<Awaited<ReturnType<typeof api.fetchOrders>>>()
    vi.mocked(api.fetchOrders).mockReturnValue(pendingOrders.promise)
    const loading = state.loadAll()
    app!.unmount()
    app = undefined
    pendingOrders.resolve(orders(7))
    await loading
    await state.loadAll()
    expect(state.ordersTotal.value).toBe(0)
    expect(state.lastRefresh.value).toBeNull()
    expect(api.fetchOrders).toHaveBeenCalledTimes(1)
  })

  it('重叠刷新只接受最新一轮结果', async () => {
    const { state, root } = mountCloud()
    const first = deferred<Awaited<ReturnType<typeof api.fetchOrders>>>()
    const second = deferred<Awaited<ReturnType<typeof api.fetchOrders>>>()
    vi.mocked(api.fetchOrders).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const older = state.loadAll()
    const newer = state.loadAll()
    second.resolve(orders(2))
    await newer
    first.resolve(orders(1))
    await older
    await nextTick()
    expect(root.textContent).toBe('2')
  })
})
