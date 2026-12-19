import * as showcaseService from './showcase.service.js'
import { getSiteCapabilities } from './site-capabilities.service.js'
import { guardRateLimit } from '../../shared/middleware/rate-limit.js'
import type { FastifyInstance } from 'fastify'

// ============================================
// 门户展示位公开读（v88）
//
// GET /api/public/showcase —— 首页展示位（编辑精选，管理员手工排序）
//
// 为什么单开一个 public 端点而不并进 GET /api/artists：
//   目录端点是「全量在册画师」，展示位是「管理员挑过的一小撮且有次序」——
//   两者过滤口径相同但语义不同；合并会让目录端点带上排序位概念，
//   而目录页（/artists）并不需要、也不该被展示位编排影响。
//
// 精选列表沿用公开读端点的 30 次/分钟/IP。
// 本端点无任何写路径（管理端编排在 admin-showcase.routes.ts，那里受 requireAdmin + step-up）。
// ============================================

// 导航需实时核验单个布尔值。共享出口六人每十秒各查一次需 36 次/分钟，另留 24 次给切页和恢复标签页。
const CAPABILITIES_RATE_LIMIT_PER_MINUTE = 60

export default async function showcaseRoutes(fastify: FastifyInstance) {
  fastify.get('/api/public/capabilities', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    guardRateLimit(`public-capabilities:${request.ip}`, CAPABILITIES_RATE_LIMIT_PER_MINUTE, 60_000)
    return getSiteCapabilities()
  })

  /**
   * GET /api/public/showcase
   * 返回 { items: [{ id, subdomain, name, avatar, bio, status, customLinks, rank, cover: ShowcaseCover | null }] }
   * 三重过滤（readyIds ∪ !is_banned ∪ !isArtistHomeHidden）在 service 内收口，
   * 上限 SHOWCASE_MAX（12）。
   */
  fastify.get('/api/public/showcase', async (request) => {
    guardRateLimit(`public-showcase:${request.ip}`, 30, 60_000)
    return { items: showcaseService.listPublicShowcase() }
  })
}
