// ============================================
// REQ-045（W7A · v90）：订单日期变更历史服务
// - isValidIanaTimezone：与 order-summary.serializer.ts 100% 同口径的严格 IANA 校验
// - recordOrderDateEvent：向 order_date_events 写一条**真实**日期变更记录
// - listOrderDateEvents：按单返回全部历史（id ASC，camelCase DTO）
//
// 设计口径（拍板，勿扩）：
//   1) 只记真实发生的变更——调用方先比对旧值/新值，确实变化才调用本服务；
//      迁移 v90 不回填历史，老单 NULL 即 NULL。
//   2) note 是变更附言（如「买家要求延后一周」）：入参后剥除控制字符并截断 200 字，
//      只承载中性记录事实，序列化器（白名单）会再做一层防御。
//   3) database 入参显式传入（而非隐式 import connection）——与迁移/事务内调用
//      同库实例，保证「更新 + 留痕」在同一事务内原子。
// ============================================

import type Database from 'better-sqlite3'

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
 * 严格 IANA 时区校验——与 order-summary.serializer.ts 的 normalizeTimezone
 * 100% 同口径：非空、长度 ≤64、安全字符集（字母/数字/_/+/-），且必须能被
 * Intl.DateTimeFormat 真正解析。'UTC+8' / 'Mars/Olympus' / 空串一律 false。
 */
export function isValidIanaTimezone(timezone: string): boolean {
  if (typeof timezone !== 'string') return false
  const tz = timezone.trim()
  if (tz === '' || tz.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(tz)) return false
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: tz })
    return true
  } catch {
    return false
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

/** note 防御：剥除控制字符（保留换行/制表，与序列化器 scrubStatementText 同口径）+ 截断 200 字 */
function stripControlChars(input: string): string {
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
  database.prepare(`
    INSERT INTO order_date_events (order_id, field, actor_role, old_value, new_value, note, order_timezone)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    params.orderId,
    params.field,
    params.actorRole,
    params.oldValue,
    params.newValue,
    scrubNote(params.note),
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
