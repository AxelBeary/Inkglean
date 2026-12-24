import type { FastifyInstance, FastifyRequest } from 'fastify'
import { requireAuth } from '../../shared/middleware/auth.js'
import * as showcaseService from './showcase-config.service.js'

/**
 * 画师门面草稿 / 发布双态隔离端点（REQ-045 Wave 5，v91）
 * - GET    /api/artist/showcase        — 读取当前画师已发布配置与草稿态
 * - PUT    /api/artist/showcase/draft  — 保存草稿（不动线上公开主页）
 * - POST   /api/artist/showcase/publish — 发布草稿到线上（原子同步主列并清空草稿）
 * - DELETE /api/artist/showcase/draft  — 放弃未发布草稿
 */
export default async function showcaseRoutes(fastify: FastifyInstance) {
  fastify.get('/api/artist/showcase', { preHandler: requireAuth }, async (request: FastifyRequest) => {
    return showcaseService.getShowcaseState(request.artist.id)
  })

  fastify.put('/api/artist/showcase/draft', {
    preHandler: requireAuth,
    schema: {
      body: {
        type: 'object',
        additionalProperties: true
      }
    }
  }, async (request: FastifyRequest) => {
    return showcaseService.saveShowcaseDraft(request.artist.id, request.body)
  })

  fastify.post('/api/artist/showcase/publish', { preHandler: requireAuth }, async (request: FastifyRequest) => {
    const body = request.body as Record<string, unknown> | undefined
    const inlineConfig = body && typeof body === 'object' && Object.keys(body).length > 0 ? body : undefined
    return showcaseService.publishShowcaseDraft(request.artist.id, inlineConfig)
  })

  fastify.delete('/api/artist/showcase/draft', { preHandler: requireAuth }, async (request: FastifyRequest) => {
    return showcaseService.discardShowcaseDraft(request.artist.id)
  })
}
