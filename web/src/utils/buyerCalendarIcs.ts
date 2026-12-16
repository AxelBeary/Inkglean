import { orderCalendarDay } from './orderCalendarDay'

/**
 * REQ-045 · I21：买家单次交付日历提醒文件（.ics）生成器
 *
 * 已拍板的订单时区规则（不可退让）：
 * - `orderTimezone` 缺失/空串/非合法 IANA 时区、或 `calendarDate`（YYYY-MM-DD）缺失/非法时，
 *   一律拒生成并返回结构化原因，**绝不从设备/浏览器时区静默推断**。
 * - 仅当两者均合法且订单非 `cancelled` 时，产出 RFC 5545 合规的单笔全天事件。
 * - 全天事件用 `DTSTART;VALUE=DATE` / `DTEND;VALUE=DATE`（下一日历日，DATE 值不含时区）；
 *   订单时区以文本形式写入 DESCRIPTION，让买家知情，而不是伪造成浮动时间。
 * - 事件内容只含订单号、交付日与提示语，**绝不包含私密查单 token 或任何联系方式**。
 */

export interface BuyerOrderIcsInput {
  /** 订单号（公开可见标识，允许出现在事件标题里） */
  orderNo: string
  /** 下单时选定的 IANA 时区；缺失/空串/非法一律拒生成 */
  orderTimezone?: string | null
  /** 交付日期 YYYY-MM-DD，或带时间的 UTC/SQLite/ISO 串；缺失/非法一律拒生成 */
  calendarDate?: string | null
  /** 订单状态；`cancelled` 拒生成（提醒已无意义且易误导） */
  orderStatus?: string | null
  /** 输出语言（默认 'zh-CN' 保持向后兼容；'en' / 'en-*' 输出英文日历文案） */
  locale?: string | null
}

export type BuyerIcsFailureReason = 'missing_timezone' | 'invalid_timezone' | 'invalid_date' | 'cancelled_order' | 'delivered_order'

export type BuyerIcsResult =
  | { ok: true; content: string }
  | { ok: false; reason: BuyerIcsFailureReason }

/** ICS 文本行统一 CRLF（RFC 5545 §3.1 硬性要求） */
const CRLF = '\r\n'
/** 每行（含首个字节）不超过 75 个八位组；折叠以 CRLF + 单空格接续 */
const MAX_LINE_OCTETS = 75

/** 校验是否为 Intl 认可的 IANA 时区（空串/伪值会抛 RangeError） */
function isValidIanaTimezone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat(undefined, { timeZone })
    return true
  } catch {
    return false
  }
}

/** RFC 5545 §3.3.11 文本转义：反斜杠、分号、逗号、换行 */
function escapeIcsText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n/g, '\\n')
    .replace(/[\r\n]/g, '\\n')
}

/** YYYY-MM-DD → YYYYMMDD（DTSTART/DTEND 的 DATE 值格式） */
function toIcsDate(date: string): string {
  return date.replace(/-/g, '')
}

/** 交付日的下一日历日（作为非含端的 DTEND，全天事件按 RFC 5545 排除末日） */
function nextCalendarDate(date: string): string {
  const [y, m, d] = date.split('-').map((part) => Number(part))
  const next = new Date(Date.UTC(y, m - 1, d + 1))
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`
}

/**
 * RFC 5545 §3.1 折叠：行长按 UTF-8 八位组计，超限折行为 `CRLF + 空格` 接续行。
 * 按八位组（而非 UTF-16 码元）切分，避免中文描述行超长被部分实现拒收。
 */
function foldIcsLine(line: string): string {
  const bytes = new TextEncoder().encode(line)
  if (bytes.length <= MAX_LINE_OCTETS) return line
  const chunks: string[] = []
  let start = 0
  let first = true
  while (start < bytes.length) {
    // 首段可占满 75 八位组；接续行首有折叠空格，只能占 74
    let limit = first ? MAX_LINE_OCTETS : MAX_LINE_OCTETS - 1
    let end = Math.min(start + limit, bytes.length)
    // 向前回退到 UTF-8 字符边界（续字节 0b10xxxxxx 不得单独成段）
    while (end > start && end < bytes.length && (bytes[end]! & 0xc0) === 0x80) end--
    chunks.push((first ? '' : ' ') + new TextDecoder().decode(bytes.subarray(start, end)))
    start = end
    first = false
  }
  return chunks.join(CRLF)
}

/**
 * 能否为该订单生成买家日历提醒：时区与日期均合法、且订单未取消。
 * 供 UI 决定是否展示「添加到日历」入口；不产出任何文件。
 */
export function canGenerateBuyerIcs(input: BuyerOrderIcsInput): boolean {
  const timezone = (input.orderTimezone ?? '').trim()
  if (!timezone) return false
  if (!isValidIanaTimezone(timezone)) return false
  const rawDate = (input.calendarDate ?? '').trim()
  if (!rawDate || !orderCalendarDay(rawDate, timezone)) return false
  return input.orderStatus !== 'cancelled' && input.orderStatus !== 'delivered'
}

/**
 * 生成单笔订单的全天交付提醒 .ics 文本。
 * 拒生成时返回 `{ ok: false, reason }`，调用方按 reason 提示，严禁回退到设备时区。
 */
export function buildBuyerOrderIcs(input: BuyerOrderIcsInput): BuyerIcsResult {
  const timezone = (input.orderTimezone ?? '').trim()
  if (!timezone) return { ok: false, reason: 'missing_timezone' }
  if (!isValidIanaTimezone(timezone)) return { ok: false, reason: 'invalid_timezone' }
  const rawDate = (input.calendarDate ?? '').trim()
  const date = rawDate ? orderCalendarDay(rawDate, timezone) : null
  if (!date) return { ok: false, reason: 'invalid_date' }
  if (input.orderStatus === 'cancelled') return { ok: false, reason: 'cancelled_order' }
  if (input.orderStatus === 'delivered') return { ok: false, reason: 'delivered_order' }

  const isEn = input.locale?.startsWith('en')
  const prodId = isEn
    ? 'PRODID:-//Inkglean//Buyer Order Reminder//EN'
    : 'PRODID:-//Inkglean//Buyer Order Reminder//CN'
  const summary = isEn
    ? `Inkglean Order ${input.orderNo} Delivery Date`
    : `Inkglean 订单 ${input.orderNo} 交付日`
  const description = isEn
    ? [
        `Order timezone: ${timezone}`,
        'Generated in the timezone selected when the order was placed. If the order is rescheduled later, please return to the order tracking page to add the calendar reminder again.',
      ].join('\n')
    : [
        `订单时区：${timezone}`,
        '本提醒按下单时选择的订单时区生成；若订单后续改期，请回到查单页重新添加日历提醒。',
      ].join('\n')

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    prodId,
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${escapeIcsText(input.orderNo)}-${toIcsDate(date)}@inkglean`,
    `DTSTAMP:${toIcsDate(date)}T000000Z`,
    `DTSTART;VALUE=DATE:${toIcsDate(date)}`,
    `DTEND;VALUE=DATE:${toIcsDate(nextCalendarDate(date))}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `DESCRIPTION:${escapeIcsText(description)}`,
    'TRANSP:TRANSPARENT',
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return { ok: true, content: lines.map(foldIcsLine).join(CRLF) + CRLF }
}

/**
 * 把已生成的 .ics 文本落为浏览器下载（blob → a.click → 延迟注销，链路口径同 utils/download.ts）。
 * 文件名含订单号，便于买家在下载目录中辨认。
 */
export function downloadBuyerOrderIcs(icsContent: string, orderNo: string): void {
  const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' })
  const objectUrl = URL.createObjectURL(blob)
  try {
    const a = document.createElement('a')
    a.href = objectUrl
    a.download = `inkglean-order-${orderNo}.ics`
    a.click()
  } catch (err) {
    URL.revokeObjectURL(objectUrl)
    throw err
  }
  setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000)
}
