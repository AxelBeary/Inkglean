import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { requestFloatingCard, serveFloatingCards } from '../bridge/floatingProjection'
import { fetchDeadlineSoon, fetchTodos } from '../api/artist'

type Handler = (event: { payload: unknown }) => Promise<void> | void
const h = vi.hoisted(() => ({
  label: 'main',
  listeners: new Map<string, Handler>(),
  emitTo: vi.fn(async (target: string, name: string, payload: unknown) => {
    await h.listeners.get(target + '/' + name)?.({ payload })
  })
}))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ label: h.label }) }))
vi.mock('../bridge/env', () => ({ isDesktop: () => true }))
vi.mock('@tauri-apps/api/event', () => ({
  emitTo: h.emitTo,
  listen: async (name: string, handler: Handler, { target }: { target: string }) => {
    const key = target + '/' + name
    h.listeners.set(key, handler)
    return () => h.listeners.delete(key)
  }
}))

const row = {
  id: 1, clientName: '画师', orderNo: 'A', stageName: '草图', tag: '进行中',
  status: 'wip', deadline: '2026-12-31', daysLeft: 2, nextStageId: 9, internal: '无关信息'
}
const provider = {
  session: vi.fn<() => string | null>(),
  todos: vi.fn(async () => ({ items: [row] })),
  deadlines: vi.fn(async () => ({ items: Array(9).fill(row) }))
}

beforeEach(async () => {
  vi.clearAllMocks()
  h.label = 'main'
  provider.session.mockReturnValue('A')
  await serveFloatingCards(provider)
})
afterEach(() => {
  vi.useRealTimers()
  h.listeners.clear()
})

it('待办通过主窗取数，仅返回展示字段，不传递认证或额外业务数据', async () => {
  h.label = 'floating-today-todo'
  const result = await fetchTodos()
  expect(result.items).toEqual([{
    id: 1, clientName: '画师', orderNo: 'A', stageName: '草图', tag: '进行中', status: '', deadline: null
  }])
  expect(provider.todos).toHaveBeenCalledTimes(1)
  expect(provider.deadlines).not.toHaveBeenCalled()
  const { id } = h.emitTo.mock.calls[0][2] as { id: string }
  expect(id).toEqual(expect.any(String))
  expect(h.emitTo.mock.calls).toEqual([
    ['main', 'desktop-floating-request', { id, card: 'today-todo' }],
    ['floating-today-todo', 'desktop-floating-response', {
      id, card: 'today-todo', items: result.items
    }]
  ])
  expect(h.listeners.size).toBe(1)
})

it('截稿投影固定查询十四天六笔，不转发外部参数', async () => {
  h.label = 'floating-deadline'
  const result = await fetchDeadlineSoon(28, 16)
  expect(provider.deadlines).toHaveBeenCalledWith(14, 6)
  expect(result.items).toHaveLength(6)
  expect(result.items[0]).toEqual({ id: 1, clientName: '画师', orderNo: 'A', daysLeft: 2, deadline: '' })
  expect(h.emitTo.mock.calls[1][0]).toBe('floating-deadline')
})

it('计时器和其他卡片不能通过客户端桥请求待办', async () => {
  for (const label of ['floating-timer', 'floating-deadline', 'other']) {
    h.label = label
    await expect(requestFloatingCard('today-todo')).rejects.toThrow()
  }
  expect(h.emitTo).not.toHaveBeenCalled()
})

it('主窗拒绝未登记的卡片和缺失请求标记的消息', async () => {
  const receive = h.listeners.get('main/desktop-floating-request')!
  await receive({ payload: { card: 'timer', id: crypto.randomUUID() } })
  await receive({ payload: { card: 'deadline' } })
  expect(provider.todos).not.toHaveBeenCalled()
  expect(provider.deadlines).not.toHaveBeenCalled()
  expect(h.emitTo).not.toHaveBeenCalled()
})

it('主窗本地模式不发起网络请求', async () => {
  provider.session.mockReturnValue(null)
  h.label = 'floating-today-todo'
  await expect(fetchTodos()).rejects.toThrow('暂时不可用')
  expect(provider.todos).not.toHaveBeenCalled()
  expect(h.listeners.size).toBe(1)
})

it('换号丢弃在途结果，错误不包含服务端详情', async () => {
  h.label = 'floating-today-todo'
  provider.session.mockReturnValueOnce('A').mockReturnValue('B')
  await expect(fetchTodos()).rejects.toThrow('暂时不可用')
  provider.todos.mockRejectedValueOnce(new Error('内部错误'))
  await expect(fetchTodos()).rejects.toThrow('暂时不可用')
  for (const [target, , payload] of h.emitTo.mock.calls) {
    if (target !== 'main') expect(payload).toEqual({ id: expect.any(String), card: 'today-todo' })
  }
})

it('主窗未响应时超时并清理监听', async () => {
  vi.useFakeTimers()
  h.listeners.clear()
  h.label = 'floating-deadline'
  const check = expect(fetchDeadlineSoon()).rejects.toThrow('暂时不可用')
  await vi.advanceTimersByTimeAsync(15001)
  await check
  expect(h.listeners.size).toBe(0)
})
