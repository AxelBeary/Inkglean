import { createApp } from 'vue'
import { expect, it, vi } from 'vitest'
import * as artistApi from '../api/artist'
import FloatTodayTodo from '../components/home/FloatTodayTodo.vue'

it('悬浮待办卸载后不再消费在途响应，也不再监听联网事件', async () => {
  const readItems = vi.fn(() => [])
  const request = vi.spyOn(artistApi, 'fetchTodos').mockResolvedValue({
    get items() { return readItems() }
  })
  try {
    const app = createApp(FloatTodayTodo, { mode: 'cloud' })
    app.mount(document.createElement('div'))
    app.unmount()
    await Promise.resolve()
    window.dispatchEvent(new Event('online'))
    expect(request).toHaveBeenCalledTimes(1)
    expect(readItems).not.toHaveBeenCalled()
  } finally {
    request.mockRestore()
  }
})
