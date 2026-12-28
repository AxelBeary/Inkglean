import * as artistService from '../artist/artist.service.js'
import { isProtectedAdminTarget } from './admin-rbac.js'
import type { FastifyRequest, FastifyReply } from 'fastify'
import type { Artist } from '../../types/entities.js'

// ============================================
// 管理端路由共享件（从 admin.routes.ts 拆出，对齐 order-route-utils.ts 范式）
// 统一 params schema、画师存在性守卫与受保护管理员目标守卫，供各资源域子路由模块复用
// ============================================

// P2-7 + F-3（P3-22）: 统一 params schema（AJV 自动把路径参数强转为整数，非法值 400）
export const intId = { params: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] } }
export const intIdAid = { params: { type: 'object', properties: { id: { type: 'integer' }, aid: { type: 'integer' } }, required: ['id', 'aid'] } }
export const intIdGid = { params: { type: 'object', properties: { id: { type: 'integer' }, gid: { type: 'integer' } }, required: ['id', 'gid'] } }
export const intIdSid = { params: { type: 'object', properties: { id: { type: 'integer' }, sid: { type: 'integer' } }, required: ['id', 'sid'] } }

// 桌面端设备管理（REQ-014）用：/api/admin/artists/:id/devices/:deviceId
export const intIdDid = { params: { type: 'object', properties: { id: { type: 'integer' }, deviceId: { type: 'integer' } }, required: ['id', 'deviceId'] } }

/**
 * 管理员目标保护守卫（Wave 8 纵深防御）：
 * 非站点所有者严禁对站点所有者或任意已授权管理员执行代理写或高敏读操作。
 * @returns true 表示已写入 403 响应并阻断，调用方应立即 return
 */
export function rejectProtectedAdminTarget(
  request: FastifyRequest,
  reply: FastifyReply,
  targetArtist: Pick<Artist, 'id' | 'qq_number'>,
  error = '不能操作管理员账号'
): boolean {
  if (!request.adminAccess?.isSiteOwner && isProtectedAdminTarget(targetArtist)) {
    reply.code(403).send({ code: 'ADMIN_PERMISSION_DENIED', error })
    return true
  }
  return false
}

// H-5 修复：画师存在性校验 preHandler（只读端点共用）
export async function requireExistingArtist(request: FastifyRequest, reply: FastifyReply) {
  const a = artistService.getArtistById(Number((request.params as { id: string }).id))
  if (!a || a.deleted_at) return reply.code(404).send({ error: '画师不存在' })
  request.targetArtist = a
}

// Wave 8 补强：画师存在性 + 受保护管理员目标校验 preHandler（所有代理写端点共用）
export async function requireManageableArtist(request: FastifyRequest, reply: FastifyReply) {
  const a = artistService.getArtistById(Number((request.params as { id: string }).id))
  if (!a || a.deleted_at) return reply.code(404).send({ error: '画师不存在' })
  if (rejectProtectedAdminTarget(request, reply, a)) return
  request.targetArtist = a
}
