// queue-band.ts — 排期看板月历/时间条共享的订单带形状与纯函数
// 2026-08-20 二轮回胀拆分自 QueueBoardCalendar.vue（纯搬移零行为变化）：
// 月历视图留在 QueueBoardCalendar，时间条视图拆入 QueueTimelineView，两侧共用本模块。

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
  // SQLite 空格时间串是 UTC；已有时区的 ISO 和无时区的本地 T 串保持原义。
  const sqlite = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(s)
  const d = new Date(sqlite ? s.replace(' ', 'T') + 'Z' : s)
  return Number.isNaN(d.getTime()) ? null : d
}

/** 看板标签、日期选择器和变更比较都使用本地日。 */
export function localDateKey(value: string | null | undefined): string | null {
  const d = parseDate(value)
  return d ? dateKey(d) : null
}

/** 服务端把纯日期存为 UTC 零点。负时区改发所选日的本地零点，避免重载退一天。
 *  其他时区保留纯日期请求，撤销时按原 UTC 时刻恢复。 */
export function deadlineForWrite(value: string | null | undefined): string | null {
  if (!value) return null
  const d = parseDate(value)
  if (!d) return null
  if (value.length === 10 && d.getTimezoneOffset() <= 0) return value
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
  const noDeadline = !order.deadline && !['delivered', 'done'].includes(order.status)
  return noDeadline ? `⚠️ ${base}` : base
}

/** 纯日期保留原日历日。时间戳与今天都按订单时区换算，不使用设备时区推断。 */
function daysUntilDeadline(order: BoardOrderLite): number | null {
  const timeZone = (order.orderTimezone ?? order.order_timezone)?.trim()
  const raw = order.deadline
  if (!timeZone || !raw) return null
  const deadline = parseDate(raw)
  if (!deadline) return null
  try {
    const format = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit'
    })
    const due = raw.length === 10 ? raw : format.format(deadline)
    return (Date.parse(due) - Date.parse(format.format(new Date()))) / 86_400_000
  } catch {
    return null
  }
}

/** 月历与时间条共用色带，未记录有效时区时只区分正式区和缓冲区。 */
export function bandClass(order: BoardOrderLite) {
  if (!order.deadline && !['delivered', 'done'].includes(order.status)) {
    return ['cal-band--nodeadline', 'band-nd']
  }
  if (['delivered', 'done'].includes(order.status)) return ['cal-band--done', 'band-done']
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
  const deadline = localDateKey(order.deadline) ?? t('queue.calNoDeadline')
  return `#${order.order_no} · ${deadline} · ${t(`common.orderStatus.${order.status}`)}`
}
