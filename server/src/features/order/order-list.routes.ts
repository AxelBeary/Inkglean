import { ACTIVE_ORDER_SQL } from '../../utils/order-status.js'
import { resolvePriceCents } from '../../utils/price.js'
import { guardRateLimit } from '../../shared/middleware/rate-limit.js'
import * as orderService from './order.service.js'
import * as orderStatsService from './order-stats.service.js'
import * as orderQueueService from './order-queue.service.js'
import { assertReferenceFileExists, enrichOrderForArtist, requireOwnOrder, resolveReferenceUploadOwner } from './order-route-utils.js'
import { requireAuth } from '../../shared/middleware/auth.js'
import { clamp } from '../../shared/validate.js'
import { signedUrl } from '../../shared/file-sign.js'
import { AppError, E } from '../../shared/errors.js'
import db from '../../db/connection.js'
import type { ArtistOrderRow } from '../../types/entities.js'
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { withIdempotency, readIdempotencyKey } from '../../shared/idempotency.js'
import { listOrderDateEvents } from './order-date-events.service.js'
import {
  buildDesensitizedOrderSummary,
  formatDateEventStatement,
  resolveOrderSummaryLocale
} from './order-summary.serializer.js'
import { getSiteInfo } from '../legal/site-info.service.js'

// ============================================
// 订单路由 - 画师端列表/队列/统计子插件（从 order.routes.ts 拆出）
// ============================================

/**
 * #188-9 收尾：手动录单的「价格字段」受理面。
 * 本端点从不接受客户端价格（金额只能由服务端引擎按档位+增项算出）。这里显式声明这几个字段
 * 不是为了受理，而是为了在「无偿 + 价格」这种自相矛盾的载荷上明确 400——
 * schema 的 additionalProperties:false 会把未声明字段静默剥离，矛盾就被无声吞掉了。
 * freeOrder 未开时它们仍按老样子被忽略（结果与过去被剥离一致：本端点从不落客户端价格）。
 */
const CLIENT_PRICE_FIELDS = ['finalPriceCents', 'totalPriceCents', 'quoteSnapshot'] as const

/** 队列行对外形状：snake_case → 前端 camelCase，焦点图换签名 URL（三个 zone 同款） */
function mapQueueRow(order: ArtistOrderRow): ArtistOrderRow {
  const mapped: ArtistOrderRow = {
    ...order,
    currentStageId: order.current_stage_id ?? null,
    currentStageName: order.current_stage_name ?? null,
    startDate: order.start_date ?? null
  }
  if (order.focus_image_path) {
    mapped.focusImageUrl = signedUrl(order.focus_image_path)
  }
  return mapped
}

export async function orderListRoutes(fastify: FastifyInstance) {

  /**
   * GET /api/artist/orders
   */
  fastify.get('/api/artist/orders', { preHandler: requireAuth }, async (request: FastifyRequest) => {
    const { status, page, pageSize, q, sort } = (request.query || {}) as { status?: string; page?: string; pageSize?: string; q?: string; sort?: string }
    const result = orderService.getArtistOrders(request.artist.id, status, {
      page: Math.max(1, parseInt(page ?? '', 10) || 1),
      pageSize: Math.max(1, Math.min(parseInt(pageSize ?? '', 10) || 50, 200)),
      q: typeof q === 'string' ? q.slice(0, 100) : undefined,
      // v130: 排序白名单（非法值回落默认时间倒序）
      sort: sort === 'time_asc' || sort === 'priority' ? sort : undefined
    })
    // Bug fix: 焦点图在 references/ 目录，裸路径 403，需签名 URL
    if (result.items) {
      result.items = result.items.map((order: ArtistOrderRow) => {
        if (order.focus_image_path) {
          return { ...order, focusImageUrl: signedUrl(order.focus_image_path) }
        }
        return order
      })
    }
    return result
  })

  /**
   * GET /api/artist/queue
   * SPEC-004: zone=buffer 返回缓冲区列表
   */
  fastify.get('/api/artist/queue', { preHandler: requireAuth }, async (request: FastifyRequest) => {
      // 815 拍板 #1：懒结算过期撤销窗口（队列重排/递补在窗口过后才发生）
      orderService.settleExpiredUndoWindows(request.artist.id)
      const { zone } = (request.query || {}) as { zone?: string }
      if (zone === 'buffer') {
        // 缓冲区列表
        // F0138: 显式列清单（不再 o.*，去掉队列 UI 不消费的 quote_snapshot 大字段）——
        // 尾巴批 pr-review-upstream-20261123 #101：与 order-queue.service 两处逐字重复，收敛共享 ORDER_QUEUE_COLUMNS
        const bufferOrders = db.prepare(`
          SELECT ${orderQueueService.ORDER_QUEUE_COLUMNS}
          FROM orders o
          LEFT JOIN style_sizes ss ON o.style_size_id = ss.id
          LEFT JOIN art_styles ast ON ss.art_style_id = ast.id
          LEFT JOIN artist_workflow_stages st ON o.current_stage_id = st.id
          WHERE o.artist_id = ? AND o.queue_zone = 'buffer' AND o.${ACTIVE_ORDER_SQL}
          ORDER BY o.queue_position ASC
        `).all(request.artist.id) as ArtistOrderRow[]
        return bufferOrders.map(mapQueueRow)
      }
      // REQ-013 #7: 完成区（最近 7 天已交付订单，沉底灰色展示）
      if (zone === 'completed') {
        const completed = orderQueueService.getCompletedQueue(request.artist.id)
        return completed.map(mapQueueRow)
      }
      // 默认：正式区
      const queue = orderQueueService.getArtistQueue(request.artist.id)
      return queue.map(mapQueueRow)
    })

  /**
   * GET /api/artist/orders/upcoming-deadlines
   * R51: 即将到期订单列表（deadline 在未来 7 天内 + 非终态，按 deadline 升序）
   * 注意：必须在 /api/artist/orders/:id 之前注册，避免被 :id 吞掉
   */
  fastify.get('/api/artist/orders/upcoming-deadlines', { preHandler: requireAuth }, async (request: FastifyRequest) => {
    return orderStatsService.getUpcomingDeadlines(request.artist.id)
  })

  /**
   * GET /api/artist/orders/:id
   */
  fastify.get('/api/artist/orders/:id', { preHandler: [requireAuth, requireOwnOrder] }, async (request: FastifyRequest) => {
    // B1 + REQ-045（v90）：全部单订单增强字段（含 orderTimezone / 三轨日期 / dateHistory）统一收口在 enrichOrderForArtist
    return enrichOrderForArtist(request.order, request.artist.id)
  })

  /**
   * GET /api/artist/orders/:id/summary
   * REQ-045（I23 · T22）：白名单脱敏摘要真路由。
   * 挂 requireAuth + requireOwnOrder（跨画师一律 404 不暴露存在性，现行惯例）。
   * 响应由 buildDesensitizedOrderSummary 白名单构造——trackToken / clientQq /
   * artistNote / 交付直链等敏感键在类型与运行时两侧都无通路，输出 0 出现。
   * statements 由 order_date_events 真实历史映射：只含 actor + 中性变更事实 + recordedAt。
   */
  fastify.get('/api/artist/orders/:id/summary', { preHandler: [requireAuth, requireOwnOrder] }, async (request: FastifyRequest) => {
    const order = request.order
    const { locale: rawLocale } = (request.query || {}) as { locale?: string }
    const locale = resolveOrderSummaryLocale(rawLocale)
    const events = listOrderDateEvents(db, order.id)
    // 当前节点名（只取名字，不取进度/话术；按画师归属限定防跨画师探测节点）
    const stageRow = order.current_stage_id
      ? db.prepare('SELECT name FROM artist_workflow_stages WHERE id = ? AND artist_id = ?')
          .get(order.current_stage_id, request.artist.id) as { name: string } | undefined
      : undefined
    // 日期变更历史 → 单方记录说明（空时间戳保底非空标签，避免被白名单序列化器静默丢弃）
    const statements = events.map(e => formatDateEventStatement(e, locale))
    const siteInfo = getSiteInfo()
    const finalPriceCents = order.final_price_cents ?? order.total_price_cents ?? resolvePriceCents(order)
    const paidTotalCents = finalPriceCents === null && (order.paid_total_cents ?? 0) === 0
      ? null
      : (order.paid_total_cents ?? null)
    return buildDesensitizedOrderSummary({
      siteName: siteInfo.operatorName ?? (locale === 'en' ? 'Inkglean' : '拾绘'),
      orderNo: order.order_no,
      status: order.status,
      tierName: order.tier_name ?? null,
      artistName: order.artist_name ?? request.artist.name,
      createdAt: order.created_at,
      updatedAt: order.updated_at,
      currentStageName: stageRow?.name ?? null,
      // 已记录的分值交给摘要严格校验，只有旧单的元快照需要取整到分。
      finalPriceCents,
      paidTotalCents,
      extraItems: (order.extraItems ?? []).map(item => ({ name: item.name, priceCents: item.price_cents })),
      rawDeadline: order.deadline ?? null,
      rawStartDate: order.start_date ?? null,
      orderTimezone: order.order_timezone ?? null,
      statements
    }, { locale })
  })

  /**
   * POST /api/artist/orders/manual
   * SPEC-PRICE-2：手动录单同走画风尺寸 + 增项唯一计价路径
   */
  fastify.post('/api/artist/orders/manual', {
    preHandler: requireAuth,
    schema: {
      body: {
        type: 'object',
        required: ['clientQq'],
        properties: {
          clientQq: { type: 'string', minLength: 5, maxLength: 15, pattern: '^[0-9]+$' },
          clientName: { type: ['string', 'null'], maxLength: 50 },
          description: { type: ['string', 'null'], maxLength: 2000 },
          priority: { type: 'string', enum: ['high', 'medium', 'low'] },
          clientNotify: { type: 'boolean' },
          // P2-12: 单条参考图路径限长，防超大字符串撑爆后续校验/落库
          references: { type: 'array', items: { type: 'string', maxLength: 2000 }, maxItems: 5 },
          discountCode: { type: ['string', 'null'], maxLength: 20 },
          styleSizeId: { type: ['integer', 'null'] },
          styleAddons: {
            type: 'array',
            items: {
              type: 'object',
              required: ['styleAddonId'],
              properties: {
                styleAddonId: { type: 'integer' },
                quantity: { type: 'integer', minimum: 1, maximum: 999 }
              },
              additionalProperties: false
            },
            maxItems: 20
          },
          // #188-9 收尾：无偿单开关（默认 false）。true = 保留档位信息、整条金额链跳过。
          freeOrder: { type: 'boolean' },
          // 价格字段声明见 CLIENT_PRICE_FIELDS 注释：只为「无偿 + 价格」时能明确 400
          finalPriceCents: { type: ['integer', 'null'] },
          totalPriceCents: { type: ['integer', 'null'] },
          quoteSnapshot: { type: ['string', 'null'] }
        },
        additionalProperties: false
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    type ManualOrderBody = {
      clientQq: string
      clientName?: string | null
      description?: string | null
      priority?: string
      clientNotify?: boolean
      references?: string[]
      discountCode?: string | null
      styleSizeId?: number | null
      styleAddons?: Array<{ styleAddonId: number; quantity?: number }>
      freeOrder?: boolean
      // 价格字段只为互斥检查而声明（见 CLIENT_PRICE_FIELDS），永不计价、永不落库
      finalPriceCents?: number | null
      totalPriceCents?: number | null
      quoteSnapshot?: string | null
    }
    const body = request.body as ManualOrderBody
    const { clientQq, clientName, description, priority, clientNotify, references, discountCode, styleSizeId, styleAddons, freeOrder } = body

    // #188-9 收尾：无偿单与价格字段互斥——明确 400，不静默吞（价格只能由服务端引擎算，客户端传价无意义）
    if (freeOrder) {
      const priceFields = CLIENT_PRICE_FIELDS.filter((key) => body[key] != null)
      if (priceFields.length > 0) {
        throw new AppError(E.VALIDATION, 400, {
          fields: priceFields,
          message: `无偿单不接受价格字段：${priceFields.join('、')}`
        })
      }
    }

    // C-3 + P2-12：参考图路径校验（与自助下单一致，含文件存在性）
    if (references) {
      for (const ref of references) {
        assertReferenceFileExists(ref)
      }
    }

    // I6-d（v75 遗留收尾）: 手动录单消费幂等键 header（前端已携带 idempotency-key；
    // 对齐 R-9 既有模式——同 key 重放原样返回首单结果，不重复建单）
    const idempotencyKey = readIdempotencyKey(request.headers['idempotency-key'])
    // 幂等指纹仅绑定业务录单载荷，不含 request.ip，避免画师切换 WiFi/4G 重试同一幂等键误撞 409
    const idempotencyPayload = {
      artistId: request.artist.id,
      clientQq: clamp(clientQq, 'qq')!,
      clientName: clamp(clientName, 'name'),
      description: clamp(description, 'description'),
      priority: priority || 'medium',
      source: 'manual' as const,
      clientNotify: clientNotify || false,
      references: references || [],
      discountCode: discountCode || null,
      styleSizeId: styleSizeId || null,
      styleAddons: styleAddons || [],
      // #188-9 收尾：无偿单（保留档位、不生成任何金额）。未传 = false，行为与过去一致。
      freeOrder: freeOrder === true
    }
    const createInput = {
      ...idempotencyPayload,
      // v86：手动录单同样记来源 IP（排障：谁在哪个网络环境代客户建单）
      ip: request.ip
    }
    // 审计 #21 条目 3: 同一幂等键换录单内容 → 409，不静默回放首单（指纹即不含 IP 的建单入参）
    const result = withIdempotency(`manual-order:${request.artist.id}`, idempotencyKey, () => {
      const anonId = references?.length ? resolveReferenceUploadOwner(request) : null
      const order = orderService.createOrder({ ...createInput, anonId })
      // F1 围剿：手动录单同样生成令牌；响应一次下发明文 + 完整追踪 URL 片段
      // （画师可立即复制链接发给客户）。customer_token_hash 不外泄（非明文但无需下发）。
      const orderBody = { ...order }
      delete (orderBody as { customerToken?: string }).customerToken
      delete (orderBody as { customer_token_hash?: string }).customer_token_hash
      return {
        statusCode: 200,
        body: {
          ...orderBody,
          customerToken: order.customerToken,
          trackUrl: orderService.buildCustomerTrackUrl(
            request.artist.subdomain,
            order.order_no,
            order.customerToken
          )
        }
      }
    }, idempotencyPayload)
    return reply.code(result.statusCode).send(result.body)
  })

  /**
   * PUT /api/artist/queue/reorder
   * 接收完整排序后的 ID 数组
   * JSON Schema 输入校验
   */
  fastify.put('/api/artist/queue/reorder', {
    preHandler: requireAuth,
    schema: {
      body: {
        type: 'object',
        required: ['orderedIds'],
        properties: {
          orderedIds: { type: 'array', items: { type: 'integer' }, minItems: 1, maxItems: 200 }
        },
        additionalProperties: false
      }
    }
  }, async (request: FastifyRequest) => {
    // 与 GET /api/artist/queue 共用 mapQueueRow，避免重排回包丢失 currentStageId/currentStageName/startDate
    const queue = orderQueueService.reorderQueue(request.artist.id, (request.body as { orderedIds: number[] }).orderedIds)
    return queue.map(mapQueueRow)
  })

  /**
   * GET /api/artist/stats
   */
  fastify.get('/api/artist/stats', { preHandler: requireAuth }, async (request: FastifyRequest) => {
    return orderStatsService.getArtistStats(request.artist.id)
  })

  // ─── R33: 签名 URL 批量刷新 ───

  /**
   * POST /api/artist/refresh-signatures
   * 批量刷新签名 URL（前端定时轮询，防过期 403；TTL 现行 5 分钟，见 file-sign.ts FILE_TTL_MS）
   * 限流：同画师 20次/5分钟
   */
  fastify.post('/api/artist/refresh-signatures', {
    preHandler: requireAuth,
    schema: {
      body: {
        type: 'object',
        required: ['paths'],
        properties: {
          paths: {
            type: 'array',
            items: { type: 'string', minLength: 1, maxLength: 500 },
            minItems: 1,
            maxItems: 50
          }
        },
        additionalProperties: false
      }
    }
  }, async (request: FastifyRequest) => {
    guardRateLimit(`refresh-sig:${request.artist.id}`, 20, 5 * 60_000)

    const { paths } = request.body as { paths: string[] }
    const artistId = String(request.artist.id)

    // 安全：路径归属校验 — 只允许本画师有权访问的目录
        // v81: 过程稿（previews/{artistId}/）同属画师私有目录，与备注附图同口径按 artistId 隔离
        const allowedPrefixes = ['references/', `deliverables/${artistId}/`, `notes/${artistId}/`, `previews/${artistId}/`]
        const urls: Record<string, string> = {}
        for (const p of paths) {
          if (p.includes('..') || !allowedPrefixes.some((prefix: string) => p.startsWith(prefix))) {
            throw new AppError(E.ILLEGAL_PATH)
          }
          // P2-#20: references/ 路径需校验属于本画师的订单（防跨画师签发）
          if (p.startsWith('references/')) {
            const owned = db.prepare(
              'SELECT 1 FROM order_references r JOIN orders o ON r.order_id = o.id WHERE r.file_path = ? AND o.artist_id = ? LIMIT 1'
            ).get(p, request.artist.id)
            if (!owned) throw new AppError(E.ILLEGAL_PATH)
          }
          // 260830 审计 H-4：deliverables/ 路径带预览载荷签发（仅 deliverableId，访问层查账本行存在即放行）；
          // 裸签名在交付目录会被钩子 403。归属校验同 references 口径（目录前缀已含画家 id，JOIN 双保险）。
          // v81: 过程稿目录含 artistId 前缀，仍需 JOIN 订单二次确认（防同机多画师/伪造目录名）
          if (p.startsWith('previews/')) {
            const owned = db.prepare(
              'SELECT 1 FROM order_previews pr JOIN orders o ON pr.order_id = o.id WHERE pr.file_path = ? AND o.artist_id = ? LIMIT 1'
            ).get(p, request.artist.id)
            if (!owned) throw new AppError(E.ILLEGAL_PATH)
          }
          if (p.startsWith('deliverables/')) {
            const owned = db.prepare(
              'SELECT d.id FROM deliverables d JOIN orders o ON d.order_id = o.id WHERE d.file_path = ? AND o.artist_id = ? LIMIT 1'
            ).get(p, request.artist.id) as { id: number } | undefined
            if (!owned) throw new AppError(E.ILLEGAL_PATH)
            urls[p] = signedUrl(p, { deliverableId: owned.id })
            continue
          }
          urls[p] = signedUrl(p)
        }

    return { urls }
  })
}
