// queue-band.ts — 排期看板月历/时间条共享的订单带形状与纯函数
// 2026-08-20 二轮回胀拆分自 QueueBoardCalendar.vue（纯搬移零行为变化）：
// 月历视图留在 QueueBoardCalendar，时间条视图拆入 QueueTimelineView，两侧共用本模块。
import { orderCalendarDay } from '../../../utils/orderCalendarDay'

export const QUEUE_TERMINAL_STATUSES = ['done', 'delivered', 'cancelled']

/** 月历行：宿主组件消费字段的形状声明（兼容队列端点行与时间条轻量行） */
export interface CalOrder {
  id: number
  status: string
  order_no: string
  deadline: string | null
  order_timezone?: string | null
  orderTimezone?: string | null
  startDate?: string | null
  created_at?: string | null
  confirmed_at?: string | null
  version?: number
  client_name?: string | null
  client_qq?: string
  tier_name?: string | null
  _zone: string
}

/** 带/时间条函数消费的订单最小形状（结构兼容 CalOrder 与 useQueueTimeline 行内 order） */
export interface BoardOrderLite {
  id: number
  status: string
  deadline?: string | null
  order_timezone?: string | null
  orderTimezone?: string | null
  startDate?: string | null
  created_at?: string | null
  confirmed_at?: string | null
  version?: number | null
  order_no?: string | number
  client_name?: string | null
  client_qq?: string | null
  tier_name?: string | null
  _zone?: string
}

/** 纯日期是本地日历日（不能让负时区退一天），创建和截稿时刻才换算时区。 */
export function parseDate(s: string | null | undefined): Date | null {
  if (!s) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const d = new Date(s + 'T00:00:00')
    return dateKey(d) === s ? d : null
  }
  // 没有偏移的 ISO T 串不代表已知时刻，不能按设备时区解析。
  if (s[10] === 'T' && !/(?:Z|[+-]\d{2}:\d{2})$/.test(s)) return null
  const sqlite = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(s)
  const d = new Date(sqlite ? s.replace(' ', 'T') + 'Z' : s)
  return Number.isNaN(d.getTime()) ? null : d
}

/** 纯日期选择器按日历显示。 */
export function localDateKey(value: string | null | undefined): string | null {
  const d = parseDate(value)
  return d ? dateKey(d) : null
}

/** 时间戳按订单时区落格；无法确定时区时仅显示记录原日，不用于预警。 */
export function boardDay(order: BoardOrderLite, value: string | null | undefined) {
  return orderCalendarDay(value, (order.orderTimezone ?? order.order_timezone)?.trim())
    ?? localDateKey(value?.slice(0, 10))
}

/** 服务器保留纯日期；仅在撤销或回滚旧时刻时转为带时区的 ISO。 */
export function deadlineForWrite(value: string | null | undefined): string | null {
  if (!value) return null
  const d = parseDate(value)
  if (!d) return null
  if (value.length === 10) return value
  return d.toISOString()
}

/** 日期 → 'YYYY-MM-DD' 键（本地时区） */
export function dateKey(d: Date) {
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

/** 带内文字：昵称-类型（超长 CSS 截断）；未设截稿日 → 前置 ⚠️（REQ §二 色带标准） */
export function bandLabel(order: BoardOrderLite, t: (key: string) => string) {
  const name = order.client_name || order.client_qq || ''
  const tier = order.tier_name || t('common.custom')
  const base = name ? `${name}-${tier}` : tier
  const noDeadline = !order.deadline && !QUEUE_TERMINAL_STATUSES.includes(order.status)
  return noDeadline ? `⚠️ ${base}` : base
}

/** 纯日期保留原日历日。时间戳与今天都按订单时区换算，不使用设备时区推断。 */
function daysUntilDeadline(order: BoardOrderLite): number | null {
  const timeZone = (order.orderTimezone ?? order.order_timezone)?.trim()
  const due = orderCalendarDay(order.deadline, timeZone)
  const today = due && orderCalendarDay(new Date().toISOString(), timeZone)
  return due && today ? (Date.parse(due) - Date.parse(today)) / 86_400_000 : null
}

/** 月历与时间条共用色带，未记录有效时区时只区分正式区和缓冲区。 */
export function bandClass(order: BoardOrderLite) {
  if (QUEUE_TERMINAL_STATUSES.includes(order.status)) return ['cal-band--done', 'band-done']
  if (!order.deadline) return ['cal-band--nodeadline', 'band-nd']
  const base = order._zone === 'buffer' ? 'cal-band--buffer' : 'cal-band--formal'
  const daysLeft = daysUntilDeadline(order)
  if (daysLeft !== null) {
    if (daysLeft < 0) return ['cal-band--overdue', 'band-over']
    if (daysLeft <= 3) return ['cal-band--soon', 'band-soon']
  }
  return [base, 'band-doing']
}

/** hover tooltip：订单号 + 截稿日 + 状态 */
export function bandTooltip(order: BoardOrderLite, t: (key: string) => string) {
  const deadline = boardDay(order, order.deadline) ?? t('queue.calNoDeadline')
  return `#${order.order_no} · ${deadline} · ${t(`common.orderStatus.${order.status}`)}`
}
