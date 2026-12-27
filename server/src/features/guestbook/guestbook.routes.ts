import { requireAuth, requireAdmin } from '../../shared/middleware/auth.js'
import { redactGuestbookMessageForAdmin } from '../admin/admin-redaction.js'
import { registerAdminStepUpHooks } from '../../shared/middleware/step-up.js'
import { clampInt } from '../../shared/validate.js'
import { rateLimit } from '../../shared/middleware/rate-limit.js'
import { findSensitiveWords } from '../../shared/sensitive-words.js'
import * as guestbookService from './guestbook.service.js'
import * as complianceService from '../compliance/compliance.service.js'
import * as artistService from '../artist/artist.service.js'
import { isArtistHomeInvisible } from '../artist/artist-visibility.service.js'
// v86（事件流水幕布步 1）：留言提交落流水（匿名但有后果的动作）
import { recordEvent, ACTIONS } from '../activity/activity.service.js'
import type { FastifyInstance } from 'fastify'
import type { Artist } from '../../types/entities.js'

// ============================================
// 留言板路由（F4）
// v75（P4 后端批）：提交留言时把 request.ip 透传进 service 落 guestbook_messages.ip
//                  （仅管理端可读；画师端与公开端按构造取不到该列，见 guestbook.service 列清单）
// v76（P4 后端批）：主页可见性判定不再内联，改接 artist-visibility.service 唯一事实源
// ============================================

// 非法路径 ID 沿用查无此留言的 404 语义。
function strictId(raw: string): number {
  if (!/^\d+$/.test(raw)) return -1
  const n = Number(raw)
  return Number.isSafeInteger(n) && n >= 1 ? n : -1
}

function pagination(query: { page?: string; pageSize?: string }, maxSize: number) {
  const pageSize = clampInt(Number(query.pageSize) || 20, 20, 1, maxSize)
  const page = clampInt(query.page, 1, 1, Math.floor(Number.MAX_SAFE_INTEGER / pageSize))
  return { page, pageSize }
}

export default async function guestbookRoutes(fastify: FastifyInstance) {

  // REQ-041：/api/admin/messages* 同为管理后台路由，受 step-up 入口级守卫保护
  // （onRoute 按 url 前缀过滤，/api/public/* 与画师接口不受影响）
  registerAdminStepUpHooks(fastify)

  // ─── 公开接口 ───

  /** POST /api/public/artist/:subdomain/messages — 客户提交留言（限流：同 IP 每分钟 2 条） */
  fastify.post('/api/public/artist/:subdomain/messages', {
    schema: {
      body: {
        type: 'object',
        required: ['nickname', 'content'],
        properties: {
          nickname: { type: 'string', minLength: 1, maxLength: 20 },
          content: { type: 'string', minLength: 1, maxLength: 200 },
          language: { type: 'string', pattern: '^[a-zA-Z-]{2,10}$', default: 'zh-CN' }
        },
        additionalProperties: false
      }
    }
  }, async (request, reply) => {
    // T2: 同 IP 每分钟 2 条
    if (!rateLimit(`guestbook:${request.ip}`, 2, 60_000)) {
      return reply.code(429).send({ code: 'RATE_LIMITED', error: '操作过于频繁，请稍后再试' })
    }
    const artist = artistService.getArtistBySubdomain((request.params as { subdomain: string }).subdomain) as Artist | undefined
    // v76：判定收口到唯一事实源（原内联 status==='hidden' || is_banned 会漏掉平台下架态）；
    // 保留 !artist 短路只为类型收窄，语义与 isArtistHomeInvisible(undefined)===true 一致
    if (!artist || isArtistHomeInvisible(artist)) {
      return reply.code(404).send({ error: '画师不存在' })
    }
    // 820-L（v68）: 留言功能关闭 = 暂停接收，客户提交一律拒绝（历史留言不删）
    if (!artist.guestbook_enabled) {
      return reply.code(403).send({ code: 'GUESTBOOK_DISABLED', error: '留言功能已关闭' })
    }
    const body = request.body as { nickname: string; content: string; language?: string }
    const msg = guestbookService.createMessage(
      artist.id,
      body.nickname,
      body.content,
      body.language || 'zh-CN',
      // v75 取证 IP：同一个值刚用于限流，直接复用（辱骂/侵权/威胁留言要能查到来源）
      request.ip
    )
    // v86（事件流水幕布步 1）：留言提交进流水。actor_kind='anon'（留言无需登录，
    // 属「匿名但有后果」的动作，不在 D3=B 排除的访客浏览范围）；IP 原值同 v75 正文列口径。
    recordEvent({
      actorKind: 'anon',
      actorId: null,
      ip: request.ip,
      action: ACTIONS.guestbookPost,
      targetType: 'artist',
      targetId: artist.id,
      meta: { messageId: msg?.id ?? null, language: body.language || 'zh-CN' },
      outcome: 'ok'
    })
    // REQ-042: 留言命中敏感词 → warning 提示（不硬拦，先发后审）
    const sensitiveWords = findSensitiveWords(body.content)
    return reply.code(201).send(
      sensitiveWords.length ? { id: msg?.id, warning: { sensitiveWords } } : { id: msg?.id }
    )
  })

  /** GET /api/public/artist/:subdomain/messages — 已审核留言（分页，v0.31: 可选 ?language= 过滤） */
  fastify.get('/api/public/artist/:subdomain/messages', async (request, reply) => {
    // audit-a P3-16: 公开读接口补限流（对齐 artworks：30次/分钟/IP，429 错误码对齐）
    if (!rateLimit(`guestbook-read:${request.ip}`, 30, 60_000)) {
      return reply.code(429).send({ code: 'RATE_LIMITED', error: '操作过于频繁，请稍后再试' })
    }
    const artist = artistService.getArtistBySubdomain((request.params as { subdomain: string }).subdomain) as Artist | undefined
    // v76：判定收口到唯一事实源——被平台下架的主页公开端读不到留言（与「不存在」同响应）
    if (!artist || isArtistHomeInvisible(artist)) {
      return reply.code(404).send({ error: '画师不存在' })
    }
    const query = request.query as { page?: string; pageSize?: string; language?: string }
    const { page, pageSize } = pagination(query, 50)
    if (!artist.guestbook_enabled) return { messages: [], total: 0, page, pageSize }
    const language = query.language && /^[a-zA-Z-]{2,10}$/.test(query.language) ? query.language : undefined
    const result = guestbookService.getPublicMessages(artist.id, page, pageSize, language)
    // 出站字段逐个列举（不含 ip）：service 层 SQL 已按构造不选该列，这里是第二道口径护栏
    return {
      messages: result.messages.map(m => ({
        id: m.id,
        nickname: m.nickname,
        content: m.content,
        language: m.language,
        artistReply: m.artist_reply,
        repliedAt: m.replied_at,
        createdAt: m.created_at
      })),
      total: result.total,
      page: result.page,
      pageSize: result.pageSize
    }
  })

  // ─── 画师后台接口（需登录） ───

  /** GET /api/artist/messages — 画师获取自己所有留言（含 pending），分页（默认 20，pageSize clamp 1-100）；尾巴批 pr-review-20261123：可选 ?status= 枚举过滤（角标单请求取 total） */
  fastify.get('/api/artist/messages', { preHandler: requireAuth }, async (request) => {
    const query = request.query as { page?: string; pageSize?: string; status?: string }
    const { page, pageSize } = pagination(query, 100)
    // 尾巴批 pr-review-20261123（F0182/F0205）：status 枚举白名单，非法值忽略（与 /api/admin/messages 同款惯例）
    const status = query.status && ['pending', 'approved', 'rejected'].includes(query.status) ? query.status : undefined
    return guestbookService.getArtistMessages(request.artist.id, page, pageSize, status)
  })

  /** PUT /api/artist/messages/:id/approve — 通过 */
  fastify.put('/api/artist/messages/:id/approve', { preHandler: requireAuth }, async (request, reply) => {
    const msg = guestbookService.approveMessage(request.artist.id, strictId((request.params as { id: string }).id))
    if (!msg) return reply.code(404).send({ error: '留言不存在' })
    return msg
  })

  /** POST /api/artist/messages/bulk — v130 批量审核（批准/婉拒，归属条件内置，跨画师 id 不命中） */
  fastify.post('/api/artist/messages/bulk', {
    preHandler: requireAuth,
    schema: {
      body: {
        type: 'object',
        required: ['action', 'ids'],
        properties: {
          action: { type: 'string', enum: ['approve', 'reject'] },
          ids: { type: 'array', items: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER }, minItems: 1, maxItems: 500 }
        },
        additionalProperties: false
      }
    }
  }, async (request, reply) => {
    const { action, ids } = request.body as { action: 'approve' | 'reject'; ids: number[] }
    // AJV coerceTypes 可把 "1e309"/"Infinity" 强转为 Infinity 绕过 schema integer 校验，入口二次守卫
    if (ids.some(id => !Number.isSafeInteger(id) || id < 1)) {
      return reply.code(400).send({ code: 'VALIDATION', error: '留言 ID 须为安全正整数' })
    }
    const updated = guestbookService.bulkUpdateMessages(request.artist.id, action, ids)
    return { success: true, updated }
  })

  /** PUT /api/artist/messages/:id/reject — 拒绝（静默） */
  fastify.put('/api/artist/messages/:id/reject', { preHandler: requireAuth }, async (request, reply) => {
    const msg = guestbookService.rejectMessage(request.artist.id, strictId((request.params as { id: string }).id))
    if (!msg) return reply.code(404).send({ error: '留言不存在' })
    return { success: true }
  })

  /** PUT /api/artist/messages/:id/reply — 回复 */
  fastify.put('/api/artist/messages/:id/reply', {
    preHandler: requireAuth,
    schema: {
      body: {
        type: 'object',
        required: ['reply'],
        properties: {
          reply: { type: 'string', minLength: 1, maxLength: 500 }
        },
        additionalProperties: false
      }
    }
  }, async (request, reply) => {
    const body = request.body as { reply: string }
    const msg = guestbookService.replyMessage(request.artist.id, strictId((request.params as { id: string }).id), body.reply)
    if (!msg) return reply.code(404).send({ error: '留言不存在' })
    return msg
  })

  // ─── 管理员接口 ───

  /** GET /api/admin/messages — 管理员查看全部留言（跨画师，含 artist_name 与 v75 取证 ip）；REQ-022 F5：可选 ?artistId=&status=&replied= 筛选 */
  fastify.get('/api/admin/messages', { preHandler: requireAdmin }, async (request) => {
    const query = request.query as { artistId?: string; status?: string; replied?: string; limit?: string }
    const filters: guestbookService.AdminMessageFilters = {}
    // 严格安全整数校验（'12abc' / '1.9' / 超长溢出 Infinity / 超 MAX_SAFE_INTEGER 一律忽略不入 SQLite）
    const artistId = /^\d+$/.test(query.artistId ?? '') ? Number(query.artistId) : NaN
    if (Number.isSafeInteger(artistId)) filters.artistId = artistId
    // 枚举白名单：非法值忽略（与全站列表惯例一致）
    if (query.status && ['pending', 'approved', 'rejected'].includes(query.status)) filters.status = query.status
    if (query.replied === '1') filters.replied = 1
    else if (query.replied === '0') filters.replied = 0
    // 可选服务端行数上限（钳制 1-1000；非有限/非安全整数忽略不入 SQLite）
    const limit = /^\d+$/.test(query.limit ?? '') ? Number(query.limit) : NaN
    if (Number.isSafeInteger(limit) && limit >= 1) filters.limit = Math.min(limit, 1000)
    return guestbookService.getAdminMessages(filters).map(msg => redactGuestbookMessageForAdmin(msg, request.adminAccess))
  })

  /** DELETE /api/admin/messages/:id — 管理员强制删除（软删除）；走 removeContent，删除与 admin_actions 留痕同事务 */
  fastify.delete('/api/admin/messages/:id', { preHandler: requireAdmin }, async (request, reply) => {
    // 本端点无 reason 入参（前端契约不变）：留痕用固定缺省文案，避免特权处置查不到账
    const result = complianceService.removeContent(
      'message', strictId((request.params as { id: string }).id), request.artist.id, '管理员删除留言', request.ip
    )
    if (!result.success) return reply.code(404).send({ error: '留言不存在' })
    return { success: true }
  })
}
