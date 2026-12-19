import * as styleService from './style.service.js'
import * as discountService from './discount.service.js'
import * as workflowService from '../artist/workflow.service.js'
import { requireAuth } from '../../shared/middleware/auth.js'
import { getArtistBySubdomain, requireVisibleArtist } from '../artist/artist.service.js'
import { isArtistHomeInvisible } from '../artist/artist-visibility.service.js'
import { guardRateLimit } from '../../shared/middleware/rate-limit.js'
import { AppError, E } from '../../shared/errors.js'
import type { FastifyInstance, FastifyRequest } from 'fastify'

// ============================================
// 价格公开路由（SPEC-PRICE-2 后：公开报价 + 折扣码）
// 旧倍率 CRUD / 旧档位算价已随 v50 迁移清退；公开试算和本人录单共用 style.routes 的计价引擎。
// ============================================

/** audit-a P2-4: 折扣码过期时间——仅接受 YYYY-MM-DD 或 ISO 8601 日期时间 */
const EXPIRES_AT_PATTERN = '^(?:\\d{4}-\\d{2}-\\d{2}|\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{3})?Z?)$'

function getPricing(artistId: number) {
  return {
    styles: styleService.getPublicStyles(artistId),
    installments: workflowService.getPaymentPlan(artistId),
    discountEnabled: discountService.getDiscountEnabled(artistId)
  }
}

export default async function pricingRoutes(fastify: FastifyInstance) {

  // 手动录单只读本人配置。主页隐藏时依然可以管理自己的订单。
  fastify.get('/api/artist/manual-pricing', { preHandler: requireAuth }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    return getPricing(request.artist.id)
  })

  // ─── 客户端：公开报价（新模型：画风/尺寸/增项 + 分期比例 + 折扣开关） ───

  /**
   * GET /api/public/pricing/:subdomain
   * 获取画师完整报价（SPEC-PRICE-2：styles 含尺寸三态与增项 category，installments 为收款节点比例）
   */
  fastify.get('/api/public/pricing/:subdomain', async (request: FastifyRequest) => {
    guardRateLimit(`pricing:${request.ip}`, 30, 5 * 60_000)

    const artist = getArtistBySubdomain((request.params as { subdomain: string }).subdomain)
    // v76：改用统一可见性判定（隐身 ∪ 平台下架 ∪ 封禁 ∪ 软删）→ 一律 404
    // `!artist ||` 只为 TS 窄化（isArtistHomeInvisible(undefined) 已返回 true），运行时等价
    if (!artist || isArtistHomeInvisible(artist)) throw new AppError(E.ARTIST_NOT_FOUND, 404)

    return getPricing(artist.id)
  })

  // ─── v0.31 F3: 折扣码管理（画师端） ───

  /** GET /api/artist/discount-codes — 折扣码列表 */
  fastify.get('/api/artist/discount-codes', { preHandler: requireAuth }, async (request: FastifyRequest) => {
    return {
      enabled: discountService.getDiscountEnabled(request.artist.id),
      codes: discountService.getDiscountCodes(request.artist.id)
    }
  })

  /** PUT /api/artist/discount-codes/toggle — 开关折扣码功能 */
  fastify.put('/api/artist/discount-codes/toggle', {
    preHandler: requireAuth,
    schema: {
      body: {
        type: 'object',
        required: ['enabled'],
        properties: {
          enabled: { type: 'boolean' }
        },
        additionalProperties: false
      }
    }
  }, async (request: FastifyRequest) => {
    discountService.setDiscountEnabled(request.artist.id, (request.body as { enabled: boolean }).enabled)
    return { enabled: (request.body as { enabled: boolean }).enabled }
  })

  /** POST /api/artist/discount-codes — 创建折扣码 */
  fastify.post('/api/artist/discount-codes', {
    preHandler: requireAuth,
    schema: {
      body: {
        type: 'object',
        required: ['code', 'discountValue'],
        properties: {
          code: { type: 'string', minLength: 2, maxLength: 20 },
          discountType: { type: 'string', enum: ['percent', 'fixed'], default: 'percent' },
          // moneyPrecision 与 style.routes.ts 各金额字段同口径（XEND-12）：拒 fixed=1.005 之类超分精度值。
          // 上限不写死在此处——fixed 档上限 99999 由下方 allOf 按 discountType 分档（MN-1）
          discountValue: { type: 'number', minimum: 0.01, moneyPrecision: true },
          maxUses: { type: ['integer', 'null'], minimum: 1, maximum: 99999 },
          expiresAt: { type: ['string', 'null'], maxLength: 50, pattern: EXPIRES_AT_PATTERN }
        },
        additionalProperties: false,
        // MN-1: 上限随折扣类型分档（percent ≤100、fixed ≤99999 元），if/then 只补 maximum，不复制整段 properties
        allOf: [{
          if: { properties: { discountType: { const: 'fixed' } }, required: ['discountType'] },
          // oxlint-disable-next-line unicorn/no-thenable -- JSON Schema 的 then 是条件子模式，值为对象，不能调用。
          then: { properties: { discountValue: { type: 'number', maximum: 99999 } } },
          else: { properties: { discountValue: { type: 'number', maximum: 100 } } }
        }]
      }
    }
  }, async (request: FastifyRequest) => {
    return discountService.createDiscountCode(request.artist.id, request.body as Parameters<typeof discountService.createDiscountCode>[1])
  })

  /** PUT /api/artist/discount-codes/:id — 更新折扣码 */
  fastify.put('/api/artist/discount-codes/:id', {
    preHandler: requireAuth,
    schema: {
      body: {
        type: 'object',
        properties: {
          // MN-1: PUT 体不含 discountType（类型创建后不可改），上限统一取 fixed 档 99999；
          // percent >100 仍由 discount.service.updateDiscountCode 按行内类型拒绝
          // XEND-12: moneyPrecision 与创建口同口径，避免 PUT 写入超分精度值
          discountValue: { type: 'number', minimum: 0.01, maximum: 99999, moneyPrecision: true },
          maxUses: { type: ['integer', 'null'], minimum: 1, maximum: 99999 },
          expiresAt: { type: ['string', 'null'], maxLength: 50, pattern: EXPIRES_AT_PATTERN },
          enabled: { type: 'boolean' }
        },
        additionalProperties: false
      }
    }
  }, async (request: FastifyRequest) => {
    return discountService.updateDiscountCode(request.artist.id, parseInt((request.params as { id: string }).id, 10), request.body as Parameters<typeof discountService.updateDiscountCode>[2])
  })

  /** DELETE /api/artist/discount-codes/:id — 删除折扣码 */
  fastify.delete('/api/artist/discount-codes/:id', {
    preHandler: requireAuth
  }, async (request: FastifyRequest) => {
    return discountService.deleteDiscountCode(request.artist.id, parseInt((request.params as { id: string }).id, 10))
  })

  // ─── 客户端：折扣码验证 ───

  /**
   * POST /api/public/validate-discount
   * 客户输入折扣码后实时验证（限流：同IP 20次/5分钟）
   */
  fastify.post('/api/public/validate-discount', {
    schema: {
      body: {
        type: 'object',
        required: ['subdomain', 'code'],
        properties: {
          subdomain: { type: 'string', minLength: 1, maxLength: 50 },
          code: { type: 'string', minLength: 1, maxLength: 20 }
        },
        additionalProperties: false
      }
    }
  }, async (request: FastifyRequest) => {
    guardRateLimit(`discount:${request.ip}`, 20, 5 * 60_000)

    const { subdomain, code } = request.body as { subdomain: string; code: string }
    // BUG-3 修复：hidden/封禁画师不允许验证折扣码（对照 GET pricing 范式）
    const artist = requireVisibleArtist(subdomain)

    const dc = discountService.validateDiscountCode(artist.id, code)
    return {
      valid: true,
      discountType: dc.discount_type,
      discountValue: dc.discount_value
    }
  })
}
