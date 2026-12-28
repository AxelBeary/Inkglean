// ============================================
// REQ-045（W7A · v90）：订单日期变更历史服务
// - isValidIanaTimezone：排除偏移量，校验明确记录的 IANA 时区
// - recordOrderDateEvent：向 order_date_events 写一条**真实**日期变更记录
// - listOrderDateEvents：按单返回全部历史（id ASC，camelCase DTO）
//
// 设计口径（拍板，勿扩）：
//   1) 只记真实发生的变更或非空附言，剥除控制字符后再判断；
//      迁移 v90 不回填历史，老单 NULL 即 NULL。
//   2) note 是变更附言（如「买家要求延后一周」）：入参后剥除控制字符并截断 200 字，
//      只承载中性记录事实，序列化器（白名单）会再做一层防御。
//   3) database 入参显式传入（而非隐式 import connection）——与迁移/事务内调用
//      同库实例，保证「更新 + 留痕」在同一事务内原子。
// ============================================

import type Database from 'better-sqlite3'
import { isValidLocalDateString, parseSqliteUtcDate } from '../../utils/date.js'

/** 可记录的日期字段（三轨日期 + 时区；CHECK 不进库层，由本服务类型层约束） */
export type OrderDateField =
  | 'deadline'
  | 'start_date'
  | 'order_timezone'
  | 'buyer_expected_date'
  | 'confirmed_delivery_date'

/** 变更发起方（与 order_activity_logs / 前端 OrderDateEventDTO 统一使用 client） */
export type DateEventActorRole = 'artist' | 'client' | 'system'

/**
 * 非空、长度 ≤64、以字母起始，排除新版 Intl 可解析的纯偏移（例如 +08）。
 * Intl.DateTimeFormat 校验命名时区，'UTC+8' / 'Mars/Olympus' 均不合法。
 */
export function isValidIanaTimezone(timezone: string): boolean {
  if (typeof timezone !== 'string') return false
  const tz = timezone.trim()
  if (tz.length > 64 || !/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(tz)) return false
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/** 纯日期可以直接展示和比较。UTC 时刻须先确认订单时区，禁止回退到服务器本地日。 */
function calendarDay(raw: string | null, format: Intl.DateTimeFormat | null): string | null {
  if (!raw || !isValidLocalDateString(raw.slice(0, 10))) return null
  if (raw.length === 10) return raw
  if (!format) return null
  const date = /(?:Z|[+-]\d{2}:\d{2})$/.test(raw) ? new Date(raw) : parseSqliteUtcDate(raw)
  return Number.isFinite(date.getTime()) ? format.format(date) : null
}

function dayFormatter(timeZone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
}

export function toOrderCalendarDate(raw: string | null, orderTimezone: string | null | undefined): string | null {
  const tz = orderTimezone?.trim()
  return calendarDay(raw, tz && isValidIanaTimezone(tz) ? dayFormatter(tz) : null)
}

/** 单次查询内按订单时区复用校验结果与 Intl.DateTimeFormat，避免逐单重复构造。 */
export function createOrderCalendarFormatter() {
  const formatters = new Map<string, Intl.DateTimeFormat | null>()
  return (raw: string | null, orderTimezone: string | null | undefined): string | null => {
    const tz = orderTimezone?.trim()
    if (!tz) return calendarDay(raw, null)
    let format = formatters.get(tz)
    if (format === undefined) {
      format = isValidIanaTimezone(tz) ? dayFormatter(tz) : null
      formatters.set(tz, format)
    }
    return calendarDay(raw, format)
  }
}

/** 每次查询固定同一个当前时间，每个订单时区只创建一次格式化器。 */
export function createDeadlineCounter(now = new Date()) {
  const zones = new Map<string, { format: Intl.DateTimeFormat; today: number }>()
  return (order: { deadline: string | null; order_timezone: string | null }): number | null => {
    const tz = order.order_timezone?.trim()
    if (!tz || !order.deadline) return null
    let zone = zones.get(tz)
    if (!zone) {
      if (!isValidIanaTimezone(tz)) return null
      const format = dayFormatter(tz)
      zone = { format, today: Date.parse(format.format(now)) }
      zones.set(tz, zone)
    }
    // 先转为订单日历日，再用 UTC 午夜差避开夏令时。
    const day = calendarDay(order.deadline, zone.format)
    return day ? (Date.parse(day) - zone.today) / 86_400_000 : null
  }
}

/** recordOrderDateEvent 入参 */
export interface RecordOrderDateEventParams {
  orderId: number
  field: OrderDateField
  actorRole: DateEventActorRole
  oldValue: string | null
  newValue: string | null
  /** 变更附言：剥除控制字符并截断 200 字；空白/缺失记 null */
  note?: string | null
  /** 本次变更发生时该单明确记录的时区（未确认即 null，不推断） */
  orderTimezone?: string | null
}

/** note/摘要共用防御：剥除控制字符（保留换行/制表） */
export function stripControlChars(input: string): string {
  let out = ''
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i)
    if (code === 0x09 || code === 0x0a || code === 0x0d || (code >= 0x20 && code !== 0x7f)) {
      out += input[i]
    }
  }
  return out
}

function scrubNote(note: string | null | undefined): string | null {
  if (typeof note !== 'string') return null
  const cleaned = stripControlChars(note).trim().slice(0, 200)
  return cleaned === '' ? null : cleaned
}

/**
 * 写入一条真实日期变更记录。必须在调用方的数据库事务内执行
 * （更新与留痕同事务原子，半截失败一起回滚）。
 */
export function recordOrderDateEvent(
  database: Database.Database,
  params: RecordOrderDateEventParams
): void {
  const note = scrubNote(params.note)
  if (params.oldValue === params.newValue && !note) return
  database.prepare(`
    INSERT INTO order_date_events (order_id, field, actor_role, old_value, new_value, note, order_timezone)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    params.orderId,
    params.field,
    params.actorRole,
    params.oldValue,
    params.newValue,
    note,
    params.orderTimezone ?? null
  )
}

/** order_date_events 行（snake_case 库层） */
interface DateEventRow {
  id: number
  field: string
  actor_role: string
  old_value: string | null
  new_value: string | null
  note: string | null
  order_timezone: string | null
  created_at: string | null
}

/** 对外 DTO（camelCase，与订单其余视图同轨） */
export interface OrderDateEventDTO {
  id: number
  field: string
  actorRole: string
  oldValue: string | null
  newValue: string | null
  note: string | null
  orderTimezone: string | null
  createdAt: string | null
}

/** 按单返回全部真实日期变更历史（id ASC = 时间序） */
export function listOrderDateEvents(database: Database.Database, orderId: number): OrderDateEventDTO[] {
  const rows = database.prepare(`
    SELECT id, field, actor_role, old_value, new_value, note, order_timezone, created_at
    FROM order_date_events
    WHERE order_id = ?
    ORDER BY id ASC
  `).all(orderId) as DateEventRow[]
  return rows.map(r => ({
    id: r.id,
    field: r.field,
    actorRole: r.actor_role,
    oldValue: r.old_value,
    newValue: r.new_value,
    note: r.note,
    orderTimezone: r.order_timezone,
    createdAt: r.created_at
  }))
}
