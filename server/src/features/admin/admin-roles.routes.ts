import type { FastifyInstance, FastifyRequest } from 'fastify'
import { requireAdmin } from '../../shared/middleware/auth.js'
import { ASSIGNABLE_ADMIN_ROLES, type AssignableAdminRole } from './admin-rbac.js'
import {
  getAdminRoleDefinitions,
  getAdminRolesSnapshot,
  revokeAdminRole,
  upsertAdminRole
} from './admin-roles.service.js'

const artistIdParams = {
  params: {
    type: 'object',
    required: ['artistId'],
    properties: {
      artistId: { type: 'integer', minimum: 1 }
    }
  }
}

/**
 * 多管理员角色与权限边界路由（REQ-045 §7 / T16）
 * - GET    /api/admin/roles/meta      任意已授权管理员可读（用于前端侧栏与角色标识）
 * - GET    /api/admin/roles           仅站点所有者可读（成员清单 + 候选画师）
 * - PUT    /api/admin/roles/:artistId 仅站点所有者可写 + 动作级 5 分钟强制再验（requireAdminReauth）
 * - DELETE /api/admin/roles/:artistId 仅站点所有者可写 + 动作级 5 分钟强制再验（requireAdminReauth）
 */
export async function adminRolesRoutes(fastify: FastifyInstance) {
  fastify.get('/api/admin/roles/meta', { preHandler: requireAdmin }, async (request: FastifyRequest) => ({
    roles: getAdminRoleDefinitions(),
    current: request.adminAccess ?? null
  }))

  fastify.get('/api/admin/roles', { preHandler: requireAdmin }, async () => getAdminRolesSnapshot())

  fastify.put<{
    Params: { artistId: number }
    Body: {
      role: AssignableAdminRole
      privacy?: { privateOrders?: boolean; contacts?: boolean; files?: boolean }
      note?: string | null
    }
  }>('/api/admin/roles/:artistId', {
    preHandler: requireAdmin,
    schema: {
      ...artistIdParams,
      body: {
        type: 'object',
        required: ['role'],
        additionalProperties: false,
        properties: {
          role: { type: 'string', enum: [...ASSIGNABLE_ADMIN_ROLES] },
          privacy: {
            type: 'object',
            additionalProperties: false,
            properties: {
              privateOrders: { type: 'boolean' },
              contacts: { type: 'boolean' },
              files: { type: 'boolean' }
            }
          },
          note: { type: ['string', 'null'], maxLength: 200 }
        }
      }
    }
  }, async (request) => {
    const member = upsertAdminRole(
      Number(request.params.artistId),
      request.body,
      request.artist.id,
      request.ip
    )
    return { member, snapshot: getAdminRolesSnapshot() }
  })

  fastify.delete<{ Params: { artistId: number } }>('/api/admin/roles/:artistId', {
    preHandler: requireAdmin,
    schema: artistIdParams
  }, async (request) => {
    const result = revokeAdminRole(Number(request.params.artistId), request.artist.id, request.ip)
    return { ...result, snapshot: getAdminRolesSnapshot() }
  })
}
