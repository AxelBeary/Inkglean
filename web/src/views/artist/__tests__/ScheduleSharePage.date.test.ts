// 排期公示页日期渲染回归：{{ todayStr }} 漏调用括号曾把函数源码当文本渲染
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

const h = vi.hoisted(() => ({
  getProfile: vi.fn(),
  getQueue: vi.fn(),
  getUpcomingDeadlines: vi.fn(),
  copyText: vi.fn(),
  fillText: vi.fn()
}))

vi.mock('../../../utils/clipboard', () => ({ copyText: h.copyText }))

vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }
}))

vi.mock('../../../api/index.js', () => ({
  artistApi: {
    getProfile: h.getProfile,
    getQueue: h.getQueue,
    getUpcomingDeadlines: h.getUpcomingDeadlines
  }
}))

import ScheduleSharePage from '../ScheduleSharePage.vue'

// happy-dom 无 canvas 2d：统一 stub（与小票打印机挂载测试同口径）
function canvasContextStub() {
  return new Proxy({}, {
    get(_target, prop) {
      if (prop === 'measureText') return () => ({ width: 10 })
      if (prop === 'fillText') return h.fillText
      if (prop === 'canvas') return { width: 0, height: 0 }
      return () => undefined
    },
    set() {
      return true
    }
  })
}

beforeEach(() => {
  h.getProfile.mockReset()
  h.getQueue.mockReset()
  h.getUpcomingDeadlines.mockReset()
  h.copyText.mockResolvedValue(true)
  h.fillText.mockClear()
  h.getProfile.mockResolvedValue({ name: '测试画师' })
  h.getQueue.mockResolvedValue([])
  h.getUpcomingDeadlines.mockResolvedValue([])
  HTMLCanvasElement.prototype.getContext = vi.fn(() => canvasContextStub()) as unknown as typeof HTMLCanvasElement.prototype.getContext
})

async function mountPage() {
  const wrapper = mount(ScheduleSharePage, {
    global: {
      stubs: { ElButton: { template: '<button><slot /></button>' } },
      mocks: { $t: (key: string) => key }
    }
  })
  await flushPromises()
  return wrapper
}

describe('ScheduleSharePage 排期公示', () => {
  it('近期截稿预览、复制及图片按单时区换日，缺失或无效时区不占名额', async () => {
    h.getUpcomingDeadlines.mockResolvedValue([
      { id: 1, order_no: 'A1', deadline: '2026-06-10', order_timezone: null },
      { id: 2, order_no: 'A2', deadline: '2026-06-10', order_timezone: 'Mars/Olympus' },
      { id: 3, order_no: 'A3', deadline: '2026-06-10 04:00:00', order_timezone: 'Pacific/Honolulu' },
      { id: 4, order_no: 'A4', deadline: '2026-06-10', order_timezone: 'America/Los_Angeles' }
    ])
    const wrapper = await mountPage()
    const expected = ['· #A3 2026-06-09 (Pacific/Honolulu)', '· #A4 2026-06-10 (America/Los_Angeles)']
    expect(wrapper.findAll('.schedule-card-dl-row').map(row => row.text())).toEqual(expected)
    await wrapper.get('.schedule-actions button').trigger('click')
    expect(h.copyText.mock.calls[0][0].split('\n').filter((line: string) => line.startsWith('· #'))).toEqual(expected)
    expect(h.fillText.mock.calls.map(([text]) => text).filter(text => text.startsWith('· #'))).toEqual(expected)
    wrapper.unmount()
  })

  it('卡片日期渲染 YYYY-MM-DD 字符串，不得渲染函数源码', async () => {
    const wrapper = await mountPage()
    const dateText = wrapper.find('.schedule-card-date').text()
    expect(dateText).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(wrapper.text()).not.toContain('function')
    expect(wrapper.find('.schedule-card-artist').text()).toBe('测试画师')
  })
})
