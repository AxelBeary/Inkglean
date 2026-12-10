// 可点 div 的键盘等价（2026-12-10 debug 批 f76a0bcf 的回归）：
// 选图缩略图是 div，必须 role=button + tabindex=0，Enter/Space 与点击走同一个 togglePick，
// aria-pressed 随选中态翻转。删掉任一 keydown 处理器本用例必红。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { shallowMount, flushPromises } from '@vue/test-utils'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

const h = vi.hoisted(() => ({ getAllOrders: vi.fn(), getOrder: vi.fn() }))

vi.mock('element-plus', () => ({
  ElMessage: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }
}))

vi.mock('../../../api/index.js', () => ({
  artistApi: { getAllOrders: h.getAllOrders, getOrder: h.getOrder }
}))

import PuzzlePage from '../PuzzlePage.vue'

async function mountWithImages() {
  h.getAllOrders.mockResolvedValue([{ id: 1, order_no: 'A', tier_name: 'T', client_name: 'x' }])
  h.getOrder.mockResolvedValue({
    id: 1,
    order_no: 'A',
    deliverables: [
      { id: 11, url: 'a.png', original_name: 'A 图' },
      { id: 12, url: 'b.png', original_name: 'B 图' }
    ],
    references: []
  })
  const wrapper = shallowMount(PuzzlePage, {
    global: { mocks: { $t: (key: string) => key, $tm: () => [] } }
  })
  await flushPromises()
  await (wrapper.vm as unknown as { onOrderChange: (id: number) => Promise<void> }).onOrderChange(1)
  await flushPromises()
  return wrapper
}

describe('PuzzlePage 选图缩略图键盘等价', () => {
  beforeEach(() => {
    h.getAllOrders.mockReset()
    h.getOrder.mockReset()
  })

  it('缩略图是 role=button + tabindex=0，Enter/Space 与点击同效，aria-pressed 跟随', async () => {
    const w = await mountWithImages()
    const thumbs = w.findAll('.puzzle-thumb')
    expect(thumbs).toHaveLength(2)
    const first = thumbs[0]
    expect(first.attributes('role')).toBe('button')
    expect(first.attributes('tabindex')).toBe('0')
    expect(first.attributes('aria-pressed')).toBe('false')

    await first.trigger('keydown', { key: 'Enter' })
    expect(first.attributes('aria-pressed')).toBe('true')

    await first.trigger('keydown', { key: ' ' })
    expect(first.attributes('aria-pressed')).toBe('false')

    // 点击仍是同一条路径（键盘不是另开的第二套行为）
    await first.trigger('click')
    expect(first.attributes('aria-pressed')).toBe('true')
  })
})
