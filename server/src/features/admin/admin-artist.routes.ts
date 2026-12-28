import { requireAdmin, isAdminQq } from '../../shared/middleware/auth.js'
import {
  deleteAdminRoleRow,
  isProtectedAdminTarget,
  resolveAdminRolesBatch,
  summarizeAdminRoleRow
} from './admin-rbac.js'
import { maskIp, redactArtistContacts, redactOrderForAdmin } from './admin-redaction.js'
import * as artistService from '../artist/artist.service.js'
import * as orderService from '../order/order.service.js'
import * as complianceService from '../compliance/compliance.service.js'
import db from '../../db/connection.js'
import { publicArtistDTO } from '../../shared/dto.js'
import { clamp, clampInt, RESERVED_SUBDOMAINS } from '../../shared/validate.js'
import { AppError } from '../../shared/errors.js'
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import type { ArtistOrderRow } from '../../types/entities.js'
import { intId, rejectProtectedAdminTarget } from './admin-route-utils.js'

// ============================================
// 管理员路由 - 画师管理（在册清单 / 建号 / 移除与恢复 / 订单 / 主页状态）
// （从 admin.routes.ts 拆出，F-09 巨型文件清偿；纯搬移，端点与行为零变更）
// P4-2 §8.5（v75 同批）：本文件的「移除画师」「改主页状态」原本是零留痕管理动作，
//   现统一补写 admin_actions（含 v75 取证 admin_ip）——管理员对画师账号的处置必须查得到账
// ============================================

export async function adminArtistRoutes(fastify: FastifyInstance) {

  /**
   * GET /api/admin/artists
   * 获取所有画师（含 isAdmin 与 adminRole 标记；按调用方隐私边界脱敏联系方式与登录 IP）
   */
  fastify.get('/api/admin/artists', { preHandler: requireAdmin }, async (request: FastifyRequest) => {
    const access = request.adminAccess
    const showContacts = Boolean(access?.privacy.contacts)
    const artists = artistService.getAllArtists()
    const roleMap = resolveAdminRolesBatch(artists)
    return artists.map(a => {
      const role = roleMap.get(a.id) ?? null
      return redactArtistContacts({
        ...publicArtistDTO(a),
        isAdmin: role !== null,
        adminRole: role,
        last_login_at: a.last_login_at,
        last_login_ip: showContacts ? a.last_login_ip : maskIp(a.last_login_ip),
        home_takedown_at: a.home_takedown_at,
        home_takedown_reason: a.home_takedown_reason
      }, access)
    })
  })

  /**
   * POST /api/admin/artists
   * 添加新画师（可指定身份码）
   */
  fastify.post('/api/admin/artists', {
    preHandler: requireAdmin,
    schema: {
      body: {
        type: 'object',
        required: ['qqNumber', 'name', 'subdomain'],
        properties: {
          qqNumber: { type: 'string', minLength: 5, maxLength: 15, pattern: '^[0-9]+$' },
          name: { type: 'string', minLength: 1, maxLength: 50 },
          subdomain: { type: 'string', minLength: 2, maxLength: 20, pattern: '^[a-z0-9]+$' },
          bio: { type: ['string', 'null'], maxLength: 500 },
          // 823 规则对齐批：上限 10→20（与主页标识同长，身份码由标识大写派生）
          artistCode: { type: ['string', 'null'], maxLength: 20 }
        },
        additionalProperties: false
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { qqNumber, name, subdomain, bio, artistCode } = (request.body as { qqNumber: string; name: string; subdomain: string; bio?: string | null; artistCode?: string | null }) || {}

    // 子域名保留词黑名单（防止与系统路径冲突；与 setup/invite 共用 validate.ts 常量）
    if (RESERVED_SUBDOMAINS.includes(subdomain)) {
      return reply.code(400).send({ error: `主页标识「${subdomain}」为系统保留词，请换一个` })
    }

    try {
      const artist = await artistService.createArtist({
        qqNumber,
        name: clamp(name, 'name')!,
        subdomain,
        bio: clamp(bio, 'bio'),
        artistCode
      })
      // F1 补全：createArtist 内部同样返回完整行（SELECT *）——响应壳走 DTO（前端零消费响应体）
      return publicArtistDTO(artist)
    } catch (err) {
      if (err instanceof AppError) return reply.code(err.statusCode).send({ code: err.code, error: err.message })
      throw err
    }
  })

  /**
   * DELETE /api/admin/artists/:id
   * 移除画师（不能删除管理员账号；站长移除子管理员时同事务撤销其管理角色并留痕，防恢复后幽灵提权）
   */
  fastify.delete('/api/admin/artists/:id', { preHandler: requireAdmin, schema: intId }, async (request: FastifyRequest, reply: FastifyReply) => {
    const artist = artistService.getArtistById(Number((request.params as { id: string }).id))
    if (!artist) return reply.code(404).send({ error: '画师不存在' })

    if (isAdminQq(artist.qq_number) || (!request.adminAccess?.isSiteOwner && isProtectedAdminTarget(artist))) {
      return reply.code(403).send({ error: '不能删除管理员账号。如需更换管理员，请使用「更换管理员」功能。' })
    }

    db.transaction(() => {
      const revokedRole = deleteAdminRoleRow(artist.id)
      if (revokedRole) {
        complianceService.writeAdminAction(
          request.artist.id,
          'admin_role_revoke',
          'artist',
          artist.id,
          `${summarizeAdminRoleRow(revokedRole)} -> none（账号移除自动撤销）`,
          request.ip
        )
      }
      artistService.deleteArtist(artist.id)
      // P4-2 §8.5 留痕补全：软删是可逆动作，但「谁在什么时候移除了谁」必须查得到
      complianceService.writeAdminAction(request.artist.id, 'artist_remove', 'artist', artist.id, `移除画师 ${artist.name}`, request.ip)
    })()
    return { success: true, message: `已移除画师 ${artist.name}` }
  })

  /**
   * GET /api/admin/artists/deleted
   * 0817 用户拍板：已移除画师清单（软删兜底，可恢复）——仅回管理所需字段，DTO 口径同列表
   */
  fastify.get('/api/admin/artists/deleted', { preHandler: requireAdmin }, async (request: FastifyRequest) => {
    const access = request.adminAccess
    return artistService.getDeletedArtists().map(a => {
      const safe = redactArtistContacts({ qq_number: a.qq_number }, access)
      return {
        id: a.id,
        name: a.name,
        subdomain: a.subdomain,
        qqNumber: safe.qq_number ?? '',
        isBanned: !!a.is_banned,
        deletedAt: a.deleted_at
      }
    })
  })

  /**
   * POST /api/admin/artists/:id/restore
   * 恢复已移除画师（子域名/QQ 被占用时 400 拒绝；恢复后需重新登录；非站长禁止恢复持有管理员身份的账号）
   */
  fastify.post('/api/admin/artists/:id/restore', { preHandler: requireAdmin, schema: intId }, async (request: FastifyRequest, reply: FastifyReply) => {
    const targetId = Number((request.params as { id: string }).id)
    const target = artistService.getArtistById(targetId)
    if (!target || !target.deleted_at) return reply.code(404).send({ error: '画师不存在或未被移除' })
    if (rejectProtectedAdminTarget(request, reply, target, '不能恢复管理员账号，请联系站点所有者处理')) return
    try {
      const artist = artistService.restoreArtist(targetId)
      if (!artist) return reply.code(404).send({ error: '画师不存在或未被移除' })
      return { success: true, message: `已恢复画师 ${artist.name}` }
    } catch (err) {
      if (err instanceof AppError) return reply.code(err.statusCode).send({ code: err.code, error: err.message })
      throw err
    }
  })

  /**
   * GET /api/admin/artists/:id/orders
   * 查看指定画师的订单列表（支持分页；无私稿/联系隐私边界时自动脱敏）
   */
  fastify.get('/api/admin/artists/:id/orders', {
    preHandler: requireAdmin,
    schema: {
      ...intId,
      querystring: {
        type: 'object',
        properties: {
          page: { type: 'integer', minimum: 1 },
          pageSize: { type: 'integer', minimum: 1, maximum: 200 }
        }
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    const artist = artistService.getArtistById(Number((request.params as { id: string }).id))
    if (!artist) return reply.code(404).send({ error: '画师不存在' })
    const { page, pageSize } = (request.query as { page?: number; pageSize?: number }) || {}
    const result = orderService.getArtistOrders(artist.id, undefined, {
      page: clampInt(page, 1, 1, 100000),
      pageSize: clampInt(pageSize, 50, 1, 200)
    })
    // B7: 补充 camelCase 付款字段 + 分期三态（管理端行展开用）
    // 815 P-2: 批量预取分期——一次 IN 取全部分期/已付额度，内存按 order_id 分组，替代逐单 N+1
    const installmentsByOrder = orderService.getOrdersInstallments(result.items.map((o: ArtistOrderRow) => o.id))
    result.items = result.items.map((o: ArtistOrderRow) => redactOrderForAdmin({
      ...o,
      paidTotalCents: o.paid_total_cents ?? 0,
      finalPriceCents: o.final_price_cents ?? 0,
      installments: installmentsByOrder.get(o.id) ?? []
    }, request.adminAccess))
    return result
  })

  /**
   * PUT /api/admin/artists/:id/status
   * 修改画师主页状态
   */
  fastify.put('/api/admin/artists/:id/status', {
    preHandler: requireAdmin,
    schema: {
      ...intId,
      body: {
        type: 'object',
        required: ['status'],
        additionalProperties: false,
        properties: {
          status: { type: 'string', enum: ['open', 'full', 'break', 'hidden'] }
        }
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    const artist = artistService.getArtistById(Number((request.params as { id: string }).id))
    if (!artist) return reply.code(404).send({ error: '画师不存在' })

    const { status } = (request.body as { status?: string }) || {}

    if (rejectProtectedAdminTarget(request, reply, artist, '不能修改管理员账号的主页状态')) return
    if (isAdminQq(artist.qq_number) && status === 'hidden') {
      return reply.code(403).send({ error: '不能从管理端隐藏管理员账号的主页，如需隐藏请使用画师端自助状态切换' })
    }

    const updated = artistService.updateArtist(artist.id, { status: status! })
    // P4-2 §8.5 留痕补全：管理员代改画师主页状态（含设 hidden）原本是零留痕动作。
    // reason 记新状态（不是原因文本）——这条账要回答的是「把它改成了什么」；
    // 与 v76 的主页下架区分记录：home_takedown 是平台强制，artist_status_set 是代客改自助态
    complianceService.writeAdminAction(request.artist.id, 'artist_status_set', 'artist', artist.id, status ?? null, request.ip)
    // F1 + Wave 8 补全：写路径回显走 DTO + contacts 隐私脱敏（防止无 contacts 管理员通过 status 回显读取明文 QQ）
    const safe = publicArtistDTO(updated)
    return safe ? redactArtistContacts(safe, request.adminAccess) : safe
  })
}
