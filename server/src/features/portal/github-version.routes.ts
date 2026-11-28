import { getLatestRelease } from './github-version.service.js'
import { rateLimit } from '../../shared/middleware/rate-limit.js'
import { AppError, E } from '../../shared/errors.js'
import type { FastifyInstance } from 'fastify'

// ============================================
// 门户 GitHub 版本号公开读（v88）
//
// GET /api/public/github-version → { tag, publishedAt, url, live }
//
// 🔴 本端点**永不 500**：GitHub 挂了 / 超时 / 被限流都返回 live:false + 字段全 null。
//   首页不能因为第三方 API 挂了而挂——这是卡面冻结的硬约束之一。
//   实现保证：service 内部把一切异常吞成降级值（见 github-version.service.ts 头注释）。
//   仅有的非 200 是限流 429（本端点自身被刷，与 GitHub 无关）。
//
// 限流与展示位同档（30 次/分钟/IP）：本端点是内存缓存，实际不打 GitHub，
// 但它是首页首屏必经路径，被刷时仍需挡住放大。
// ============================================

export default async function githubVersionRoutes(fastify: FastifyInstance) {

  fastify.get('/api/public/github-version', async (request) => {
    if (!rateLimit(`public-gh-version:${request.ip}`, 30, 60_000)) {
      throw new AppError(E.RATE_LIMITED, 429)
    }
    return getLatestRelease()
  })
}
