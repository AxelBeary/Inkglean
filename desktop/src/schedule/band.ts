// 排期六态色带与日期口径（9/4 主页重设计落码波1 · 契约层）。
// 判定顺序照 web/src/components/artist/queue/queue-band.ts 原样平移，不许改序：
// 未设截稿 → 已完成 → 逾期 → 临期（≤3 天）→ 缓冲 → 正式在画。
// 桌面端差异只有两处：①类名走定稿原型的 .band.<tone>；②daysLeft 独立一份——
// 口径与 components/home/localGlance.ts 的 localDaysLeft 完全相同（本地零点差），
// 独立是为了不让 schedule 域反向依赖 components/home（层次倒置）。
import type { SchedOrder } from './types'

/** 六态：与 CSS 类名一一对应（.band.formal / .buffer / .soon / .over / .done / .nodeadline） */
export type BandTone = 'nodeadline' | 'done' | 'over' | 'soon' | 'buffer' | 'formal'

/** 解析后端日期串为本地 Date（兼容 YYYY-MM-DD 与 ISO）；空/非法返 null。
 *  纯日期串必须按**本地零点**建：`new Date('2026-09-20')` 按规范走 UTC 零点，
 *  负偏移时区（UTC-x）下本地分量掉回前一天，而本文件与 drag.ts 一律取本地分量比较
 *  → daysLeft/色带/拖拽钳制整体漂一天。本机 UTC+8 与 CI UTC 都测不出来，
 *  但桌面版是装在画师机器上的，不能赌时区。 */
export function parseDate(s: string | null | undefined): Date | null {
  if (!s) return null
  const trimmed = s.trim()
  if (!trimmed) return null
  const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed)
  if (ymd) {
    // F0030: 非法日历日（如 2026-02-31）会被 Date 静默滚到 3 月，必须回读年月日校验，脏串一律判非法
    const y = Number(ymd[1]), m = Number(ymd[2]), day = Number(ymd[3])
    const d = new Date(y, m - 1, day)
    if (d.getFullYear() !== y || d.getMonth() !== m - 1 || d.getDate() !== day) return null
    return d
  }
  // SQLite 空格时间串是 UTC；已有时区的 ISO 和无时区的本地 T 串保持原义。
  const sqlite = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(trimmed)
  const d = new Date(sqlite ? trimmed.replace(' ', 'T') + 'Z' : trimmed)
  return Number.isNaN(d.getTime()) ? null : d
}

/** Date 转 YYYY-MM-DD 键（本地时区） */
export function dateKey(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

/** 今天本地零点（一切日级比较的基准；用 UTC 直接比会差一天，网页端围剿 a1-7 同源教训） */
export function todayStart(): Date {
  const n = new Date()
  return new Date(n.getFullYear(), n.getMonth(), n.getDate())
}

// 每个订单时区只创建一份格式化器，月历同一行会跨多个日期格。
const dateFormats = new Map<string, Intl.DateTimeFormat>()

function orderDayFormatter(timezone: string | null | undefined) {
  const timeZone = timezone?.trim()
  if (!timeZone || !/^[A-Za-z]/.test(timeZone)) return null
  let format = dateFormats.get(timeZone)
  if (!format) {
    try {
      format = new Intl.DateTimeFormat('sv-SE', { timeZone })
      dateFormats.set(timeZone, format)
    } catch {
      return null
    }
  }
  return format
}

export function orderToday(o: SchedOrder): string | undefined {
  return orderDayFormatter(o.orderTimezone)?.format(new Date())
}

/** 纯日期按订单日历日保留，SQLite UTC 时间戳先转到订单时区。 */
function cloudCalendar(value: string | null, timezone: string | null | undefined) {
  if (!value) return null
  const raw = value.trim()
  const date = raw.slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !parseDate(date)) return null
  const format = orderDayFormatter(timezone)
  if (!format) return null
  if (raw === date) return { day: date, format }
  // 云端 SQLite 空格串为 UTC。ISO 时刻必须有偏移，不能让 Date 隐式套用设备时区。
  const instant = raw[10] === ' ' ? raw.replace(' ', 'T') + 'Z' : raw
  if (!/^T(?:[01]\d|2[0-3]):\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(instant.slice(10))) return null
  const parsed = parseDate(instant)
  return parsed ? { day: format.format(parsed), format } : null
}

/** 云端日期按订单时区换算 YYYY-MM-DD；无法换算时只保留原始日期前缀作事实展示，不用于倒计时/逾期计算 */
export function cloudCalendarDay(value: string | null | undefined, timezone: string | null | undefined): string | null {
  if (!value) return null
  return cloudCalendar(value, timezone)?.day ?? value.trim().slice(0, 10)
}

/** 月历、列表共用日期事实。云单无法换算时只显示原始日期，不据此计算剩余日数。 */
export function orderCalendarDay(o: SchedOrder, value: string | null): string | null {
  if (o.key.startsWith('local-')) {
    const date = parseDate(value)
    return date && dateKey(date)
  }
  return cloudCalendarDay(value, o.orderTimezone)
}

export function orderDeadlineDay(o: SchedOrder): string | null {
  return orderCalendarDay(o, o.deadline)
}

export function daysLeftInTimezone(
  deadline: string | null,
  timezone: string | null | undefined,
  now = new Date()
): number | null {
  const calendar = cloudCalendar(deadline, timezone)
  if (!calendar) return null
  return (Date.parse(calendar.day) - Date.parse(calendar.format.format(now))) / 86400000
}

export function orderDaysLeft(o: SchedOrder): number | null {
  return o.key.startsWith('local-') ? daysLeft(o.deadline) : daysLeftInTimezone(o.deadline, o.orderTimezone)
}

/** 截稿日与今天零点差几天（负数=已逾期）；空/非法返 null（供本地记账单等本地日历日场景使用） */
export function daysLeft(deadline: string | null): number | null {
  const d = parseDate(deadline)
  if (!d) return null
  const a = todayStart().getTime()
  const b = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  return Math.round((b - a) / 86400000)
}

/** 六态判定，缺失时区的云端单保留原始区位。 */
export function bandTone(o: SchedOrder): BandTone {
  if (!o.deadline && !o.done) return 'nodeadline'
  if (o.done) return 'done'
  const dl = orderDaysLeft(o)
  if (dl !== null && dl < 0) return 'over'
  if (dl !== null && dl <= 3) return 'soon'
  return o.zone === 'buffer' ? 'buffer' : 'formal'
}

/** 带内文字：客户-档位（超长由 CSS 截断）；未设截稿且未完成前置警示符（REQ 色带标准） */
export function bandLabel(o: SchedOrder): string {
  const base = o.who ? `${o.who}-${o.what}` : o.what
  return !o.deadline && !o.done ? `⚠ ${base}` : base
}
