import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { requireAuth } from '../../shared/middleware/auth.js'
import { ALLOWED_ACCENT_COLORS } from './artist-account.service.js'
import * as showcaseService from './showcase-config.service.js'

const ALLOWED_ACCENT_PATTERN = `^(?:${ALLOWED_ACCENT_COLORS.map(
  hex => hex.replace(/[a-f]/gi, ch => `[${ch.toLowerCase()}${ch.toUpperCase()}]`)
).join('|')})$`

const ACCENT_COLOR_SCHEMA = {
  anyOf: [
    { type: 'null' },
    { type: 'string', pattern: ALLOWED_ACCENT_PATTERN }
  ]
} as const

/**
 * 画师门面草稿 / 发布双态隔离端点（REQ-045 Wave 5，v91）
 * - GET    /api/artist/showcase        — 读取当前画师已发布配置与草稿态
 * - PUT    /api/artist/showcase/draft  — 保存草稿（不动线上公开主页）
 * - POST   /api/artist/showcase/publish — 发布草稿到线上（原子同步主列并清空草稿）
 * - DELETE /api/artist/showcase/draft  — 放弃未发布草稿
 */
const publishBodySchema = {
  type: 'object',
  // 全局 AJV 会删除 additionalProperties:false 的字段，保留未知键才能拒绝误拼的空配置。
  additionalProperties: true,
  anyOf: [{ maxProperties: 0 }, { required: ['skeleton', 'blocks'] }],
  properties: {
    v: { type: 'integer', enum: [showcaseService.SHOWCASE_CONFIG_VERSION] },
    skeleton: { type: 'string', enum: showcaseService.SHOWCASE_SKELETONS },
    blocks: {
      type: 'array',
      maxItems: 24,
      items: {
        type: 'object',
        required: ['id', 'type', 'span', 'hidden'],
        properties: {
          id: { type: 'string', minLength: 1, maxLength: 64 },
          type: { type: 'string', enum: showcaseService.SHOWCASE_BLOCK_TYPES },
          span: { type: 'string', enum: ['half', 'full'] },
          hidden: { type: 'boolean' }
        }
      }
    },
    templateId: { type: 'string', enum: ['atelier', 'classic', 'gallery', 'folio'] },
    paletteId: { type: 'string', enum: ['paper', 'ink', 'dusk', 'moss'] },
    accentColor: ACCENT_COLOR_SCHEMA,
    updatedAt: { type: 'string', maxLength: 40 }
  }
} as const

/** 草稿载荷至少包含 skeleton 或 blocks 之一（拒绝空对象/误拼字段静默清空已有草稿；内部非法枚举仍按白名单清洗） */
const draftBodySchema = {
  type: 'object',
  additionalProperties: true,
  anyOf: [{ required: ['skeleton'] }, { required: ['blocks'] }]
} as const

export default async function showcaseRoutes(fastify: FastifyInstance) {
  fastify.get('/api/artist/showcase', { preHandler: requireAuth }, async (request: FastifyRequest) => {
    return showcaseService.getShowcaseState(request.artist.id)
  })

  fastify.put('/api/artist/showcase/draft', {
    preHandler: requireAuth,
    schema: { body: draftBodySchema }
  }, async (request: FastifyRequest) => {
    return showcaseService.saveShowcaseDraft(request.artist.id, request.body, request.headers['if-match'])
  })

  fastify.post('/api/artist/showcase/publish', {
    preHandler: requireAuth,
    preValidation: async (request: FastifyRequest) => {
      if (request.body === undefined) request.body = {}
    },
    schema: { body: publishBodySchema }
  }, async (request: FastifyRequest) => {
    const body = request.body as Record<string, unknown> | undefined
    const inlineConfig = body && typeof body === 'object' && Object.keys(body).length > 0 ? body : undefined
    return showcaseService.publishShowcaseDraft(request.artist.id, inlineConfig, request.headers['if-match'])
  })

  fastify.delete('/api/artist/showcase/draft', { preHandler: requireAuth }, async (request: FastifyRequest) => {
    return showcaseService.discardShowcaseDraft(request.artist.id, request.headers['if-match'])
  })

  /** 归属守卫：确认目标历史快照确属当前登录画师本人（防跨画师探测/误恢复） */
  async function requireOwnShowcaseHistory(request: FastifyRequest, reply: FastifyReply) {
    const { historyId } = request.params as { historyId: string }
    const state = showcaseService.getShowcaseState(request.artist.id)
    if (!state.history.some(entry => entry.id === historyId)) {
      return reply.code(404).send({ code: 'SHOWCASE_HISTORY_NOT_FOUND', error: '找不到指定的历史版本' })
    }
  }

  fastify.post('/api/artist/showcase/history/:historyId/restore', {
    preHandler: [requireAuth, requireOwnShowcaseHistory],
    schema: {
      params: {
        type: 'object',
        required: ['historyId'],
        properties: {
          historyId: { type: 'string', minLength: 1, maxLength: 64 }
        }
      }
    }
  }, async (request: FastifyRequest) => {
    const { historyId } = request.params as { historyId: string }
    return showcaseService.restoreShowcaseHistoryToDraft(request.artist.id, historyId, request.headers['if-match'])
  })
}
