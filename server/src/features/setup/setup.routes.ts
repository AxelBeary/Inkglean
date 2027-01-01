// ============================================
// 开箱设置路由（REQ-038）
// ============================================
import { getSetupStatus, createAdminArtist, confirmTotpAndComplete, isSetupCompleted, setOnboardingMode, validateSetupToken } from './setup.service.js'
import { guardRateLimit } from '../../shared/middleware/rate-limit.js'
import { AppError, E, ERROR_MESSAGES } from '../../shared/errors.js'
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'

/**
 * setup 三条写端点各自的 AppError 落点（审计 #23 条目 1）
 * 此前直接 send({ error: err.message })，而 AppError 的 message 就是码名本身（super(code)），
 * 于是首次部署者在屏幕上看到 SETUP_TOKEN_INVALID / SETUP_ALREADY_DONE 这类机器码。
 * 这里与全局错误处理器（app.ts）同口径：先查 ERROR_MESSAGES 文案表，再回落到 message，
 * 并按 detail 插值 {key} 占位符——两条路径不再各说各话。
 */
function sendSetupError(reply: FastifyReply, error: AppError): FastifyReply {
  const template = ERROR_MESSAGES[error.code] || error.message
  const detail = error.detail
  const message = detail && typeof detail === 'object' && typeof template === 'string'
    ? template.replace(/\{([^}]+)\}/g, (raw: string, key: string) =>
        Object.prototype.hasOwnProperty.call(detail, key) ? String((detail as Record<string, unknown>)[key]) : raw)
    : template
  return reply.code(error.statusCode).send({ code: error.code, error: message, detail: detail || undefined })
}

// 815 拍板 #6（A2 物理销毁）：向导完成后写端点永久 410 Gone，不再只是 403；
// status 保留为只读探测（前端路由守卫靠它判初始化状态）
function guardSetupGone(): void {
  if (isSetupCompleted()) {
    throw new AppError(E.SETUP_GONE, 410, '开箱向导已销毁（系统已完成初始化）')
  }
}

// 与 GET /api/public/capabilities、GET /api/artists 同口径：首访探测后前端缓存 setup_initialized，
// 60 次/分钟兼顾共享出口 NAT 与 E2E，同时防止无鉴权刷库（Code Scanning #33）。
const SETUP_STATUS_RATE_LIMIT_PER_MINUTE = 60

export default async function setupRoutes(fastify: FastifyInstance) {
  if (process.env.NODE_ENV === 'production' && !process.env.SETUP_TOKEN?.trim() && !isSetupCompleted()) {
    throw new Error('首次部署需要设置 SETUP_TOKEN，完成初始化后可移除')
  }

  /**
   * GET /api/setup/status
   * 公开端点：查询系统初始化状态
   * 限流：同 IP 60 次/分钟
   */
  fastify.get('/api/setup/status', async (request: FastifyRequest) => {
    guardRateLimit(`setup-status:${request.ip}`, SETUP_STATUS_RATE_LIMIT_PER_MINUTE, 60_000)
    return getSetupStatus()
  })

  /**
   * POST /api/setup/admin
   * 创建管理员（含可选工作室）+ 生成 TOTP 密钥
   * 未初始化时有效；已初始化返回 403
   * 限流：同 IP 5 次/5 分钟
   */
  fastify.post('/api/setup/admin', {
    schema: {
      body: {
        type: 'object',
        required: ['qqNumber', 'name'],
        properties: {
          token: { type: 'string' },
          qqNumber: { type: 'string', minLength: 5, maxLength: 15, pattern: '^[0-9]+$' },
          name: { type: 'string', minLength: 1, maxLength: 50 },
          studio: {
            type: 'object',
            properties: {
              name: { type: 'string', maxLength: 50 },
              subdomain: { type: 'string', minLength: 2, maxLength: 20, pattern: '^[a-z0-9]+$' }
            },
            additionalProperties: false
          }
        },
        additionalProperties: false
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    guardSetupGone()
    guardRateLimit(`setup-admin:${request.ip}`, 5, 5 * 60_000)

    const { token, qqNumber, name, studio } = request.body as {
      token?: string
      qqNumber: string
      name: string
      studio?: { name?: string; subdomain?: string }
    }

    try {
      const result = createAdminArtist({
        token,
        qqNumber,
        name,
        studio: studio ? {
          name: studio.name || `${name}的工作室`,
          subdomain: studio.subdomain || 'admin'
        } : undefined
      })

      return reply.code(201).send({
        artist: result.artist,
        totpSecret: result.totpSecret,
        otpauthUri: result.otpauthUri,
        studio: result.studio
      })
    } catch (err) {
      if (err instanceof AppError) {
        return sendSetupError(reply, err)
      }
      throw err
    }
  })

  /**
   * POST /api/setup/totp-confirm
   * 验证 TOTP 绑定并完成设置
   * 限流：同 IP 10 次/5 分钟
   */
  fastify.post('/api/setup/totp-confirm', {
    schema: {
      body: {
        type: 'object',
        required: ['qqNumber', 'code'],
        properties: {
          qqNumber: { type: 'string', minLength: 5, maxLength: 15, pattern: '^[0-9]+$' },
          code: { type: 'string', minLength: 6, maxLength: 6, pattern: '^[0-9]{6}$' }
        },
        additionalProperties: false
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    guardSetupGone()
    guardRateLimit(`setup-totp:${request.ip}`, 10, 5 * 60_000)

    const { qqNumber, code } = request.body as { qqNumber: string; code: string }

    try {
      const result = confirmTotpAndComplete({ qqNumber, code }, request.ip)

      // 签发会话 cookie（与 auth.routes.ts 一致）
      reply.setCookie('artist_token', result.token, {
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: 7 * 24 * 60 * 60 // 7 天
      })

      return reply.code(200).send({
        isAdmin: result.isAdmin,
        artist: result.artist
      })
    } catch (err) {
      if (err instanceof AppError) {
        return sendSetupError(reply, err)
      }
      throw err
    }
  })

  /**
   * POST /api/setup/onboarding-mode
   * P1 余批：为 onboarding_mode 补部署期写入通道（此前有读无写 → 邀请制开关功能不可达）。
   * 生命周期：仅 setup 阶段可用——复用 guardSetupGone，初始化完成后永久 410（防把部署期口子变成常态后台口子）。
   * 白名单：mode ∈ {invite, manual}，非法值由服务层抛 SETUP_ONBOARDING_MODE_INVALID → 400，且不落库。
   * 限流：同 IP 20 次/5 分钟（对齐同文件其它写端点口径）。
   */
  fastify.post('/api/setup/onboarding-mode', {
    schema: {
      body: {
        type: 'object',
        required: ['mode'],
        properties: {
          mode: { type: 'string' },
          token: { type: 'string' }
        },
        additionalProperties: false
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    guardSetupGone()
    guardRateLimit(`setup-onboarding-mode:${request.ip}`, 20, 5 * 60_000)

    const { mode, token } = request.body as { mode: string; token?: string }

    try {
      if (!validateSetupToken(token)) throw new AppError(E.SETUP_TOKEN_INVALID, 403)
      const saved = setOnboardingMode(mode)
      return reply.code(200).send({ ok: true, mode: saved })
    } catch (err) {
      if (err instanceof AppError) {
        return sendSetupError(reply, err)
      }
      throw err
    }
  })
}
