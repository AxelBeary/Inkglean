import { createApp, nextTick } from 'vue'
import { createPinia } from 'pinia'
import { describe, expect, it, vi } from 'vitest'
import ScheduleView from '../views/ScheduleView.vue'

const queue = vi.hoisted(() => ({ ids: [1, 2, 3], save: vi.fn() }))
vi.mock('vue-router', () => ({ useRouter: () => ({}) }))
vi.mock('../stores/auth', () => ({ useAuthStore: () => ({ mode: 'cloud' }) }))
vi.mock('../stores/localLedger', () => ({ useLocalLedgerStore: () => ({}) }))
vi.mock('../api/artist', () => ({
  fetchQueue: async () => queue.ids.map(id => ({ id, client_name: 'C' + id, status: 'pending', version: 1 })),
  fetchBufferQueue: async () => [],
  fetchProfile: async () => ({}),
  reorderQueue: async (ids: number[]) => {
    queue.save(ids)
    queue.ids = [...ids]
  }
}))

// 真实列表键盘改序、标题栏重载与传送到 body 的撤销按钮共用一个页面实例。
describe('排期页改序撤销', () => {
  it.each([false, true])('重载后才作废旧撤销（重载=%s）', async refresh => {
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
