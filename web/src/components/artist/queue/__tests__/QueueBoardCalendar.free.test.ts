// 围剿 a1-6/a1-7: 月历可接单标记（过去日期不再标 free）与逾期判定（今天截稿不标逾期）
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { shallowMount } from '@vue/test-utils'
import { ref } from 'vue'

interface CalCell {
  inMonth: boolean
  day: number
  free: boolean
}

interface QueueOrder {
  order_timezone?: string
  created_at?: string
  id: number
  status: string
  deadline: string
  order_no: string
  client_name: string
  tier_name: string
  _zone: string
}

interface CalVm {
  calCells: CalCell[]
  bandClass(order: QueueOrder): string
}

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: () => {} })
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() }
}))

vi.mock('../../../api/index.js', () => ({
  artistApi: {
    updateDeadline: () => Promise.resolve({}),
    updateStartDate: () => Promise.resolve({})
  }
}))

vi.mock('../../../composables/useQueueTimeline.js', () => ({
  useQueueTimeline: () => ({
    tlZoom: ref('1m'),
    changeTlZoom: () => {},
    tlDayWidth: ref(80),
    tlScrollEl: ref(null),
    onTlScroll: () => {},
    tlCanvasWidth: ref(0),
    tlTicks: ref([]),
    tlTodayX: ref(null),
    tlIsTodayVisible: ref(true),
    tlGoToday: () => {},
    tlRows: ref([]),
    tlAxisPanning: ref(false),
    onTlCanvasWheel: () => {},
    onTlCanvasDown: () => {},
    onTlCanvasMove: () => {},
    onTlCanvasUp: () => {},
    onTlCanvasCancel: () => {},
    tlDrag: ref(null),
    tlDragLabelText: ref(''),
    tlBarStyle: () => ({}),
    tlCanDragStart: () => false,
    tlCanDragEnd: () => false,
    tlCanDragMove: () => false,
    onTlHandleDown: () => {},
    onTlBarDown: () => {},
    onTlHandleMove: () => {},
    onTlHandleUp: () => {},
    onTlHandleCancel: () => {},
    undoToastVisible: ref(false),
    undoToastMessage: ref(''),
    onTlUndo: () => {}
  })
}))

import QueueBoardCalendar from '../QueueBoardCalendar.vue'

function mountCal(queue: QueueOrder[] = [], bufferQueue: QueueOrder[] = [], canAccept = true) {
  return shallowMount(QueueBoardCalendar, {
    props: {
      queue,
      bufferQueue,
      loading: false,
      bufferLoading: false,
      viewMode: 'calendar',
      canAccept
    },
    global: {
      mocks: { $t: (key: string) => key },
      directives: { loading: () => {} }
    }
  })
}

beforeEach(() => {
  // 本地 2026-08-15 10:00——今天/昨天/未来分界清晰
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 7, 15, 10, 0, 0))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('QueueBoardCalendar 可接单/逾期判定（a1-6/a1-7）', () => {
  it('未设开工日按创建时刻的本地日占格，截稿按本地日含端', () => {
    const utc = (day: number) => new Date(2026, 7, day, 1, 30).toISOString().slice(0, 19).replace('T', ' ')
    const wrapper = mountCal([{
      id: 1, status: 'wip', order_no: 'A', client_name: 'x', tier_name: 't', _zone: 'formal',
      created_at: utc(17), deadline: utc(18), order_timezone
    }])
    const cells = (wrapper.vm as unknown as CalVm).calCells
    expect(cells.filter(c => c.inMonth && c.day >= 15 && !c.free).map(c => c.day)).toEqual([17, 18])
  })

  const order_timezone = Intl.DateTimeFormat().resolvedOptions().timeZone

  it('跨午夜时间戳按订单时区占格，未知时区只保留原日', () => {
    const order = {
      id: 1, status: 'wip', order_no: 'A', client_name: 'x', tier_name: 't', _zone: 'formal',
      startDate: '2026-08-17', deadline: '2026-08-19 06:00:00'
    }
    const busy = (zone?: string) => {
      const { calCells } = mountCal([{ ...order, order_timezone: zone }]).vm as unknown as CalVm
      return calCells.filter(c => c.inMonth && c.day >= 15 && !c.free).map(c => c.day)
    }
    expect(busy('Pacific/Honolulu')).toEqual([17, 18])
    expect(busy('Asia/Shanghai')).toEqual([17, 18, 19])
    expect(busy()).toEqual([17, 18, 19])
  })

  it('没有偏移的 ISO 时间不以设备时区推断逾期', () => {
    const order = { id: 1, status: 'wip', order_timezone: 'UTC', deadline: '2026-08-10T00:00:00', order_no: 'A', client_name: 'x', tier_name: 't', _zone: 'formal' }
    expect((mountCal().vm as unknown as CalVm).bandClass(order)).toContain('band-doing')
  })

  it('同一时刻按每笔订单的日历日判逾期，未知时区保留常规色带', () => {
    vi.setSystemTime(new Date('2026-08-15T02:00:00Z'))
    const order = { id: 1, status: 'wip', deadline: '2026-08-14', order_no: 'A', client_name: 'x', tier_name: 't', _zone: 'formal' }
    const { bandClass } = mountCal().vm as unknown as CalVm
    expect(bandClass({ ...order, order_timezone: 'Asia/Shanghai' })).toContain('band-over')
    expect(bandClass({ ...order, order_timezone: 'America/Los_Angeles' })).toContain('band-soon')
    expect(bandClass(order)).toContain('band-doing')
    expect(bandClass({ ...order, order_timezone: 'invalid' })).toContain('band-doing')
  })

  it('第 3 天晚间截稿仍按 3 个日历日判临期', () => {
    const deadline = new Date(2026, 7, 18, 23).toISOString()
    const order = { id: 1, status: 'wip', order_timezone, deadline, order_no: 'A', client_name: 'x', tier_name: 't', _zone: 'formal' }
    expect((mountCal().vm as unknown as CalVm).bandClass(order)).toContain('cal-band--soon')
  })

  it('a1-6: 已过去的无单日期不标记 free；今天与未来无单日期标记 free', () => {
    const wrapper = mountCal()
    const cells = (wrapper.vm as unknown as CalVm).calCells
    const past = cells.find(c => c.inMonth && c.day === 10)
    const today = cells.find(c => c.inMonth && c.day === 15)
    const future = cells.find(c => c.inMonth && c.day === 20)

    expect(past).toBeTruthy()
    expect(today).toBeTruthy()
    expect(future).toBeTruthy()
    expect(past!.free).toBe(false)
    expect(today!.free).toBe(true)
    expect(future!.free).toBe(true)
  })

  // F11 拍板 C：总量名额约束——名额已满（canAccept=false）时，空日子不再标可接单（按天 ≠ 能接单）
  it('F11-C: canAccept=false 时今天与未来无单日期均不标 free', () => {
    const wrapper = mountCal([], [], false)
    const cells = (wrapper.vm as unknown as CalVm).calCells
    const today = cells.find(c => c.inMonth && c.day === 15)
    const future = cells.find(c => c.inMonth && c.day === 20)
    expect(today!.free).toBe(false)
    expect(future!.free).toBe(false)
  })

  it('a1-7: 今天截稿不标逾期，昨天截稿标逾期', () => {
    const wrapper = mountCal()
    const todayOrder = { id: 1, status: 'wip', order_timezone, deadline: '2026-08-15', order_no: 'A', client_name: 'x', tier_name: 't', _zone: 'formal' }
    const yesterdayOrder = { id: 2, status: 'wip', order_timezone, deadline: '2026-08-14', order_no: 'B', client_name: 'x', tier_name: 't', _zone: 'formal' }

    expect((wrapper.vm as unknown as CalVm).bandClass(todayOrder)).not.toContain('cal-band--overdue')
    expect((wrapper.vm as unknown as CalVm).bandClass(yesterdayOrder)).toContain('cal-band--overdue')
  })

  // oimimo 吸纳批六：临期预警（今天截稿或剩余 ≤3 天 → 藤黄；>3 天常规；逾期/终态优先）
  it('临期：剩余 0〜3 天标 soon，4 天起回常规，逾期不受影响', () => {
    const wrapper = mountCal()
    const mk = (id: number, deadline: string, status = 'wip', zone = 'formal') =>
      ({ id, status, deadline, order_timezone, order_no: `N${id}`, client_name: 'x', tier_name: 't', _zone: zone })
    const bandClass = (wrapper.vm as unknown as CalVm).bandClass

    expect(bandClass(mk(1, '2026-08-15'))).toContain('cal-band--soon') // 今天截稿
    expect(bandClass(mk(2, '2026-08-18'))).toContain('cal-band--soon') // 剩 3 天
    expect(bandClass(mk(3, '2026-08-19'))).not.toContain('cal-band--soon') // 剩 4 天回常规
    expect(bandClass(mk(4, '2026-08-19'))).toContain('cal-band--formal')
    expect(bandClass(mk(5, '2026-08-14'))).toContain('cal-band--overdue') // 逾期优先于临期
    expect(bandClass(mk(6, '2026-08-15', 'done'))).toContain('cal-band--done') // 终态优先
  })
})
