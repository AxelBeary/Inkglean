import { expect, it, vi } from 'vitest'
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import OrdersPanel from '../panels/OrdersPanel.vue'
import { API_BASE } from '../config'
import { useImageCacheStore } from '../stores/imageCache'

it('订单速览只请求带签名的焦点图，不拼接未签名路径', () => {
  const pinia = createPinia()
  const resolve = vi.spyOn(useImageCacheStore(pinia), 'resolve').mockResolvedValue('')
  const path = 'references/1/example.png'
  const signed = `/uploads/${path}?sig=sample`
  const app = createApp(OrdersPanel, {
    mode: 'cloud', failed: false, tornDeadline: false, deadlines: [],
    orders: [
      { id: 1, focus_image_path: path, focusImageUrl: signed },
      { id: 2, focus_image_path: path }
    ]
  })
  app.use(pinia).mount(document.createElement('div'))
  try {
    expect(resolve).toHaveBeenCalledExactlyOnceWith(`${API_BASE.replace(/\/+$/, '')}${signed}`)
  } finally {
    app.unmount()
  }
})
