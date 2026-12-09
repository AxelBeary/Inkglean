// issue #145 条目 7：防抖窗口内参数已变但序号未推进，旧参数的在途合成结果仍会回写预览
// 覆盖：参数变更时立即作废在途合成；新合成完成后正常回写
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { shallowMount, flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() }
}))

const h = vi.hoisted(() => ({
  getOrder: vi.fn(),
  getAllOrders: vi.fn(),
  getArtworks: vi.fn(),
  compose: vi.fn(),
  loadImage: vi.fn()
}))

vi.mock('../../../stores/artist.js', () => ({
  useArtistStore: () => ({ profile: { id: 1 }, artistName: '画师A' })
}))
vi.mock('../../../api/index.js', () => ({
  artistApi: { getOrder: h.getOrder, getAllOrders: h.getAllOrders, getArtworks: h.getArtworks }
}))
vi.mock('../../../utils/watermark.js', () => ({
  WM_POSITIONS: ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'center'],
  WM_POSITION_CORNERS: 'corners',
  loadImage: h.loadImage,
  composeWatermarked: h.compose
}))
vi.mock('../../../utils/storage.js', () => ({
  safeGetItem: () => null,
  safeSetItem: () => {}
}))

import Watermark from '../Watermark.vue'

interface WatermarkVM {
  src: string
  opacity: number
  previewDataUrl: string
}

function mountWatermark() {
  const wrapper = shallowMount(Watermark, {
    global: { mocks: { $t: (key: string) => key }, directives: { loading: () => {} } }
  })
  return wrapper.vm as unknown as WatermarkVM
}

beforeEach(() => {
  vi.useFakeTimers()
  h.getOrder.mockReset()
  h.compose.mockReset()
  h.loadImage.mockReset()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('Watermark 防抖窗口作废在途合成（#145 条目 7）', () => {
  it('参数变更后在途旧合成结果被丢弃，新参数结果回写', async () => {
    const deferreds: ((v: string) => void)[] = []
    h.compose.mockImplementation(() => new Promise<string>((resolve) => { deferreds.push(resolve) }))
    const vm = mountWatermark()

    vm.src = '/uploads/a.png'
    await nextTick()
    await vi.advanceTimersByTimeAsync(300) // 首个防抖到期 → 开始合成（在途）
    expect(h.compose).toHaveBeenCalledTimes(1)

    // 在途期间改参数：还在防抖窗口里（新合成尚未开始）
    vm.opacity = 0.5
    await nextTick()

    deferreds[0]('data:stale')
    await flushPromises()
    // 旧参数的结果不得回写预览
    expect(vm.previewDataUrl).toBe('')

    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()
    expect(h.compose).toHaveBeenCalledTimes(2)

    deferreds[1]('data:fresh')
    await flushPromises()
    expect(vm.previewDataUrl).toBe('data:fresh')
  })
})
