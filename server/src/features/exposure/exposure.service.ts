import db from '../../db/connection.js'

// ============================================
// 展示位曝光聚合 + 画师「悄悄话」（B7，卡 t-mwzxhtr8-eztegc）
//
// 判断结论（卡面第一条验收）：**不复用 events 表 / EVENT_WHITELIST**，但复用其批量上报
// 与隐私纪律。三条硬理由：
//   ① /api/events 的匿名上报必须带 anon token（v44 anon_tokens，localStorage 里 30 天
//      滚动的持久标识）——与本卡「不带任何用户标识、不设 cookie」直接冲突；
//   ② events 是一条事件一行，聚合要靠 GROUP BY 扫全表；本卡要的是 (画师,日,类型,位置)
//      四维累加计数，且 events.artist_id 语义是「上报者」而非「被曝光者」；
//   ③ 白名单事件名是「动作」语义（表单步骤/后台页），没有 slug 维度，也没有 day 维度。
// 故新建 artist_exposure_daily（v89），但隐私口径与批量形态与 /api/events 一致。
//
// 隐私铁律（用户拍板）：本模块**只写计数**，(artist_id, day, kind, surface, count) 之外
// 一个字段都不落——无 IP、无 UA、无 cookie、无指纹、无会话 id。计数按天累加，
// 事后无法回溯到任何一个访客。request.ip 只用于进程内限流桶（rateLimit），不入库。
// ============================================

/** 曝光类型：impression=看到卡片 / peek=点开预览 / visit=走进画师主页 */
export const EXPOSURE_KINDS = ['impression', 'peek', 'visit'] as const
export type ExposureKind = (typeof EXPOSURE_KINDS)[number]

/** 展示位：hub=平台首页展示位 / list=全部画师列表 / peek=预览弹层 */
export const EXPOSURE_SURFACES = ['hub', 'list', 'peek'] as const
export type ExposureSurface = (typeof EXPOSURE_SURFACES)[number]

/** 单请求事件上限（卡面「批量 ≤ 40」；前端 useExposure 也按 40 切片） */
export const MAX_EXPOSURE_EVENTS = 40
/** slug（= 画师 subdomain）长度上限（卡面「slug 长度 ≤ 64」） */
export const MAX_SLUG_LENGTH = 64

/**
 * 日界时区：**固定 Asia/Shanghai**（卡面「day 固定 Asia/Shanghai 时区」）。
 *
 * 为什么不沿用全仓的「本机本地时间」口径（server/src/utils/date.ts 的 toLocalDateString）：
 * 那个函数依赖进程 TZ，而本表的 day 是**主键的一部分**——一旦某次部署 TZ 配错或容器
 * 时区漂移，同一天会被拆成两个 day 行，历史数据永久错位且无法追溯修复。
 * 这里显式带 timeZone 选项，结果与进程 TZ 无关，可复现、可单测。
 *
 * 格式取 'YYYY-MM-DD'：'sv-SE' 的短日期格式就是 ISO 序（与 v3 原型
 * AGENTS/homepage-20261128/ref2/v3/src/lib/day.ts 同款写法同款理由）。
 */
export const EXPOSURE_TZ = 'Asia/Shanghai'
const DAY_FORMATTER = new Intl.DateTimeFormat('sv-SE', {
  timeZone: EXPOSURE_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
})

/** 某时刻在 EXPOSURE_TZ 下的自然日（'YYYY-MM-DD'） */
export function exposureDay(date: Date = new Date()): string {
  return DAY_FORMATTER.format(date)
}

/**
 * 「昨天」的自然日。Asia/Shanghai 无夏令时，故「此刻减 24 小时」再取自然日
 * 恒等于昨日（有 DST 的时区不能这么算，这里安全）。
 */
export function exposureYesterday(date: Date = new Date()): string {
  return exposureDay(new Date(date.getTime() - 24 * 60 * 60 * 1000))
}

/** 一条待落库的曝光（已通过枚举/长度校验） */
export interface ExposureEvent {
  slug: string
  kind: ExposureKind
  surface: ExposureSurface
}

/** 从请求体里解出合法事件；非法条目**静默丢弃**（卡面「否则丢弃该条不报错」） */
export function parseExposureEvents(body: unknown): ExposureEvent[] {
  const list = (body as { events?: unknown } | null | undefined)?.events
  if (!Array.isArray(list)) return []
  const out: ExposureEvent[] = []
  for (const raw of list.slice(0, MAX_EXPOSURE_EVENTS)) {
    if (!raw || typeof raw !== 'object') continue
    const { slug, kind, surface } = raw as Record<string, unknown>
    if (typeof slug !== 'string' || slug.length === 0 || slug.length > MAX_SLUG_LENGTH) continue
    if (!(EXPOSURE_KINDS as readonly unknown[]).includes(kind)) continue
    if (!(EXPOSURE_SURFACES as readonly unknown[]).includes(surface)) continue
    out.push({ slug, kind: kind as ExposureKind, surface: surface as ExposureSurface })
  }
  return out
}

/** artists 行（本模块只需要两列，避免 SELECT * 把 totp_secret 带进这条公开路径的调用栈） */
interface ArtistLookupRow {
  id: number
  subdomain: string
}

/** 聚合累加行 */
interface AggRow {
  artistId: number
  kind: ExposureKind
  surface: ExposureSurface
  count: number
}

/**
 * 按 (画师, 日, 类型, 位置) 累加计数。未知 slug 直接忽略（卡面「未知 slug 忽略」）。
 *
 * @returns 实际被计入的事件条数（slug 解析得到画师的条目数）；被忽略的由调用方算差值上报
 */
export function recordExposure(events: ExposureEvent[], now: Date = new Date()): number {
  if (events.length === 0) return 0

  const slugs = [...new Set(events.map(e => e.slug))]
  const placeholders = slugs.map(() => '?').join(',')
  // 只认未软删的画师：软删画师的卡片不会出现在任何展示位上，计数没有意义。
  // 不额外要求「可见」——hidden/下架画师本就不会被投放，自然拿到 0 曝光；
  // 在这里做可见性过滤反而会把「昨天被看到、今天下架」的历史计数判成脏数据。
  const rows = db.prepare(
    `SELECT id, subdomain FROM artists WHERE deleted_at IS NULL AND subdomain IN (${placeholders})`
  ).all(...slugs) as ArtistLookupRow[]
  const idBySlug = new Map(rows.map(r => [r.subdomain, r.id]))

  const day = exposureDay(now)
  const agg = new Map<string, AggRow>()
  let received = 0
  for (const e of events) {
    const artistId = idBySlug.get(e.slug)
    if (!artistId) continue
    received += 1
    const key = `${artistId}|${e.kind}|${e.surface}`
    const hit = agg.get(key)
    if (hit) hit.count += 1
    else agg.set(key, { artistId, kind: e.kind, surface: e.surface, count: 1 })
  }
  if (agg.size === 0) return 0

  // 单事务：一批上报要么整体累加、要么整体不动，不留半批
  const upsert = db.prepare(`
    INSERT INTO artist_exposure_daily (artist_id, day, kind, surface, count)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(artist_id, day, kind, surface) DO UPDATE SET count = count + excluded.count
  `)
  db.transaction(() => {
    for (const row of agg.values()) {
      upsert.run(row.artistId, day, row.kind, row.surface, row.count)
    }
  })()
  return received
}

/** 昨日三档合计（画师后台悄悄话的唯一数据来源） */
export interface ExposureTotals {
  impression: number
  peek: number
  visit: number
}

/** 取某画师某日的三档合计（缺档按 0） */
export function getExposureTotals(artistId: number, day: string): ExposureTotals {
  const rows = db.prepare(`
    SELECT kind, COALESCE(SUM(count), 0) AS n
    FROM artist_exposure_daily
    WHERE artist_id = ? AND day = ?
    GROUP BY kind
  `).all(artistId, day) as Array<{ kind: ExposureKind; n: number }>
  const totals: ExposureTotals = { impression: 0, peek: 0, visit: 0 }
  for (const r of rows) {
    if (r.kind in totals) totals[r.kind] = r.n
  }
  return totals
}

/**
 * 首次露出的那句话：只说「你已经在里面了」，不要求画师做任何设置
 * （v3 原型 exposure.ts:105 的原话口径）。
 */
export const FIRST_QUIET_NOTE = '你的主页已经出现在平台首页的展示位里了——什么都不用设置。'

/**
 * 画师「悄悄话」——和每日问候一样克制（v3 原型 exposure.ts:73-113 的口径）：
 *   - 一天最多一句；
 *   - 昨天没人看到就一个字都不说（**也不占用今天的名额**）；
 *   - 第一次露出时，只告诉你「已经在首页里了」。
 *
 * @returns 今天该说的那一句；null = 今天不打扰
 */
export function claimQuietNote(artistId: number, now: Date = new Date()): string | null {
  const row = db.prepare(
    'SELECT id, quiet_note_day FROM artists WHERE id = ? AND deleted_at IS NULL'
  ).get(artistId) as { id: number; quiet_note_day: string | null } | undefined
  if (!row) return null

  const today = exposureDay(now)
  // 今天已经说过了：不再开口（不是「已读」，是「今天的名额用完了」）
  if (row.quiet_note_day === today) return null

  const totals = getExposureTotals(artistId, exposureYesterday(now))
  // 昨天没人看到 → 一个字都不说，且**不写 quiet_note_day**（名额留给下一个有曝光的日子）
  if (totals.impression === 0) return null

  // 抢占今天的名额：条件 UPDATE 而不是「读后写」——并发的两次仪表盘请求只有一次能拿到 1 行变更，
  // 另一次返回 null，杜绝同一天两句话都落到前端。
  const claimed = db.prepare(
    'UPDATE artists SET quiet_note_day = ? WHERE id = ? AND (quiet_note_day IS NULL OR quiet_note_day <> ?)'
  ).run(today, artistId, today).changes
  if (claimed !== 1) return null

  // 首次（从没说过话）只报「已在展示位」；之后才报具体数字
  if (row.quiet_note_day === null) return FIRST_QUIET_NOTE

  const parts = [`昨天，你的主页被看到 ${totals.impression} 次`]
  // 为 0 的分句省略（卡面原文）
  if (totals.peek > 0) parts.push(`${totals.peek} 位点开了预览`)
  if (totals.visit > 0) parts.push(`${totals.visit} 位走进了你的主页`)
  return `${parts.join('，')}。`
}
