/** 常用 IANA 订单时区选项（全端单源，供下单页与订单日期卡共用；allow-create 支持自填其他合法 IANA 时区） */
export const COMMON_ORDER_TIMEZONES = [
  'Asia/Shanghai', 'Asia/Tokyo', 'Asia/Taipei',
  'America/Los_Angeles', 'America/New_York', 'Europe/London', 'UTC'
] as const

/** 新版 Intl 也接受 +08 等固定偏移，订单要求明确的命名时区。 */
export function orderDayFormatter(timeZone: string | null | undefined) {
  if (!timeZone || timeZone.length > 64 || !/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(timeZone)) return null
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
  } catch {
    return null
  }
}

/** 纯日期保留原值，带时刻的截稿时间按订单时区换算。 */
export function orderCalendarDay(raw: string | null | undefined, timeZone: string | null | undefined): string | null {
  if (!raw || !timeZone) return null
  const day = raw.slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  const date = new Date(day)
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) return null
  try {
    const format = orderDayFormatter(timeZone)
    if (!format) return null
    if (raw === day) return day
    // SQLite 存储 UTC 时刻，ISO 输入须自带时区，避免静默套用设备时区。
    const instant = raw[10] === ' ' ? raw.replace(' ', 'T') + 'Z' : raw
    if (!/T(?:[01]\d|2[0-3]):\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(instant)) return null
    return format.format(new Date(instant))
  } catch {
    return null
  }
}
