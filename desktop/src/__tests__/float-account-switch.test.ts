import { createPinia } from 'pinia'
import { createApp, nextTick } from 'vue'
import { expect, it, vi } from 'vitest'
import * as artistApi from '../api/artist'
import FloatView from '../components/home/FloatView.vue'
import { useAuthStore } from '../stores/auth'

it.each(['today-todo', 'deadline'] as const)('%s 悬浮窗云端换号时清除旧单并重新取数', async kind => {
  const pinia = createPinia()
  const auth = useAuthStore(pinia)
  auth.token = 'sample'
  auth.artist = { id: 1, name: '画师甲', subdomain: null, qqNumber: '10001' }
  const fetchRows = async () => ({
    items: [{
      id: 1, orderNo: 'A', clientName: auth.artist?.id === 1 ? '旧委托人' : '新委托人',
      status: 'wip', deadline: '2026-12-20', daysLeft: 1, tag: '进行中'
    }]
  })
  const todo = vi.spyOn(artistApi, 'fetchTodos').mockImplementation(fetchRows)
  const deadline = vi.spyOn(artistApi, 'fetchDeadlineSoon').mockImplementation(fetchRows)
  const root = document.createElement('div')
  const app = createApp(FloatView, { kind }).use(pinia)
  app.mount(root)
  try {
    await vi.waitFor(() => expect(root.textContent).toContain('旧委托人'))
    auth.artist = { id: 2, name: '画师乙', subdomain: null, qqNumber: '20002' }
    await nextTick()
    expect(root.textContent).not.toContain('旧委托人')
    await vi.waitFor(() => expect(root.textContent).toContain('新委托人'))
    expect(kind === 'today-todo' ? todo : deadline).toHaveBeenCalledTimes(2)
  } finally {
    app.unmount()
    vi.restoreAllMocks()
  }
})
