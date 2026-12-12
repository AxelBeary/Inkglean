import db from '../../db/connection.js'
import { sanitizeStoredText } from '../../shared/sanitize.js'

// ============================================
// 留言板服务（F4）
// v75（P4 后端批）：留言补一列来源 IP（纠纷取证）——**只到管理端为止**
// ============================================

/**
 * 防泄露按构造做到：本常量是「非管理端读路径」的统一列清单，**刻意不含 ip**。
 * 画师不是执法者，也没有处置权——把「这条留言来自 113.x.x.x」摆进画师后台，可预见的后果是
 * 画师自行查 IP 归属 / 在社交平台挂人，把平台拖进二次纠纷（研究档 P4 §3 的主要判断）。
 * 因此这里不用「SELECT * 再在出口剔除」的写法：一旦哪天加列或漏一个出口就会泄露；
 * SQL 不选这一列，泄露面从根上不存在。管理端读路径（getAdminMessages）另用 m.* 保留 ip。
 */
const SAFE_MESSAGE_COLS = 'id, artist_id, nickname, content, language, status, artist_reply, replied_at, deleted_by_admin, created_at'

/** 留言板消息行（非管理端口径：不含 ip） */
export interface GuestbookMessage {
  id: number
  artist_id: number
  nickname: string
  content: string
  language: string
  status: string
  artist_reply: string | null
  replied_at: string | null
  deleted_by_admin: number
  created_at: string
}

/**
 * 管理端专用消息行（v75）：只有这个类型才带 ip。
 * 消费方限定为 /api/admin/messages*（管理员是权利人指定的执法接口），画师端与公开端一律走
 * GuestbookMessage + SAFE_MESSAGE_COLS，从构造上取不到该列。
 */
export interface GuestbookMessageWithIp extends GuestbookMessage {
  ip: string | null
}

export function getMessageById(id: number): GuestbookMessage | undefined {
  return db.prepare(`SELECT ${SAFE_MESSAGE_COLS} FROM guestbook_messages WHERE id = ?`).get(id) as GuestbookMessage | undefined
}

/**
 * 客户提交留言（默认 pending，v0.31: 后端写入 language）
 * @param ip v75 取证 IP：路由层 request.ip（限流同一个值，直接复用）；取不到存 NULL，不写占位串
 */
export function createMessage(
  artistId: number,
  nickname: string,
  content: string,
  language: string = 'zh-CN',
  ip?: string | null
): GuestbookMessage | undefined {
  // F-5（P3-18）: 留言内容入库前最小清洗（纵深防御，前端 DOMPurify 仍是渲染层主力）
  const safeContent = sanitizeStoredText(content)
  // d2 P2: nickname 与 content 同口径清洗（公开留言列表原样出站，消毒不对称会留下存储型 XSS 升级面）
  const safeNickname = sanitizeStoredText(nickname)
  const result = db.prepare(
    'INSERT INTO guestbook_messages (artist_id, nickname, content, language, ip) VALUES (?, ?, ?, ?, ?)'
  ).run(
    artistId,
    safeNickname,
    safeContent,
    language,
    // 长度钳制只为防超长请求头灌库（IPv6 最长 45 字符）
    ip ? String(ip).slice(0, 45) : null
  )
  return getMessageById(result.lastInsertRowid as number)
}

/** 公开查询：仅 approved 且未被管理员删除，按 created_at DESC 分页；v0.31: 可选 language 过滤 */
export function getPublicMessages(artistId: number, page: number = 1, pageSize: number = 20, language?: string): { messages: GuestbookMessage[]; total: number; page: number; pageSize: number } {
  const offset = (page - 1) * pageSize
  let where = "WHERE artist_id = ? AND status = 'approved' AND deleted_by_admin = 0"
  const params: Array<string | number> = [artistId]
  if (language) {
    where += ' AND language = ?'
    params.push(language)
  }
  const messages = db.prepare(
    `SELECT ${SAFE_MESSAGE_COLS} FROM guestbook_messages ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`
  ).all(...params, pageSize, offset) as GuestbookMessage[]
  const total = (db.prepare(
    `SELECT COUNT(*) as c FROM guestbook_messages ${where}`
  ).get(...params) as { c: number }).c
  return { messages, total, page, pageSize }
}

/**
 * 画师查询：自己所有留言（含 pending/rejected），按 created_at DESC 分页
 * F-2（P3-21）: 由全量数组改为分页结构 { items, total, page, pageSize }（对齐公开端分页风格）
 * 0817 报障修复：管理员强制删除（deleted_by_admin=1）的留言同步从画师列表消失——
 * 「强制删」语义 = 两端都不可见；物理行保留作审计留痕，COUNT 与列表同口径过滤防分页错位
 * v75：画师端同样走 SAFE_MESSAGE_COLS —— 画师看得到自己主页上的留言与回复，但看不到来源 IP
 * 尾巴批 pr-review-upstream-20261123（F0182/F0205 根治）：可选 status 过滤——前端角标
 * 单请求取 total 替代全量翻页计数；COUNT 与列表同口径拼接。
 * RV-TAIL-01（复核 low 建议）：status 在 service 入口独立做枚举校验（非法按不过滤处理）——
 * WHERE 拼接虽走参数绑定本无注入面，但此前安全性完全依赖路由层白名单单层；此处补防御纵深，
 * 未来新调用方绕过路由直调本函数也不会把任意字符串带进查询口径。
 */
/** RV-TAIL-01：画师端 status 过滤合法枚举（与 guestbook.routes.ts 路由白名单逐字同值） */
const ARTIST_MESSAGE_STATUS_VALUES: readonly string[] = ['pending', 'approved', 'rejected']

export function getArtistMessages(artistId: number, page: number = 1, pageSize: number = 20, status?: string): { items: GuestbookMessage[]; total: number; page: number; pageSize: number } {
  const offset = (page - 1) * pageSize
  // RV-TAIL-01：入口枚举校验——非法值按 undefined 处理（与路由「非法值忽略回全量」语义一致）
  const statusFilter = status && ARTIST_MESSAGE_STATUS_VALUES.includes(status) ? status : undefined
  const where = 'WHERE artist_id = ? AND deleted_by_admin = 0' + (statusFilter ? ' AND status = ?' : '')
  const filterParams: Array<string | number> = statusFilter ? [artistId, statusFilter] : [artistId]
  const total = (db.prepare(
    `SELECT COUNT(*) AS c FROM guestbook_messages ${where}`
  ).get(...filterParams) as { c: number }).c
  const items = db.prepare(
    `SELECT ${SAFE_MESSAGE_COLS} FROM guestbook_messages ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`
  ).all(...filterParams, pageSize, offset) as GuestbookMessage[]
  return { items, total, page, pageSize }
}

/** 通过留言（归属校验：不匹配返回 null） */
export function approveMessage(artistId: number, messageId: number): GuestbookMessage | null | undefined {
  const result = db.prepare(
    "UPDATE guestbook_messages SET status = 'approved' WHERE id = ? AND artist_id = ? AND deleted_by_admin = 0"
  ).run(messageId, artistId)
  return result.changes ? getMessageById(messageId) : null
}

/**
 * v130: 批量审核（批准/婉拒）——归属条件下单条 UPDATE 原子执行，
 * 跨画师的 id 自然不命中；返回实际影响行数（前端按实报数提示）
 */
export function bulkUpdateMessages(artistId: number, action: 'approve' | 'reject', ids: number[]): number {
  if (!ids.length) return 0
  const status = action === 'approve' ? 'approved' : 'rejected'
  const placeholders = ids.map(() => '?').join(',')
  const res = db.prepare(
    `UPDATE guestbook_messages SET status = ? WHERE artist_id = ? AND deleted_by_admin = 0 AND id IN (${placeholders})`
  ).run(status, artistId, ...ids)
  return res.changes
}

/** 拒绝留言（静默，归属校验） */
export function rejectMessage(artistId: number, messageId: number): GuestbookMessage | null | undefined {
  const result = db.prepare(
    "UPDATE guestbook_messages SET status = 'rejected' WHERE id = ? AND artist_id = ? AND deleted_by_admin = 0"
  ).run(messageId, artistId)
  return result.changes ? getMessageById(messageId) : null
}

/** 画师回复（归属校验） */
export function replyMessage(artistId: number, messageId: number, reply: string): GuestbookMessage | null | undefined {
  // F-5（P3-18）: 回复入库前最小清洗（与留言内容同口径）
  const safeReply = sanitizeStoredText(reply)
  const result = db.prepare(
    'UPDATE guestbook_messages SET artist_reply = ?, replied_at = CURRENT_TIMESTAMP WHERE id = ? AND artist_id = ? AND deleted_by_admin = 0'
  ).run(safeReply, messageId, artistId)
  return result.changes ? getMessageById(messageId) : null
}

/** 管理员强制删除（软删除，不物理删） */
export function adminDeleteMessage(messageId: number): GuestbookMessage | null | undefined {
  const msg = getMessageById(messageId)
  if (!msg) return null
  db.prepare('UPDATE guestbook_messages SET deleted_by_admin = 1 WHERE id = ?').run(messageId)
  return getMessageById(messageId)
}

/** 管理员筛选参数（REQ-022 F5：按画师/审核状态/是否已回复筛选） */
export interface AdminMessageFilters {
  artistId?: number
  status?: string
  replied?: number
  /** B7-F0283：可选行数上限（管理端仪表盘只看最近一屏，此前全量拉回客户端分页） */
  limit?: number
}

/** 管理员查询：跨画师全部留言（含 artist_name），按 created_at DESC；可选 artistId/status/replied 筛选 */
export function getAdminMessages(filters: AdminMessageFilters = {}): Array<GuestbookMessageWithIp & { artist_name: string | null }> {
  // 0817 报障修复：已强制删除（deleted_by_admin=1）的留言不再回显——
  // 此前漏过滤导致管理员删完刷新又出现，「强制删」形同失效
  const clauses: string[] = ['m.deleted_by_admin = 0']
  const params: Array<string | number> = []
  if (filters.artistId !== undefined) {
    clauses.push('m.artist_id = ?')
    params.push(filters.artistId)
  }
  if (filters.status) {
    clauses.push('m.status = ?')
    params.push(filters.status)
  }
  if (filters.replied === 1) {
    clauses.push('m.artist_reply IS NOT NULL')
  } else if (filters.replied === 0) {
    clauses.push('m.artist_reply IS NULL')
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
  // B7-F0283：可选 LIMIT（正整数，路由层已钳制）——无 limit 时保持全量语义（既有调用方不受影响）
  const limit = filters.limit != null && filters.limit > 0 ? filters.limit : null
  const limitSql = limit != null ? 'LIMIT ?' : ''
  if (limit != null) params.push(limit)
  // 管理端刻意保持 m.*（要看到 v75 的 ip 才能做纠纷取证）；返回类型收窄到 GuestbookMessageWithIp
  // R3-③: LIMIT 需确定性排序——created_at 秒精度，同秒并列时补 id DESC 作 tiebreaker，
  // 与画师端 getArtistMessages / 邀请码列表同口径，刷新不会在并列行中换条目。
  return db.prepare(`
    SELECT m.*, a.name AS artist_name
    FROM guestbook_messages m
    LEFT JOIN artists a ON m.artist_id = a.id
    ${where}
    ORDER BY m.created_at DESC, m.id DESC
    ${limitSql}
  `).all(...params) as Array<GuestbookMessageWithIp & { artist_name: string | null }>
}
