// REQ-045 W7B：买家查单「交付日期事实卡」（OrderDateFactsCard）组件级回归
// 覆盖红线：
// - 合法 IANA 时区 + 非终态 → 三轨日期 + 时区标签 + .ics 按钮，点击真的走 downloadBuyerOrderIcs
// - 时区缺失（null）/非法（Mars/Olympus）→ 只展示原始日期与「未指定订单时区」中性提示，隐藏 .ics，无倒计/逾期字样
// - dateHistory 多条按顺序渲染 旧值 → 新值 + 附言
// - cancelled / delivered 终态出清晰中性提示且不出 .ics 按钮
// - 零数据老单（非终态、无日期、无历史）整卡不渲染
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import type { OrderDateEventDTO } from '../../../api/types'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    locale: { value: 'en' },
    t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key)
  })
}))

// 保留真实的 canGenerateBuyerIcs / buildBuyerOrderIcs（三重校验口径即生产口径），
// 只把落盘出口 downloadBuyerOrderIcs 换成 spy，避免测试环境真触发浏览器下载。
vi.mock('../../../utils/buyerCalendarIcs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../utils/buyerCalendarIcs')>()
  return { ...actual, downloadBuyerOrderIcs: vi.fn() }
})

import OrderDateFactsCard from '../OrderDateFactsCard.vue'
import { downloadBuyerOrderIcs } from '../../../utils/buyerCalendarIcs'

/** 与组件 props 收窄口径一致的轻量订单（OrderTrackResult 已覆盖这些字段） */
interface TestOrder {
  orderNo: string
  status: string
  deadline: string | null
  orderTimezone?: string | null
  buyerExpectedDate?: string | null
  confirmedDeliveryDate?: string | null
  dateHistory?: OrderDateEventDTO[]
}

const tMock = (key: string, params?: Record<string, unknown>): string =>
  params ? `${key}:${JSON.stringify(params)}` : key

function mountCard(order: TestOrder) {
  return mount(OrderDateFactsCard, {
    props: { order },
    global: { mocks: { $t: tMock } }
  })
}

function event(id: number, field: OrderDateEventDTO['field'], oldValue: string | null, newValue: string | null, note: string | null, createdAt: string): OrderDateEventDTO {
  return { id, orderId: 1, field, actorRole: 'artist', oldValue, newValue, note, orderTimezone: null, createdAt }
}

const BASE: TestOrder = {
  orderNo: 'ORD-2026-001',
  status: 'wip',
  deadline: '2026-12-24',
  orderTimezone: 'Asia/Tokyo',
  buyerExpectedDate: '2026-12-20',
  confirmedDeliveryDate: null,
  dateHistory: []
}

beforeEach(() => {
  vi.mocked(downloadBuyerOrderIcs).mockClear()
})

describe('OrderDateFactsCard 交付日期事实卡', () => {
  it('买家历史带时刻值按订单时区显示日期', () => {
    const wrapper = mountCard({
      ...BASE,
      orderTimezone: 'America/Los_Angeles',
      dateHistory: [event(3, 'deadline', '2026-12-24T02:00:00Z', '2026-12-25T02:00:00Z', null, '2026-12-02T08:00:00Z')]
    })
    expect(wrapper.find('.date-history-old').text()).toBe('2026-12-23')
    expect(wrapper.find('.date-history-new').text()).toBe('2026-12-24')
  })

  it('合法时区 + 非终态：三轨日期、时区标签与 .ics 按钮齐出，点击调用 downloadBuyerOrderIcs', async () => {
    const wrapper = mountCard({ ...BASE, confirmedDeliveryDate: '2026-12-25' })
    expect(wrapper.find('.date-facts-block').exists()).toBe(true)
    // 三轨分列：买家期望 / 画师预计 / 双方确认（只报事实，缺失标未记录）
    const rows = wrapper.findAll('.date-fact-row')
    expect(rows).toHaveLength(3)
    expect(rows[0].text()).toContain('2026-12-20')
    expect(rows[1].text()).toContain('2026-12-24')
    expect(rows[2].text()).toContain('2026-12-25')
    // 时区标签 + 单次 .ics 入口
    expect(wrapper.find('.date-facts-tz').text()).toContain('Asia/Tokyo')
    const btn = wrapper.find('.date-facts-ics-btn')
    expect(btn.exists()).toBe(true)
    expect(wrapper.text()).toContain('track.dateFacts.icsRescheduleHint')

    await btn.trigger('click')
    expect(downloadBuyerOrderIcs).toHaveBeenCalledTimes(1)
    const [content, orderNo] = vi.mocked(downloadBuyerOrderIcs).mock.calls[0]
    expect(content.startsWith('BEGIN:VCALENDAR')).toBe(true)
    expect(orderNo).toBe('ORD-2026-001')
    wrapper.unmount()
  })

  it('西半球交付时刻跨日时，英文日历与卡片显示同一天', async () => {
    const wrapper = mountCard({ ...BASE, orderTimezone: 'America/Los_Angeles', deadline: '2026-12-25 01:00:00' })
    expect(wrapper.findAll('.date-fact-row')[1].text()).toContain('2026-12-24')
    await wrapper.find('.date-facts-ics-btn').trigger('click')
    const [content] = vi.mocked(downloadBuyerOrderIcs).mock.calls[0]
    expect(content).toContain('DTSTART;VALUE=DATE:20261224')
    expect(content).toContain('SUMMARY:Inkglean Order')
    wrapper.unmount()
  })

  it('orderTimezone 缺失（null）：仅原始日期 + 「未指定订单时区」提示，隐藏 .ics，无倒计/逾期字样', () => {
    const wrapper = mountCard({ ...BASE, orderTimezone: null })
    expect(wrapper.text()).toContain('2026-12-20')
    expect(wrapper.text()).toContain('2026-12-24')
    expect(wrapper.find('.date-facts-notice').text()).toContain('track.dateFacts.noTimezone')
    expect(wrapper.find('.date-facts-ics-btn').exists()).toBe(false)
    const text = wrapper.text()
    expect(text).not.toContain('倒计')
    expect(text).not.toContain('逾期')
    expect(text).not.toContain('countdown')
    wrapper.unmount()
  })

  it('orderTimezone 非法（Mars/Olympus）：同样隐藏 .ics 按钮', () => {
    const wrapper = mountCard({ ...BASE, orderTimezone: 'Mars/Olympus' })
    expect(wrapper.find('.date-facts-ics-btn').exists()).toBe(false)
    expect(wrapper.find('.date-facts-notice').text()).toContain('track.dateFacts.noTimezone')
    wrapper.unmount()
  })

  it('dateHistory 多条按顺序渲染字段名、旧值 → 新值与附言', () => {
    const wrapper = mountCard({
      ...BASE,
      dateHistory: [
        event(1, 'deadline', '2026-11-01', '2026-11-20', '画师评估工时后调整', '2026-11-02T08:00:00Z'),
        event(2, 'confirmed_delivery_date', '2026-11-20', '2026-12-24', null, '2026-11-10T09:30:00Z')
      ]
    })
    const rows = wrapper.findAll('.date-history-row')
    expect(rows).toHaveLength(2)
    // 第 1 条：字段名 + 旧值 → 新值 + 附言
    expect(rows[0].text()).toContain('track.dateFacts.fields.deadline')
    expect(rows[0].text()).toContain('2026-11-01')
    expect(rows[0].text()).toContain('2026-11-20')
    expect(rows[0].text()).toContain('画师评估工时后调整')
    // 第 2 条按流水顺序紧随其后，且无附言不渲染附言行
    expect(rows[1].text()).toContain('track.dateFacts.fields.confirmedDeliveryDate')
    expect(rows[1].text()).toContain('2026-12-24')
    expect(rows[1].find('.date-history-note').exists()).toBe(false)
    wrapper.unmount()
  })

  it('cancelled 终态：清晰中性提示，不出 .ics 按钮与任何倒计/催交', () => {
    const wrapper = mountCard({ ...BASE, status: 'cancelled' })
    expect(wrapper.find('.date-facts-notice').text()).toContain('track.dateFacts.cancelledNotice')
    expect(wrapper.find('.date-facts-ics-btn').exists()).toBe(false)
    expect(wrapper.find('.date-facts-calendar').exists()).toBe(false)
    wrapper.unmount()
  })

  it('delivered 终态：清晰中性提示，不出 .ics 按钮', () => {
    const wrapper = mountCard({ ...BASE, status: 'delivered' })
    expect(wrapper.find('.date-facts-notice').text()).toContain('track.dateFacts.deliveredNotice')
    expect(wrapper.find('.date-facts-ics-btn').exists()).toBe(false)
    expect(wrapper.find('.date-facts-calendar').exists()).toBe(false)
    wrapper.unmount()
  })

  it('零数据老单（非终态、无任何日期与历史）整卡不渲染，保持整洁', () => {
    const wrapper = mountCard({
      orderNo: 'ORD-OLD',
      status: 'wip',
      deadline: null,
      orderTimezone: null,
      buyerExpectedDate: null,
      confirmedDeliveryDate: null,
      dateHistory: []
    })
    expect(wrapper.find('.date-facts-block').exists()).toBe(false)
    wrapper.unmount()
  })
})
