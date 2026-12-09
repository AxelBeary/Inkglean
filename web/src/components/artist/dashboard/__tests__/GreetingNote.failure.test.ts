// #145-12 回归：问候卡失败态与卸载竞态
// 覆盖：① /artist/greeting 请求失败（文案为空）时，日期/今日统计/落款必须落地可见
//          （旧实现 onMounted 直接 return，metaOn 永远 false → 整张卡只剩空白纸）；
//        ② 首请求未返回就卸载：续体不得再排演绎定时器、不得写 localStorage
//          （旧实现 await 后无条件继续走 playSequence）。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import type { ArtistStats } from '../../../../api/types'

if (!window.matchMedia) {
  window.matchMedia = (() => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia
}

const h = vi.hoisted(() => ({
  getGreeting: vi.fn(),
  safeGetItem: vi.fn(),
  safeSetItem: vi.fn()
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: { value: 'zh-CN' } })
}))

vi.mock('../../../../api/index.js', () => ({
  artistApi: { getGreeting: h.getGreeting }
}))

vi.mock('../../../../utils/storage.js', () => ({
  safeGetItem: h.safeGetItem,
  safeSetItem: h.safeSetItem
}))

vi.mock('../../../../utils/useCountUp.js', () => ({
  useCountUp: () => ({ display: 0 })
}))

import GreetingNote from '../GreetingNote.vue'

const stats: ArtistStats = {
  pendingCount: 1, activeCount: 2, monthRevenue: 600, monthRevenueCents: 60000,
  totalCompleted: 42, todayNewOrderCents: 32000, todayNewOrderCount: 3,
  todayRevenueCents: 60000, todayRevenueCount: 5, todayTodoCount: 2
}

beforeEach(() => {
  h.getGreeting.mockReset()
  h.safeGetItem.mockReset()
  h.safeGetItem.mockReturnValue(null) // 当日未演过 → 成功路径会走演绎态（本文件的用例都不该走到写盘）
  h.safeSetItem.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('#145-12 问候卡失败态', () => {
  it('请求失败：日期 / 今日统计 / 落款 落地可见', async () => {
    h.getGreeting.mockRejectedValue(new Error('network down'))
    const wrapper = mount(GreetingNote, { props: { stats } })
    await flushPromises()
    await wrapper.vm.$nextTick()

    expect(wrapper.find('.g-date').classes()).toContain('on')
    expect(wrapper.find('.g-date').text().length).toBeGreaterThan(0)
    expect(wrapper.find('.g-stats').classes()).toContain('on')
    expect(wrapper.find('.g-sign').classes()).toContain('on')

    wrapper.unmount()
  })

  it('请求返回空文案（后端兜底空串）：同样落地可见', async () => {
    h.getGreeting.mockResolvedValue({ text: '', slot: 'any' })
    const wrapper = mount(GreetingNote, { props: { stats } })
    await flushPromises()
    await wrapper.vm.$nextTick()

    expect(wrapper.find('.g-date').classes()).toContain('on')
    expect(wrapper.find('.g-sign').classes()).toContain('on')

    wrapper.unmount()
  })
})

describe('#145-12 首请求未返回就卸载', () => {
  it('卸载后请求才返回：不再排演绎定时器，也不写 localStorage', async () => {
    vi.useFakeTimers()
    let resolveGreeting: (v: { text: string; slot: string }) => void = () => {}
    h.getGreeting.mockImplementation(() => new Promise(res => { resolveGreeting = res }))

    const wrapper = mount(GreetingNote, { props: { stats } })
    await vi.advanceTimersByTimeAsync(0) // 让 onMounted 走到 await
    wrapper.unmount()

    resolveGreeting({ text: '午后的阳光正好。', slot: 'noon' })
    await vi.advanceTimersByTimeAsync(0) // 续体执行完（有无 disposed 守卫的差别都发生在这一步）

    // 卸载后不得留任何定时器在跑
    expect(vi.getTimerCount()).toBe(0)

    // 把演绎序列（950ms 入场 + 逐字洇墨）全部跑完：不写「当日已演」标记
    await vi.advanceTimersByTimeAsync(5000)
    expect(h.safeSetItem).not.toHaveBeenCalled()
  })
})
