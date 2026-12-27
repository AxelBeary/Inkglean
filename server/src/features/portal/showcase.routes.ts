import * as showcaseService from './showcase.service.js'
import { getSiteCapabilities } from './site-capabilities.service.js'
import { getPublicStatusSnapshot } from '../admin/business-probes.service.js'
import { guardRateLimit } from '../../shared/middleware/rate-limit.js'
import type { FastifyInstance } from 'fastify'

// ============================================
// 门户展示位与公开能力/服务状态读（v88 / REQ-045 Wave 7）
//
// GET /api/public/capabilities —— 站点公开能力开关（目录开关）
// GET /api/public/status       —— 公开服务状态（5 条无副作用探针，零隐私与内部细节）
// GET /api/public/showcase     —— 首页展示位（编辑精选，管理员手工排序）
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
   * GET /api/public/status
   * REQ-045 §7 / T22：公开服务状态页只读接口，仅返回功能级可用状态与耗时，
   * 绝不暴露个人订单、画师信息、路径或环境变量，并明确标注 source='in-app-probe'。
   */
  fastify.get('/api/public/status', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    guardRateLimit(`public-status:${request.ip}`, 30, 60_000)
    return getPublicStatusSnapshot()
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
