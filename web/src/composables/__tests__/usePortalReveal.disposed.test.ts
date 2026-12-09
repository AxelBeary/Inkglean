// usePortalReveal #145-22：1200ms 兜底 timer 可能在组件销毁 / 测试环境拆除后才回调。
// 回归口径：回调里没有 disposed / typeof window 守卫时，本用例在 advanceTimersByTime 处抛错（转红）。
import { describe, it, expect, vi, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'
import { usePortalReveal } from '../usePortalReveal'

class FakeIntersectionObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

const Host = defineComponent({
  setup() {
    const el = ref<HTMLElement | null>(null)
    usePortalReveal(el)
    return { el }
  },
  template: '<div ref="el"><p class="portal-reveal">x</p></div>'
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('usePortalReveal 兜底 timer 销毁守卫（#145-22）', () => {
  it('定时器在环境拆除（window 不存在）后触发 → 静默返回，不抛 ReferenceError', async () => {
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
    vi.useFakeTimers()
    const w = mount(Host)
    await nextTick()
    await nextTick()
    expect(vi.getTimerCount()).toBeGreaterThanOrEqual(1)

    // 模拟测试环境拆除：window 已不存在，而 timer 还没清掉
    vi.stubGlobal('window', undefined)
    expect(() => vi.advanceTimersByTime(1200)).not.toThrow()

    vi.unstubAllGlobals()
    vi.useRealTimers()
    w.unmount()
  })
})
