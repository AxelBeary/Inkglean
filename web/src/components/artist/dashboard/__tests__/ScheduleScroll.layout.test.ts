// ScheduleScroll 案头横格布局回归：
// 1) 7 个日期头，第 2 列固定为今日；
// 2) 表头副文案带出窗内单量；
// 3) 落格覆盖闭区间的截稿日（旧公式 `${end + 1}` 会少算一格，末日被截掉）；
// 4) 状态色语义不变（逾期朱砂 / 待确认藤黄 / 已确认浅花青 / 进行中花青）。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const h = vi.hoisted(() => ({ getDashboardSchedule: vi.fn(), push: vi.fn() }))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
    locale: { value: 'zh-CN' }
  })
}))

vi.mock('vue-router', () => ({ useRouter: () => ({ push: h.push }) }))
vi.mock('../../../../api/index.js', () => ({ artistApi: { getDashboardSchedule: h.getDashboardSchedule } }))
vi.mock('../../../../utils/datetime.js', () => ({ formatDateTime: (s: string) => s || '' }))

import ScheduleScroll from '../ScheduleScroll.vue'

/** 取目标日的本地正午，再按 SQLite 的 UTC 形态输出，避免负时区退回前一天。 */
function localDeadlineStr(days: number): string {
  return new Date(localDateStr(days) + 'T12:00:00').toISOString().slice(0, 19).replace('T', ' ')
}

/** 相对今天偏移 days 天的本地日历日（与 start_date 存储口径一致） */
function localDateStr(days: number) {
  const now = new Date()
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** 某时刻所在的本地日历日在 7 日窗口里的索引（窗口起点 = 昨日，今日 = 1） */
function windowIndexOf(d: Date): number {
  const dayKeyOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const base = new Date()
  base.setDate(base.getDate() - 1)
  return Math.round((dayKeyOf(d) - dayKeyOf(base)) / 86400000)
}

let wrapper: ReturnType<typeof mount> | null = null

async function mountScroll(bars: ReadonlyArray<Record<string, unknown>>) {
  h.getDashboardSchedule.mockResolvedValue({ bars })
  wrapper = mount(ScheduleScroll, { attachTo: document.body })
  await flushPromises()
  await wrapper.vm.$nextTick()
  return wrapper
}

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

beforeEach(() => {
  h.getDashboardSchedule.mockReset()
  h.push.mockReset()
})

describe('ScheduleScroll 案头横格', () => {
  it('渲染 7 个日期头，第 2 列为今日', async () => {
    await mountScroll([])

    const days = wrapper!.findAll('.day')
    expect(days).toHaveLength(7)
    expect(days[1].classes()).toContain('is-today')
    expect(days[0].classes()).not.toContain('is-today')
    // 日序大字 + 星期小字各一格
    expect(days[1].find('b').text()).toBe(String(new Date().getDate()))
    expect(days[1].find('span').text().length).toBeGreaterThan(0)
  })

  it('首次加载失败后跨年重试，日期头和末列按成功当天更新', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(2026, 11, 31, 23, 59))
      h.getDashboardSchedule.mockRejectedValueOnce(new Error('offline'))
      const view = await mountScroll([])
      vi.setSystemTime(new Date(2027, 0, 1, 0, 1))
      h.getDashboardSchedule.mockResolvedValueOnce({
        bars: [{ id: 1, orderNo: 'JAN06', status: 'wip', startDate: '2027-01-06' }]
      })
      await view.get('.retry-btn').trigger('click')
      await flushPromises()
      expect(view.get('.day.is-today b').text()).toBe('1')
      expect(view.get('.tl-bar').text()).toContain('JAN06')
    } finally {
      vi.useRealTimers()
    }
  })

  it('表头副文案带出窗内单量', async () => {
    await mountScroll([
      { id: 1, orderNo: 'A', status: 'wip', startDate: localDateStr(1), deadline: localDeadlineStr(2) },
      { id: 2, orderNo: 'B', status: 'wip', startDate: localDateStr(1), deadline: localDeadlineStr(2) }
    ])

    expect(wrapper!.find('.sched-meta').text()).toBe('dashboard.scheduleWindowMeta:{"n":2}')
  })

  it('仅统计并绘制与七列相交的排期，跨出末列的订单仍保留', async () => {
    const deadline = new Date(localDateStr(6) + 'T12:00:00').toISOString()
    await mountScroll([
      { id: 1, orderNo: 'OUT', status: 'wip', startDate: null, deadline },
      { id: 2, orderNo: 'CROSS', status: 'wip', startDate: localDateStr(5), deadline },
      { id: 3, orderNo: 'PAST', status: 'wip', startDate: localDateStr(-2), deadline: null }
    ])

    const bars = wrapper!.findAll('.tl-bar')
    expect(bars).toHaveLength(1)
    expect(bars[0].text()).toContain('CROSS')
    expect((bars[0].element as HTMLElement).style.gridColumn.replaceAll(' ', '')).toBe('7/8')
    expect(wrapper!.find('.sched-meta').text()).toBe('dashboard.scheduleWindowMeta:{"n":1}')
  })

  it('接口只返回第八天截稿单时，七列保持空态', async () => {
    await mountScroll([
      { id: 1, orderNo: 'NEXT', status: 'wip', startDate: null, deadline: localDeadlineStr(6) }
    ])
    expect(wrapper!.findAll('.tl-bar')).toHaveLength(0)
    expect(wrapper!.find('.scroll-empty').exists()).toBe(true)
  })

  it('落格覆盖闭区间截稿日（三天单占三格、当日单占一格）', async () => {
    // 窗口起点 = 昨日，故「今日+N」的索引 = N + 1
    await mountScroll([
      // 索引 2 → 4（今日+1 到今日+3），应占第 3/4/5 列 → grid-column: 3/6
      { id: 1, orderNo: 'SPAN3', status: 'wip', startDate: localDateStr(1), deadline: localDeadlineStr(3) },
      // 索引 5 单日 → 第 6 列
      { id: 2, orderNo: 'ONE', status: 'wip', startDate: localDateStr(4), deadline: localDeadlineStr(4) }
    ])

    const bars = wrapper!.findAll('.tl-bar')
    const span3 = bars.find(b => b.text().includes('SPAN3'))!
    const one = bars.find(b => b.text().includes('ONE'))!
    expect((span3.element as HTMLElement).style.gridColumn).toMatch(/^3\s*\/\s*6$/)
    expect((one.element as HTMLElement).style.gridColumn).toMatch(/^6\s*\/\s*7$/)
  })

  it('状态色语义：逾期 / 待确认 / 已确认 / 进行中', async () => {
    await mountScroll([
      { id: 1, orderNo: 'OVER', orderTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone, status: 'wip', startDate: localDateStr(-1), deadline: localDeadlineStr(-1) },
      { id: 2, orderNo: 'PEND', status: 'pending', startDate: localDateStr(1), deadline: localDeadlineStr(2) },
      { id: 3, orderNo: 'CONF', status: 'confirmed', startDate: localDateStr(2), deadline: localDeadlineStr(3) },
      { id: 4, orderNo: 'WIP', status: 'wip', startDate: localDateStr(3), deadline: localDeadlineStr(4) }
    ])

    const cls = (no: string) => wrapper!.findAll('.tl-bar').find(b => b.text().includes(no))!.classes()
    expect(cls('OVER')).toContain('tl-over')
    expect(cls('PEND')).toContain('tl-pend')
    expect(cls('CONF')).toContain('tl-wip2')
    expect(cls('WIP')).toContain('tl-wip')
  })

  // #145-10: 截稿是 SQLite UTC 存值，bars 款必须与其余三款同走 parseDeadlineDate（F0277 口径）；
  // 旧实现裸 new Date 当本地时间解析，落格整体偏一天
  it('截稿按 UTC 口径落格（与 schedule-day-aggregate 同口径）', async () => {
    const now = new Date()
    const offsetMin = -now.getTimezoneOffset() // 东侧为正（东八区 = 480）
    if (offsetMin === 0) return // UTC 机器上两种解析同结果，本用例无判别力

    // 构造「两种解析必然差一天」的 UTC 存值：东侧取当日 23:30 UTC（本地已跨日），西侧取 00:30 UTC（本地还在前一日）
    const timeStr = offsetMin > 0 ? '23:30:00' : '00:30:00'
    const utcDay = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()))
    const datePart = `${utcDay.getUTCFullYear()}-${String(utcDay.getUTCMonth() + 1).padStart(2, '0')}-${String(utcDay.getUTCDate()).padStart(2, '0')}`
    const stored = `${datePart} ${timeStr}`

    const expectedIdx = windowIndexOf(new Date(`${datePart}T${timeStr}Z`)) // 正确口径：空格补 T+Z 按 UTC
    const naiveIdx = windowIndexOf(new Date(`${datePart}T${timeStr}`))      // 旧实现：当本地时间
    expect(naiveIdx).not.toBe(expectedIdx)

    await mountScroll([{ id: 1, orderNo: 'UTC-DL', status: 'wip', startDate: null, deadline: stored }])

    const bar = wrapper!.findAll('.tl-bar').find(b => b.text().includes('UTC-DL'))!
    expect((bar.element as HTMLElement).style.gridColumn).toMatch(
      new RegExp(`^${expectedIdx + 1}\\s*/\\s*${expectedIdx + 2}$`)
    )
  })

  it('空态不渲染轨道', async () => {
    await mountScroll([])

    expect(wrapper!.find('.scroll-empty').exists()).toBe(true)
    expect(wrapper!.find('.track').exists()).toBe(false)
  })
})
