import crypto from 'crypto'
import db from '../../db/connection.js'
import { parseSqliteUtcDate, toLocalDateString } from '../../utils/date.js'

// ============================================
// 日历订阅（ICS）服务 — oimimo 吸纳批一（类2：网页端做到更好）
// 原版受单机架构限制仅局域网可用；拾绘为公网服务，一条带私密令牌的链接
// 即可让手机日历（iOS/Android）在任何网络下同步排期与截稿日。
// 令牌即凭证：128bit+ 随机 base64url，泄露可旋转（旧链接立即失效）。
// ============================================

/** 进入日历的订单状态（与看板「进行中」口径一致；done/delivered/cancelled 不进） */
const FEED_ACTIVE_STATUSES = ['pending', 'confirmed', 'wip', 'revision'] as const

interface FeedOrderRow {
  id: number
  order_no: string
  client_name: string | null
  client_qq: string
  status: string
  start_date: string | null
  deadline: string
}

interface FeedArtistRow {
  id: number
  name: string
  calendar_feed_enabled: number
  calendar_feed_token: string | null
}

/** 画师端日历订阅状态 */
export interface CalendarFeedInfo {
  enabled: boolean
  /** 订阅路径（含令牌），前端拼 window.location.origin 即得完整链接；未启用为 null */
  url: string | null
}

/** 生成新订阅令牌（base64url，URL 安全无需转义） */
function generateFeedToken(): string {
  return crypto.randomBytes(24).toString('base64url')
}

/** 订阅路径（公开路由 + 令牌查询参数） */
export function feedUrl(subdomain: string, token: string): string {
  return `/api/public/artist/${subdomain}/calendar.ics?token=${token}`
}

/** 读取画师订阅状态（令牌不落响应，只回拼好的 url） */
export function getFeedInfo(artistId: number): CalendarFeedInfo {
  const artist = db.prepare(
    'SELECT subdomain, calendar_feed_enabled, calendar_feed_token FROM artists WHERE id = ?'
  ).get(artistId) as (FeedArtistRow & { subdomain: string }) | undefined
  if (!artist) return { enabled: false, url: null }
  const enabled = !!artist.calendar_feed_enabled && !!artist.calendar_feed_token
  return {
    enabled,
    url: enabled ? feedUrl(artist.subdomain, artist.calendar_feed_token as string) : null
  }
}

/** 开关订阅：首次开启时生成令牌；关闭只落开关不清令牌（重开沿用原链接） */
export function setFeedEnabled(artistId: number, enabled: boolean): CalendarFeedInfo {
  const row = db.prepare('SELECT calendar_feed_token, subdomain FROM artists WHERE id = ?').get(artistId) as
    | { calendar_feed_token: string | null; subdomain: string }
    | undefined
  if (!row) return { enabled: false, url: null }
  if (enabled && !row.calendar_feed_token) {
    db.prepare('UPDATE artists SET calendar_feed_token = ? WHERE id = ?')
      .run(generateFeedToken(), artistId)
  }
  db.prepare('UPDATE artists SET calendar_feed_enabled = ? WHERE id = ?')
    .run(enabled ? 1 : 0, artistId)
  return getFeedInfo(artistId)
}

/** 旋转令牌：旧链接立即失效（泄露时的止损手段）；未启用时旋转不落开关 */
export function rotateFeedToken(artistId: number): CalendarFeedInfo {
  db.prepare('UPDATE artists SET calendar_feed_token = ? WHERE id = ?')
    .run(generateFeedToken(), artistId)
  return getFeedInfo(artistId)
}

/** 按公开路由口径取可订阅画师（未删除 + 未封禁 + 未隐身/未下架 + 已启用 + 有令牌），否则 undefined */
export function getFeedArtist(subdomain: string): (FeedArtistRow & { subdomain: string }) | undefined {
  // 顺带修既存漏判：hidden 画师日历订阅此前未挡（SQL 只过 is_banned）；
  // v76 一并挡下平台下架（home_takedown_at），与公开路由可见性口径对齐。
  const artist = db.prepare(
    "SELECT id, name, subdomain, calendar_feed_enabled, calendar_feed_token FROM artists WHERE subdomain = ? AND deleted_at IS NULL AND is_banned = 0 AND status != 'hidden' AND home_takedown_at IS NULL"
  ).get(subdomain) as (FeedArtistRow & { subdomain: string }) | undefined
  if (!artist || !artist.calendar_feed_enabled || !artist.calendar_feed_token) return undefined
  return artist
}

/** 令牌恒定时间比对（防时序侧信道） */
export function verifyFeedToken(expected: string, provided: string): boolean {
  const a = Buffer.from(expected)
  const b = Buffer.from(provided)
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

// ─── ICS 序列化（RFC 5545 子集：全天事件，无时区依赖） ───

/** RFC 5545 文本转义：反斜杠 / 分号 / 逗号 / 换行 */
function escapeIcsText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n')
}

/** 行长折叠：RFC 5545 规定按 75 八位组（UTF-8 字节）而非字符数折叠 */
function foldLine(line: string): string {
  // F0120: 原实现按 UTF-16 字符数（line.length/slice），中文一字 3 字节却只算 1，
  // 导致含中文的 ICS 行实际字节数远超 75， violate RFC 5545 且部分客户端解析失败。
  // 改为按 UTF-8 八位组遍历累积：续行首的空格占 1 字节，故续行内容上限 74。
  const firstLimit = 75
  const contLimit = 74 // 75 - 续行前导空格 1 字节
  if (Buffer.byteLength(line, 'utf8') <= firstLimit) return line
  const parts: string[] = []
  let first = true
  let chars = Array.from(line) // 按 code point 切分，emoji 代理对不被拆开
  while (chars.length > 0) {
    const limit = first ? firstLimit : contLimit
    let bytes = 0
    let cut = 0
    while (cut < chars.length) {
      const charBytes = Buffer.byteLength(chars[cut], 'utf8')
      if (bytes + charBytes > limit) break
      bytes += charBytes
      cut++
    }
    if (cut === 0) cut = 1 // 单个 code point 就超限（极端），至少取 1 个避免死循环
    parts.push((first ? '' : ' ') + chars.slice(0, cut).join(''))
    chars = chars.slice(cut)
    first = false
  }
  return parts.join('\r\n')
}

/**
 * A04-04: 将 orders.deadline 归一为本地日历日 'YYYY-MM-DD'。
 * 生产写入口 updateDeadline 按 SQLite UTC 串（YYYY-MM-DD HH:MM:SS）落库，
 * 例如 UTC+8 的 2026-09-01 00:00 存为 '2026-08-31 16:00:00'；直接 slice(0, 10) 会提前 1 天。
 * 匹配 SQLite UTC 时间串且有效时转本地日历日；纯日期 'YYYY-MM-DD' 原样保留以兼容既有数据/测试。
 */
function resolveDeadlineLocalDate(deadline: string): string {
  const parsed = parseSqliteUtcDate(deadline)
  if (Number.isFinite(parsed.getTime())) {
    return toLocalDateString(parsed)
  }
  return deadline.slice(0, 10)
}

/** 'YYYY-MM-DD...' → 'YYYYMMDD'（调用方须先归一为本地日历日） */
function toIcsDate(dateLike: string): string {
  return dateLike.slice(0, 10).replaceAll('-', '')
}

/** 日期 +1 天（全天事件 DTEND 为排他日） */
function nextDay(dateLike: string): string {
  const d = new Date(`${dateLike.slice(0, 10)}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10).replaceAll('-', '')
}

const STATUS_LABEL: Record<string, string> = {
  pending: '待确认',
  confirmed: '已确认',
  wip: '制作中',
  revision: '修改中'
}

/**
 * 生成画师排期日历（ICS 文本）
 * - 有排期开始日：跨日事件（开始日 → 截稿日）
 * - 仅有截稿日：单日「截稿」提醒事件
 */
export function buildIcs(artist: FeedArtistRow, now: Date = new Date()): string {
  const orders = db.prepare(`
    SELECT id, order_no, client_name, client_qq, status, start_date, deadline
    FROM orders
    WHERE artist_id = ? AND deadline IS NOT NULL AND status IN (${FEED_ACTIVE_STATUSES.map(() => '?').join(',')})
    ORDER BY deadline ASC
  `).all(artist.id, ...FEED_ACTIVE_STATUSES) as FeedOrderRow[]

  const dtstamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Inkglean//Schedule Feed//CN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    foldLine(`X-WR-CALNAME:${escapeIcsText(`${artist.name} 的排期`)}`)
  ]

  for (const order of orders) {
    const client = order.client_name?.trim() || order.client_qq
    const statusLabel = STATUS_LABEL[order.status] || order.status
    const deadlineDate = resolveDeadlineLocalDate(order.deadline)
    const hasStart = !!order.start_date && order.start_date.slice(0, 10) <= deadlineDate
    const dtstart = hasStart ? toIcsDate(order.start_date as string) : toIcsDate(deadlineDate)
    const dtend = nextDay(deadlineDate)
    const summary = hasStart
      ? `${client}｜${order.order_no}`
      : `截稿｜${client}｜${order.order_no}`

    lines.push(
      'BEGIN:VEVENT',
      `UID:order-${order.id}@inkglean`,
      `DTSTAMP:${dtstamp}`,
      `DTSTART;VALUE=DATE:${dtstart}`,
      `DTEND;VALUE=DATE:${dtend}`,
      foldLine(`SUMMARY:${escapeIcsText(summary)}`),
      foldLine(`DESCRIPTION:${escapeIcsText(`单号 ${order.order_no} · ${statusLabel} · 截稿 ${deadlineDate}`)}`),
      'END:VEVENT'
    )
  }

  lines.push('END:VCALENDAR')
  return lines.join('\r\n') + '\r\n'
}
