import { requireAuth } from '../../shared/middleware/auth.js'
import { rateLimit } from '../../shared/middleware/rate-limit.js'
import { AppError } from '../../shared/errors.js'
import * as exposureService from './exposure.service.js'
import { getSiteCapabilities } from '../portal/site-capabilities.service.js'
import { getStatsMode } from '../tracking/tracking.service.js'
import type { FastifyInstance, FastifyRequest } from 'fastify'

// ============================================
// 展示位曝光 + 画师「悄悄话」路由（B7）
// POST /api/portal/exposure            — 曝光批量上报（公开，无需登录）
// POST /api/studio/:slug/quiet-note    — 画师后台一天一句（需登录画师本人）
//
// 为什么曝光上报不复用 /api/events（结论详见 exposure.service.ts 头注释与执行报告）：
// 那条链路强制 anon token（localStorage 30 天滚动标识），与本卡「不带任何用户标识」冲突；
// 且 events 是「一事件一行」的动作语义，没有 slug / day 维度。
// 本路由与 /api/events 的共性是**形态**：批量、逐条剔除不报错、限流按请求次数。
// ============================================

/** 限流：同 IP 每分钟 120 次上报请求（每次最多 40 条事件；正常一页 1~3 次） */
const EXPOSURE_RATE_MAX = 120
const EXPOSURE_RATE_WINDOW_MS = 60_000
/** 悄悄话读接口：同画师每分钟 20 次（正常进一次后台只调一次） */
const QUIET_NOTE_RATE_MAX = 20

/**
 * 画师本人守卫：:slug 必须等于登录画师自己的 subdomain。
 *
 * 语义是「只准看自己的悄悄话」——别人的曝光数据与那句悄悄话都不该被读到。
 * 比较对象取自 requireAuth 挂上的 request.artist（服务端权威值），不读 query/body。
 * 不匹配一律 403（不用 404 掩盖）：slug 是公开可枚举的目录字段，藏不藏都不会泄露新信息，
 * 而 403 能让画师看清「这不是你的主页」而不是以为接口坏了。
 */
async function requireOwnSlug(request: FastifyRequest): Promise<void> {
  const slug = (request.params as { slug?: string }).slug ?? ''
  if (slug !== request.artist.subdomain) {
    throw new AppError('ARTIST_SLUG_MISMATCH', 403, { field: 'slug' })
  }
}

export default async function exposureRoutes(fastify: FastifyInstance) {

  /**
   * POST /api/portal/exposure — 曝光批量上报（公开，无需登录、不设 cookie）
   *
   * 请求体 { events: [{ slug, kind, surface }] }
   * - 批量 ≤ 40 条（超出部分忽略，不报错）
   * - kind/surface 不在枚举内 → **丢弃该条，不报错**（前端永远不需要处理错误）
   * - 未知 slug → 忽略
   * - 按 (artist, day, kind, surface) upsert 累加
   *
   * 响应 { ok: true, received, ignored }：received=真正计入的事件条数，ignored=被丢弃的条数。
   * 两个字段恒在（无丢弃时为 0），口径与 /api/events 的 received/rejected 对齐。
   *
   * 为什么永远 200：曝光是「无感埋点」，前端不应对它做任何错误分支；
   * 只有限流（429）与 body 结构彻底不对（400）才走错误路径。
   */
  fastify.post('/api/portal/exposure', {
    schema: {
      body: {
        type: 'object',
        required: ['events'],
        properties: {
          events: {
            type: 'array',
            // 上限放宽到卡面 40 的两倍：前端切片即 40，超出的由 parseExposureEvents
            // 静默截断而不是 400——埋点不打断任何业务，也不给刷量者一个探测边界。
            maxItems: 200,
            items: {
              type: 'object',
              properties: {
                slug: { type: 'string', maxLength: 128 },
                kind: { type: 'string', maxLength: 32 },
                surface: { type: 'string', maxLength: 32 }
              },
              additionalProperties: false
            }
          }
        },
        additionalProperties: false
      }
    }
  }, async (request, reply) => {
    // 限流只按 IP 计数，**不写库**（request.ip 不进 artist_exposure_daily）
    if (!rateLimit(`exposure:${request.ip}`, EXPOSURE_RATE_MAX, EXPOSURE_RATE_WINDOW_MS)) {
      return reply.code(429).send({ code: 'RATE_LIMITED', error: '操作过于频繁，请稍后再试' })
    }

    const submitted = ((request.body as { events?: unknown[] }).events ?? []).length
    if (!getSiteCapabilities().directoryEnabled || getStatsMode() === 'off') {
      return { ok: true, received: 0, ignored: submitted }
    }
    const events = exposureService.parseExposureEvents(request.body)
    const received = exposureService.recordExposure(events)
    // ignored = 提交里没有真正落成计数的条数（含被截断的、枚举非法、未知 slug）
    const ignored = Math.max(submitted - received, 0)
    return { ok: true, received, ignored }
  })

  /**
   * POST /api/studio/:slug/quiet-note — 画师「悄悄话」（一天一句）
   *
   * 返回 { note: string | null }：
   * - 今天已经说过 → null
   * - 昨天 impression 为 0 → null，且**不占用今天的名额**（不写 quiet_note_day）
   * - 首次露出 → 「你的主页已经出现在平台首页的展示位里了——什么都不用设置。」
   * - 之后 → 「昨天，你的主页被看到 N 次，M 位点开了预览，K 位走进了你的主页。」（0 的分句省略）
   *
   * 用 POST 而不是 GET：本接口有**副作用**（会说掉今天那句，写 quiet_note_day）。
   * GET 语义是幂等只读，让一个会改状态的操作挂在 GET 上，缓存/预取/重放都会吞掉当天的话。
   */
  fastify.post('/api/studio/:slug/quiet-note', {
    preHandler: [requireAuth, requireOwnSlug],
    schema: {
      params: {
        type: 'object',
        required: ['slug'],
        properties: { slug: { type: 'string', minLength: 1, maxLength: 64 } }
      }
    }
  }, async (request, reply) => {
    if (!rateLimit(`quiet-note:${request.artist.id}`, QUIET_NOTE_RATE_MAX, EXPOSURE_RATE_WINDOW_MS)) {
      return reply.code(429).send({ code: 'RATE_LIMITED', error: '操作过于频繁，请稍后再试' })
    }
    const note = exposureService.claimQuietNote(request.artist.id)
    return { note }
  })
}
