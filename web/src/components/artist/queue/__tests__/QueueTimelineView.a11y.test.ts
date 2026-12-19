// 可点 div 的键盘等价（2026-12-10 debug 批 f76a0bcf 的回归）：
// 时间条是 div，必须 role=button + tabindex=0，Enter/Space 与点击走同一个 goOrder（router.push）。
// 删掉任一 keydown 处理器本用例必红。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'

const push = vi.hoisted(() => vi.fn())

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: { value: 'zh-CN' } })
}))
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }))
vi.mock('element-plus', () => ({
  ElMessage: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }
}))
vi.mock('../../../../api/index.js', () => ({
  artistApi: { updateDeadline: vi.fn(), updateStartDate: vi.fn() }
}))

import { artistApi } from '../../../../api/index'
import { parseDate } from '../queue-band'
import { orderCalendarDay } from '../../../../utils/orderCalendarDay'
import QueueTimelineView from '../QueueTimelineView.vue'

const STUBS = {
  'el-tooltip': { template: '<div><slot /></div>' },
  'el-dialog': true,
  'el-form': true,
  'el-form-item': true,
  'el-date-picker': true,
  'el-button': true,
  'el-radio-group': true,
  'el-radio-button': true,
  UndoToast: true,
  InkEmpty: true
}

const ORDER = {
  id: 1,
  status: 'wip',
  order_no: 'A-001',
  deadline: '2026-12-20',
  startDate: '2026-12-01',
  client_name: '客户甲',
  tier_name: '半身',
  _zone: 'formal'
}

async function mountTimeline() {
  const w = mount(QueueTimelineView, {
    props: { queue: [ORDER] },
    global: { stubs: STUBS, mocks: { $t: (key: string) => key } }
  })
  await nextTick()
  return w
}

describe('排期时间条的本地日', () => {
  beforeEach(() => { vi.clearAllMocks() })

  it('纯日期保留本地零点，SQLite UTC 和带偏移的 ISO 保留原时刻', () => {
    expect(parseDate('2026-12-13')).toEqual(new Date(2026, 11, 13))
    expect(parseDate('2026-12-12 17:30:00')).toEqual(new Date('2026-12-12T17:30:00Z'))
    expect(parseDate('2026-12-13T01:30:00+08:00')).toEqual(new Date('2026-12-12T17:30:00Z'))
    expect(parseDate('2026-02-30')).toBeNull()
  })

  it('拖截稿端按日历加一天，撤销恢复原 UTC 时刻', async () => {
    const w = await mountTimeline()
    const instant = new Date(2026, 10, 1, 1, 30)
    const deadline = instant.toISOString().slice(0, 19).replace('T', ' ')
    await w.setProps({ queue: [{ ...ORDER, startDate: '2026-10-20', deadline, orderTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone }] })
    const vm = w.vm as unknown as {
      tlRows: unknown[]
      tlDayWidth: number
      onTlHandleDown(e: object, row: unknown, edge: string): void
      onTlHandleMove(e: object): void
      onTlHandleUp(): Promise<void>
      onTlUndo(): Promise<void>
    }
    vi.mocked(artistApi.updateDeadline, { partial: true }).mockResolvedValueOnce({
      deadline: '2026-11-02', startDate: '2026-10-20', version: 2
    })
    vm.onTlHandleDown({ clientX: 0, stopPropagation() {}, currentTarget: { setPointerCapture() {} } }, vm.tlRows[0], 'deadline')
    vm.onTlHandleMove({ clientX: vm.tlDayWidth })
    await vm.onTlHandleUp()
    const sent = vi.mocked(artistApi.updateDeadline).mock.calls[0][1]!
    expect(sent).toBe('2026-11-02')
    expect(orderCalendarDay(sent, 'Pacific/Honolulu')).toBe('2026-11-02')
    await vm.onTlUndo()
    expect(artistApi.updateDeadline).toHaveBeenLastCalledWith(1, instant.toISOString(), expect.anything())
    w.unmount()
  })

  it('跨时区改期提交纯日期，回写服务器结果，重载和改期框保持订单日', async () => {
    const w = await mountTimeline()
    const order = { ...ORDER, order_timezone: 'Pacific/Honolulu', version: 2, startDate: '2026-06-08', deadline: '2026-06-09' }
    await w.setProps({ queue: [order] })
    const vm = w.vm as unknown as {
      tlRows: { endDate: Date }[]
      tlDayWidth: number
      onTlHandleDown(e: object, row: unknown, edge: string): void
      onTlHandleMove(e: object): void
      onTlHandleUp(): Promise<void>
      dateEditDeadline: string
      saveDateEdit(): Promise<void>
    }
    const response = { ...order, status: 'wip' as const, deadline: '2026-06-11 06:00:00', version: 3 }
    vi.mocked(artistApi.updateDeadline, { partial: true }).mockResolvedValueOnce(response)
    vm.onTlHandleDown({ clientX: 0, stopPropagation() {}, currentTarget: { setPointerCapture() {} } }, vm.tlRows[0], 'deadline')
    vm.onTlHandleMove({ clientX: vm.tlDayWidth })
    await vm.onTlHandleUp()
    expect(artistApi.updateDeadline).toHaveBeenCalledWith(1, '2026-06-10', { version: 2 })
    expect(order).toEqual(response)
    await w.setProps({ queue: [{ ...response }] })
    expect(vm.tlRows[0].endDate).toEqual(new Date(2026, 5, 10))
    expect(w.get('.tl-bar').attributes('aria-label')).toContain('2026-06-10')
    await w.get('.tl-edit-btn').trigger('click')
    expect(vm.dateEditDeadline).toBe('2026-06-10')
    await vm.saveDateEdit()
    expect(artistApi.updateDeadline).toHaveBeenCalledTimes(1)
    w.unmount()
  })

  it.each([
    ['Asia/Tokyo', '2026-06-10', '2026-06-14'],
    ['Pacific/Honolulu', '2026-06-09', '2026-06-13'],
  ])('整条左拖按 %s 的今天限制开工日，并保留原跨度', async (orderTimezone, startDate, deadline) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-06-10T01:00:00Z'))
    const w = await mountTimeline()
    try {
      const row = { ...ORDER, version: 1, orderTimezone, startDate: '2026-06-11', deadline: '2026-06-15' }
      await w.setProps({ queue: [row] })
      const vm = w.vm as unknown as {
        tlRows: unknown[]
        tlDayWidth: number
        onTlBarDown(e: object, row: unknown): void
        onTlHandleMove(e: object): void
        onTlHandleUp(): Promise<void>
      }
      vi.mocked(artistApi.updateStartDate, { partial: true }).mockResolvedValueOnce({ startDate, version: 2 })
      vi.mocked(artistApi.updateDeadline, { partial: true }).mockResolvedValueOnce({ startDate, deadline, version: 3 })
      vm.onTlBarDown({ clientX: 0, stopPropagation() {}, currentTarget: { setPointerCapture() {} } }, vm.tlRows[0])
      vm.onTlHandleMove({ clientX: -3 * vm.tlDayWidth })
      await vm.onTlHandleUp()
      expect(artistApi.updateStartDate).toHaveBeenCalledWith(1, startDate, { version: 1 })
      expect(artistApi.updateDeadline).toHaveBeenCalledWith(1, deadline, { version: 2 })
    } finally {
      w.unmount()
      vi.useRealTimers()
    }
  })

  it('全部视图的取消单不警告缺少截稿，也不标示逾期', async () => {
    const w = await mountTimeline()
    const cancelled = { ...ORDER, status: 'cancelled', orderTimezone: 'UTC', startDate: '2025-06-01' }
    await w.setProps({ queue: [{ ...cancelled, deadline: '2025-06-03' }, { ...cancelled, id: 2, deadline: null }] })
    const vm = w.vm as unknown as { setTlFilter(active: boolean): void }
    vm.setTlFilter(false)
    await nextTick()
    expect(w.findAll('.tl-bar')).toHaveLength(2)
    expect(w.findAll('.band-over,.band-soon,.band-nd,.tl-edit-btn')).toHaveLength(0)
    expect(w.text()).not.toContain('⚠')
    w.unmount()
  })

  it('清空已保存的开工日会提交 null，截稿日保持不变', async () => {
    const w = await mountTimeline()
    await w.get('.tl-edit-btn').trigger('click')
    const vm = w.vm as unknown as { dateEditStart: string; saveDateEdit(): Promise<void> }
    vm.dateEditStart = ''
    await vm.saveDateEdit()
    expect(artistApi.updateStartDate).toHaveBeenCalledWith(1, null, expect.anything())
    expect(artistApi.updateDeadline).not.toHaveBeenCalled()
    w.unmount()
  })

  it('旧截稿在东京已是 14 日、上海仍为 13 日，延后开工先写新截稿', async () => {
    const w = await mountTimeline()
    await w.setProps({ queue: [{ ...ORDER, startDate: '2026-10-12', deadline: '2026-10-13 15:30:00' }] })
    await w.get('.tl-edit-btn').trigger('click')
    const vm = w.vm as unknown as { dateEditStart: string; dateEditDeadline: string; saveDateEdit(): Promise<void> }
    vm.dateEditStart = '2026-10-14'
    vm.dateEditDeadline = '2026-10-15'
    await vm.saveDateEdit()
    expect(artistApi.updateDeadline).toHaveBeenCalledBefore(vi.mocked(artistApi.updateStartDate))
    expect(artistApi.updateStartDate).toHaveBeenCalledWith(1, '2026-10-14', expect.anything())
    const sent = vi.mocked(artistApi.updateDeadline).mock.calls[0][1]!
    expect(sent).toBe('2026-10-15')
    expect(orderCalendarDay(sent, 'Asia/Tokyo')).toBe('2026-10-15')
    w.unmount()
  })

  it('延后开工并清空截稿时先解除旧上限', async () => {
    const w = await mountTimeline()
    await w.get('.tl-edit-btn').trigger('click')
    const vm = w.vm as unknown as { dateEditStart: string; dateEditDeadline: string; saveDateEdit(): Promise<void> }
    vm.dateEditStart = '2026-12-21'
    vm.dateEditDeadline = ''
    await vm.saveDateEdit()
    expect(artistApi.updateDeadline).toHaveBeenCalledWith(1, null, expect.anything())
    expect(artistApi.updateDeadline).toHaveBeenCalledBefore(vi.mocked(artistApi.updateStartDate))
    w.unmount()
  })

  it.each(['created_at', 'confirmed_at'])('%s 兜底和截稿按本地日落位，读屏、改期与横条一致', async (field) => {
    const w = await mountTimeline()
    const raw = (day: number) => new Date(2026, 11, day, 1, 30).toISOString().slice(0, 19).replace('T', ' ')
    await w.setProps({ queue: [{ ...ORDER, orderTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone, startDate: null, [field]: raw(13), deadline: raw(18) }] })
    const vm = w.vm as unknown as {
      tlRows: { startDate: Date; endDate: Date }[]
      dateEditStart: string
      dateEditDeadline: string
      dateEditStartDisabled(d: Date): boolean
      saveDateEdit(): Promise<void>
    }
    expect(vm.tlRows[0].startDate).toEqual(new Date(2026, 11, 13))
    expect(vm.tlRows[0].endDate).toEqual(new Date(2026, 11, 18))
    expect(w.get('.tl-bar').attributes('aria-label')).toContain('2026-12-18')
    await w.get('.tl-edit-btn').trigger('click')
    expect(vm.dateEditStart).toBe('')
    expect(vm.dateEditDeadline).toBe('2026-12-18')
    expect(vm.dateEditStartDisabled(new Date(2026, 11, 19))).toBe(true)
    await vm.saveDateEdit()
    expect(artistApi.updateDeadline).not.toHaveBeenCalled()
    w.unmount()
  })
})

describe('QueueTimelineView 时间条键盘等价', () => {
  beforeEach(() => push.mockClear())

  it('时间条 role=button + tabindex=0，Enter / Space 与点击同走 goOrder', async () => {
    const w = await mountTimeline()
    const bar = w.get('.tl-bar')
    expect(bar.attributes('role')).toBe('button')
    expect(bar.attributes('tabindex')).toBe('0')

    await bar.trigger('click')
    expect(push).toHaveBeenLastCalledWith('/orders/1?from=queue')

    push.mockClear()
    await bar.trigger('keydown', { key: 'Enter' })
    expect(push).toHaveBeenLastCalledWith('/orders/1?from=queue')

    push.mockClear()
    await bar.trigger('keydown', { key: ' ' })
    expect(push).toHaveBeenLastCalledWith('/orders/1?from=queue')
  })
})
