import * as showcaseService from './showcase.service.js'
import { rateLimit } from '../../shared/middleware/rate-limit.js'
import { AppError, E } from '../../shared/errors.js'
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
// 限流：与其余公开读端点同档（30 次/分钟/IP，对齐 artist.routes.guardRateLimit 口径）。
// 本端点无任何写路径（管理端编排在 admin-showcase.routes.ts，那里受 requireAdmin + step-up）。
// ============================================

export default async function showcaseRoutes(fastify: FastifyInstance) {

  /**
   * GET /api/public/showcase
   * 返回 { items: [{ id, subdomain, name, avatar, bio, status, customLinks, rank, cover: ShowcaseCover | null }] }
   * 三重过滤（readyIds ∪ !is_banned ∪ !isArtistHomeHidden）在 service 内收口，
   * 上限 SHOWCASE_MAX（12）。
   */
  fastify.get('/api/public/showcase', async (request) => {
    if (!rateLimit(`public-showcase:${request.ip}`, 30, 60_000)) {
      throw new AppError(E.RATE_LIMITED, 429)
    }
    return { items: showcaseService.listPublicShowcase() }
  })
}
