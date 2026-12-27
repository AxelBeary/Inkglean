import { verifySession } from '../../features/auth/auth.service.js'
import { getDesktopDevice, touchDesktopDevice, evictExpiredDesktopDeviceCache } from '../../features/auth/devices.service.js'
import { getArtistById } from '../../features/artist/artist.service.js'
import { resolveAdminAccess } from '../../features/admin/admin-rbac.js'
import db from '../../db/connection.js'
import { E, ERROR_MESSAGES } from '../errors.js'
import type { FastifyRequest, FastifyReply } from 'fastify'
import type { Artist } from '../../types/entities.js'

// ============================================
// 认证中间件
// ============================================

/**
 * 管理员唯一真值 = platform_config.admin_qq（由开箱向导 REQ-038 / 后台「更换管理员」写入）。
 * P1 修复批（2026-09-12）：删除原「库值为空时静默回退 process.env.ADMIN_QQ」的兜底——
 * 双真值会让 .env 里那个 QQ 对应的画师在库值缺失时成为事实上的管理员（权限边界漂移），
 * 且回退路径不可观测。现库值为空一律返回空串：无人是管理员，requireAdmin 走 403 ADMIN_REQUIRED，
 * 登录 cookie 的 isAdmin、/api/auth/me、step-up、重绑冷却豁免等 9 处调用点同口径收敛。
 * 防锁死：库值为空但 env 仍配了 ADMIN_QQ 的实例，由 app.ts 启动自检 log.warn 引导落库
 * （只告警，不写库、不参与判定）。dev-only 种子仍可读 env：见 db/seed.ts（有 assertSeedAllowed 门禁）。
 */
export function getAdminQq(): string {
  const row = db.prepare("SELECT value FROM platform_config WHERE key = 'admin_qq'").get() as { value: string | null } | undefined
  return row?.value || ''
}

/**
 * A01-03: 管理员 QQ 判定单一真值比较器（防 admin_qq 为空串时与空/空白候选 QQ 误相等越权）。
 * 两侧均 trim 且非空时才允许命中。
 */
export function isAdminQq(qq: string | null | undefined): boolean {
  const adminQq = getAdminQq().trim()
  const candidate = (qq ?? '').trim()
  return adminQq.length > 0 && candidate.length > 0 && candidate === adminQq
}

/**
 * 提取 token：httpOnly cookie 优先，Authorization: Bearer *** 兜底
 * cookie 是主路径（防 XSS），Bearer 保留给 API 测试和向后兼容
 */
export function extractToken(request: FastifyRequest): string | null {
  // 优先从 httpOnly cookie 读取（JS 不可访问，防 XSS 窃取）
  const cookieToken = request.cookies?.artist_token
  if (cookieToken) return cookieToken
  // 兜底：Authorization header（测试 / 旧客户端兼容）
  const authHeader = request.headers.authorization
  if (authHeader?.startsWith('Bearer ')) return authHeader.slice(7)
  return null
}

/**
 * 桌面端会话账本校验（SRV-03/SRV-04 修复 2026-09-17：抽公共函数，requireAuth 与 requireAdmin 复用）。
 * 账本是桌面会话存活与否的唯一权威——撕账（管理员踢出/全端踢人）或账目过期（停止活跃超 90 天）
 * 都在这一步拒绝；活账放行后记活跃并按周自动顺延。
 *
 * @returns null = 通过；非 null = 应返回的 401 响应体（调用方负责 reply.code(401).send(...)）
 */
function validateDesktopSession(
  session: { client?: string; device_id?: number | null; id: number },
): { code: string; error: string } | null {
  if (session.client !== 'desktop') return null // 非桌面端不管

  if (session.device_id == null) {
    return { code: 'SESSION_EXPIRED', error: '登录已过期，请重新登录' }
  }
  const device = getDesktopDevice(session.id, session.device_id)
  if (!device) {
    return { code: E.DEVICE_REVOKED, error: ERROR_MESSAGES[E.DEVICE_REVOKED] }
  }
  const expiresMs = new Date(device.expires_at).getTime()
  if (!Number.isFinite(expiresMs) || expiresMs <= Date.now()) {
    // B7-F0126：拒绝过期账目前先清 touchCache 条目——撕账会清缓存、过期路径此前不清，
    // 过期设备的缓存条目会进程内常驻泄漏；device 行不删（审计/重登 ON CONFLICT 改账）
    evictExpiredDesktopDeviceCache(session.id, session.device_id)
    return { code: 'SESSION_EXPIRED', error: '登录已过期，请重新登录' }
  }
  touchDesktopDevice(session.id, session.device_id)
  return null
}

/**
 * requireAuth - 画师登录校验
 */
export async function requireAuth(request: FastifyRequest, reply: FastifyReply) {
  const token = extractToken(request)
  if (!token) {
    return reply.code(401).send({ code: 'NOT_LOGGED_IN', error: '未登录' })
  }

  const session = verifySession(token)
  if (!session) {
    return reply.code(401).send({ code: 'SESSION_EXPIRED', error: '登录已过期，请重新登录' })
  }

  const artist = getArtistById(session.id) as Artist | undefined
  if (!artist) {
    return reply.code(401).send({ code: 'ACCOUNT_NOT_FOUND', error: '画师账号不存在' })
  }

  if (artist.deleted_at) {
    return reply.code(401).send({ code: 'ACCOUNT_DISABLED', error: '账号已被停用' })
  }

  // REQ-042: 封禁画师 token 立即失效（含已登录会话）
  if (artist.is_banned) {
    return reply.code(401).send({ code: 'ARTIST_BANNED', error: '账号已被封禁，如有疑问请联系管理员' })
  }

  // 会话门禁批：动态口令未绑定（被重置/未完成绑定）的画师不允许持有任何有效会话。
  // 置于 token_version 检查之前：管理员重置/重绑会同时 bump token_version，
  // 前端需要拿到 TOTP_BIND_REQUIRED（而非 TOKEN_REVOKED）才能引导重新绑定。
  if (!artist.totp_verified) {
    return reply.code(401).send({ code: E.TOTP_BIND_REQUIRED, error: ERROR_MESSAGES[E.TOTP_BIND_REQUIRED] })
  }

  if (artist.token_version && session.v !== artist.token_version) {
    return reply.code(401).send({ code: 'TOKEN_REVOKED', error: '登录状态已失效，请重新登录' })
  }

  // 桌面端记账式会话（REQ-014 安全口径一/方案 A，v73）：账本是存活权威——
  // 撕账（管理员踢出/全端踢人）或账目过期（停止活跃超 90 天）都在这一步拒绝；
  // 活账放行后记活跃并按周自动顺延（登录一次管三个月，网页 7 天病灶不复制）。
  // 过期时间解析失败（账目脏数据）也拒——安全方向一律从严。
  const desktopReject = validateDesktopSession(session)
  if (desktopReject) {
    return reply.code(401).send(desktopReject)
  }

  request.artist = artist
}

/**
 * requireAdmin - 管理员权限校验
 * SRV-03/SRV-04 修复（2026-09-17）：补桌面账本存在性 + expires_at 校验，
 * 与 requireAuth 同款逻辑复用 validateDesktopSession——被踢设备的 token 不再能打管理接口。
 */
export async function requireAdmin(request: FastifyRequest, reply: FastifyReply) {
  const token = extractToken(request)
  if (!token) {
    return reply.code(401).send({ code: 'NOT_LOGGED_IN', error: '未登录' })
  }

  const session = verifySession(token)
  if (!session) {
    return reply.code(401).send({ code: 'SESSION_EXPIRED', error: '登录已过期，请重新登录' })
  }

  const artist = getArtistById(session.id) as Artist | undefined
  if (!artist) {
    return reply.code(401).send({ code: 'ACCOUNT_NOT_FOUND', error: '账号不存在' })
  }

  if (artist.deleted_at) {
    return reply.code(401).send({ code: 'ACCOUNT_DISABLED', error: '账号已被停用' })
  }

  // REQ-042: 防御性兜底（管理端封禁接口已禁止封管理员；此处双保险）
  if (artist.is_banned) {
    return reply.code(401).send({ code: 'ARTIST_BANNED', error: '账号已被封禁，如有疑问请联系管理员' })
  }

  // 会话门禁批：同 requireAuth——未绑定动态口令（被重置/未完成绑定）一律拦截，
  // 管理员账号同样适用（开箱设置已保证管理员必经绑定）
  if (!artist.totp_verified) {
    return reply.code(401).send({ code: E.TOTP_BIND_REQUIRED, error: ERROR_MESSAGES[E.TOTP_BIND_REQUIRED] })
  }

  if (artist.token_version && session.v !== artist.token_version) {
    return reply.code(401).send({ code: 'TOKEN_REVOKED', error: '登录状态已失效，请重新登录' })
  }

  // SRV-03/SRV-04 修复：桌面端会话账本校验（撕账/过期 → 拒绝管理接口访问）
  const desktopReject = validateDesktopSession(session)
  if (desktopReject) {
    return reply.code(401).send(desktopReject)
  }

  const adminAccess = resolveAdminAccess(artist)
  if (!adminAccess) {
    return reply.code(403).send({ code: 'ADMIN_REQUIRED', error: '需要管理员权限' })
  }

  request.artist = artist
  request.isAdmin = true
  request.adminAccess = adminAccess
}
