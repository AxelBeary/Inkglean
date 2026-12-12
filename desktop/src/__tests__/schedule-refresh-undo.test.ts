import { createApp, nextTick, reactive } from 'vue'
import { createPinia, disposePinia } from 'pinia'
import { describe, expect, it, vi } from 'vitest'
import ScheduleView from '../views/ScheduleView.vue'
import { useScheduleStore } from '../stores/schedule'
import { dateKey } from '../schedule/band'
import { shiftDate } from '../schedule/drag'

const queue = vi.hoisted(() => ({ ids: [1, 2, 3], save: vi.fn(), read: vi.fn(), updateDeadline: vi.fn() }))
vi.mock('vue-router', () => ({ useRouter: () => ({}) }))
const auth = reactive({ mode: 'cloud', artist: { id: 1 } })
vi.mock('../stores/auth', () => ({ useAuthStore: () => auth }))
vi.mock('../stores/localLedger', () => ({ useLocalLedgerStore: () => ({}) }))
vi.mock('../api/artist', () => ({
  fetchQueue: queue.read,
  updateDeadline: queue.updateDeadline,
  fetchBufferQueue: async () => [],
  fetchProfile: async () => ({}),
  reorderQueue: async (ids: number[]) => {
    queue.save(ids)
    queue.ids = [...ids]
  }
}))

it.each(['正常提交', '响应缺版本', '切换账号'])('时间条改期中重载：%s，只读一次最新排期且不再弹旧撤销', async scenario => {
  auth.artist.id = 1
  const startDate = dateKey(new Date())
  const row = { id: 1, client_name: 'C1', status: 'pending', startDate, deadline: shiftDate(startDate, 3), version: 1 }
  const newDeadline = shiftDate(startDate, 4)!
  const sentDeadline = dateKey(new Date(newDeadline)) === newDeadline ? newDeadline : new Date(newDeadline + 'T00:00:00').toISOString()
  let commit!: () => void
  const gate = new Promise<void>(resolve => { commit = resolve })
  const snapshots: number[] = []
  queue.read.mockImplementation(async () => {
    if (auth.artist.id === 2) {
      snapshots.push(10)
      return [{ ...row, client_name: 'C2', version: 10 }]
    }
    snapshots.push(row.version)
    return [{ ...row }]
  })
  queue.updateDeadline.mockClear().mockImplementationOnce(async (_id: number, deadline: string) => {
    await gate
    row.deadline = deadline
    row.version++
    // 换号后即使旧回包缺版本，也不能借新账号补拉。
    return scenario === '正常提交' ? { version: row.version } : {}
  })
  const root = document.body.appendChild(document.createElement('div'))
  const pinia = createPinia()
  const app = createApp(ScheduleView).use(pinia)
  const sched = useScheduleStore(pinia)
  const move = vi.spyOn(sched, 'moveScheduleRange')
  try {
    app.mount(root)
    root.querySelectorAll<HTMLButtonElement>('.seg-tab')[2].click()
    await vi.waitFor(() => expect(root.querySelector('.tl-handle--end')).toBeTruthy())
    const width = () => root.querySelector<HTMLElement>('.tl-bar')!.style.width
    const before = width()
    root.querySelector('.tl-handle--end')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    expect(queue.updateDeadline).toHaveBeenCalledWith(1, sentDeadline, { version: 1 })
    const refresh = root.querySelector<HTMLButtonElement>('[aria-label="重载数据"]')!
    refresh.click()
    if (scenario === '响应缺版本') refresh.click()
    if (scenario === '切换账号') auth.artist.id = 2
    await nextTick()
    await vi.waitFor(() => expect(sched.loading).toBe(false))
    expect(sched.writing).toBe(scenario !== '切换账号')
    commit()
    // 换号即解除旧写的占用，仍要让迟到的回包走完再断言。
    await move.mock.results[0].value
    await nextTick()
    await vi.waitFor(() => expect(sched.writing || sched.loading).toBe(false))
    if (scenario === '切换账号') {
      expect(sched.orders[0]).toMatchObject({ who: 'C2', deadline: shiftDate(startDate, 3), version: 10 })
      expect(snapshots).toEqual([1, 10])
    } else {
      expect(sched.orders[0]).toMatchObject({ deadline: sentDeadline, version: 2 })
      expect(width()).not.toBe(before)
      expect(snapshots).toEqual([1, 2])
    }
    expect(document.querySelector('.ut-btn')).toBeNull()
  } finally {
    commit()
    app.unmount()
    disposePinia(pinia)
    auth.artist.id = 1
    root.remove()
  }
})

// 真实列表键盘改序、标题栏重载与传送到 body 的撤销按钮共用一个页面实例。
describe('排期页改序撤销', () => {
  it.each([false, true])('重载后才作废旧撤销（重载=%s）', async refresh => {
    queue.read.mockImplementation(async () => queue.ids.map(id => ({ id, client_name: 'C' + id, status: 'pending', version: 1 })))
    queue.ids = [1, 2, 3]
    queue.save.mockClear()
    const root = document.body.appendChild(document.createElement('div'))
    const app = createApp(ScheduleView).use(createPinia())
    const names = () => Array.from(root.querySelectorAll('.q-who strong'), el => el.textContent)
    const undo = () => document.querySelector<HTMLButtonElement>('.ut-btn')
    try {
      app.mount(root)
      root.querySelector<HTMLButtonElement>('.seg-tab')!.click()
      await vi.waitFor(() => expect(names()).toEqual(['C1', 'C2', 'C3']))
      root.querySelector('.q-item')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true }))
      await vi.waitFor(() => expect(undo()).toBeTruthy())
      expect(names()).toEqual(['C2', 'C1', 'C3'])
      if (refresh) {
        queue.ids = [3, 2, 1]
        root.querySelector<HTMLButtonElement>('[aria-label="重载数据"]')!.click()
        await vi.waitFor(() => expect(names()).toEqual(['C3', 'C2', 'C1']))
      }
      // 退出动画期间，即便旧按钮还能收到点击，也不得再写回。
      undo()?.click()
      await nextTick()
      expect(queue.save).toHaveBeenCalledTimes(refresh ? 1 : 2)
      expect(queue.ids).toEqual(refresh ? [3, 2, 1] : [1, 2, 3])
      await vi.waitFor(() => expect(undo()).toBeNull())
    } finally {
      app.unmount()
      root.remove()
    }
  })
})
