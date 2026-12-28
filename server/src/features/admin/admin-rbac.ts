import db from '../../db/connection.js'
import { isAdminQq } from '../../shared/middleware/auth.js'
import type { Artist } from '../../types/entities.js'

/** 站点管理员角色集合：owner 由 platform_config.admin_qq 唯一隐式决定，其余 5 类通过 admin_roles 显式授予 */
export type AdminRole = 'owner' | 'sysadmin' | 'operator' | 'user_manager' | 'support' | 'observer'

/** 可由站点所有者分配给成员的 5 类角色（不含 owner；交接站长只走 /api/admin/transfer） */
export type AssignableAdminRole = Exclude<AdminRole, 'owner'>

export const ASSIGNABLE_ADMIN_ROLES: readonly AssignableAdminRole[] = [
  'sysadmin',
  'operator',
  'user_manager',
  'support',
  'observer'
] as const

export const ALL_ADMIN_ROLES: readonly AdminRole[] = [
  'owner',
  ...ASSIGNABLE_ADMIN_ROLES
] as const

/** 细粒度管理权限点（与前端侧栏/路由守卫同源，服务端 fail-closed 强校验） */
export type AdminPermission =
  | 'dashboard:read'
  | 'artists:read'
  | 'artists:manage'
  | 'invites:manage'
  | 'orders:read'
  | 'delivery:read'
  | 'delivery:reissue'
  | 'reports:read'
  | 'reports:resolve'
  | 'content:moderate'
  | 'content:manage'
  | 'templates:manage'
  | 'analytics:read'
  | 'analytics:write'
  | 'audit:read'
  | 'system:health'
  | 'system:health_export'
  | 'system:config_read'
  | 'system:site_info'
  | 'system:recycle_bin'
  | 'system:presets'
  | 'roles:manage'
  | 'owner:transfer'

/** 三条敏感隐私边界：默认全关，仅由所有者单独授权后才开放（owner 本人默认全开） */
export interface AdminPrivacyScopes {
  /** 查看私稿/订单约稿详情明文 */
  privateOrders: boolean
  /** 查看画师/买家/举报联系方式与取证 IP 明文 */
  contacts: boolean
  /** 查交付文件清单与单文件补发链接 */
  files: boolean
}

export interface AdminAccessContext {
  role: AdminRole
  isSiteOwner: boolean
  permissions: readonly AdminPermission[]
  privacy: AdminPrivacyScopes
  /** 子管理员角色最后变更时间（用于使权限变更前签发的 step-up 凭证自动失效） */
  roleUpdatedAt?: string | null
}

export interface AdminRoleRow {
  artist_id: number
  role: AssignableAdminRole
  can_view_private_orders: number
  can_view_contacts: number
  can_access_files: number
  note: string | null
  granted_by: number | null
  created_at: string
  updated_at: string
}

const ALL_PERMISSIONS: readonly AdminPermission[] = [
  'dashboard:read',
  'artists:read',
  'artists:manage',
  'invites:manage',
  'orders:read',
  'delivery:read',
  'delivery:reissue',
  'reports:read',
  'reports:resolve',
  'content:moderate',
  'content:manage',
  'templates:manage',
  'analytics:read',
  'analytics:write',
  'audit:read',
  'system:health',
  'system:health_export',
  'system:config_read',
  'system:site_info',
  'system:recycle_bin',
  'system:presets',
  'roles:manage',
  'owner:transfer'
]

/** 六类角色权限矩阵（以站点所有者权限为绝对上限，任何子角色均是严格真子集） */
export const ROLE_PERMISSIONS: Readonly<Record<AdminRole, readonly AdminPermission[]>> = {
  owner: ALL_PERMISSIONS,
  sysadmin: [
    'dashboard:read',
    'artists:read',
    'templates:manage',
    'analytics:read',
    'analytics:write',
    'audit:read',
    'system:health',
    'system:health_export',
    'system:config_read',
    'system:site_info',
    'system:recycle_bin'
  ],
  operator: [
    'dashboard:read',
    'artists:read',
    'orders:read',
    'reports:read',
    'reports:resolve',
    'content:moderate',
    'content:manage',
    'templates:manage',
    'analytics:read',
    'audit:read'
  ],
  user_manager: [
    'dashboard:read',
    'artists:read',
    'artists:manage',
    'invites:manage',
    'orders:read',
    'reports:read',
    'audit:read'
  ],
  support: [
    'dashboard:read',
    'artists:read',
    'orders:read',
    'delivery:read',
    'delivery:reissue',
    'reports:read',
    'reports:resolve',
    'audit:read'
  ],
  observer: [
    'dashboard:read',
    'artists:read',
    'reports:read',
    'analytics:read',
    'audit:read',
    'system:health'
  ]
}

export interface RouteRbacPolicy {
  /** 满足列表中任一权限即可放行（例如主页下架可由 content:moderate 或 artists:manage 触发） */
  anyOf: readonly AdminPermission[]
  /** 需同时满足的敏感隐私边界 */
  requirePrivacy?: keyof AdminPrivacyScopes
  /** 是否要求 5 分钟动作级二次验证 */
  requireReauth?: boolean
}

interface RoutePolicyRule {
  method: string
  url: string
  policy: RouteRbacPolicy
}

/**
 * 全站 /api/admin/* 路由策略总表（单一事实源，fail-closed）：
 * 未登记于此表的任何 /api/admin/* 路由默认仅允许 owner 访问。
 */
const ROUTE_POLICY_RULES: readonly RoutePolicyRule[] = [
  // 基础概览与会话探测
  { method: 'GET', url: '/api/admin/stepup-status', policy: { anyOf: ['dashboard:read'] } },
  { method: 'GET', url: '/api/admin/stats', policy: { anyOf: ['dashboard:read'] } },
  { method: 'GET', url: '/api/admin/roles/meta', policy: { anyOf: ['dashboard:read'] } },

  // 多管理员角色授权（仅站长 + 动作级 5 分钟强制再验）
  { method: 'GET', url: '/api/admin/roles', policy: { anyOf: ['roles:manage'] } },
  { method: 'PUT', url: '/api/admin/roles/:artistId', policy: { anyOf: ['roles:manage'], requireReauth: true } },
  { method: 'DELETE', url: '/api/admin/roles/:artistId', policy: { anyOf: ['roles:manage'], requireReauth: true } },

  // 站长转让（仅站长 + 动作级 5 分钟强制再验）
  { method: 'POST', url: '/api/admin/transfer', policy: { anyOf: ['owner:transfer'], requireReauth: true } },

  // 系统健康、版本与回收站
  { method: 'GET', url: '/api/admin/health', policy: { anyOf: ['system:health'] } },
  { method: 'GET', url: '/api/admin/health/download', policy: { anyOf: ['system:health_export'] } },
  { method: 'GET', url: '/api/admin/system/version', policy: { anyOf: ['system:health'] } },
  { method: 'GET', url: '/api/admin/recycle-bin', policy: { anyOf: ['system:recycle_bin'] } },
  { method: 'DELETE', url: '/api/admin/recycle-bin', policy: { anyOf: ['system:recycle_bin'] } },
  { method: 'POST', url: '/api/admin/recycle-bin/restore', policy: { anyOf: ['system:recycle_bin'] } },

  // 站点形态预设、能力开关与站方合规信息
  { method: 'GET', url: '/api/admin/site-capabilities', policy: { anyOf: ['system:config_read', 'system:presets'] } },
  { method: 'PUT', url: '/api/admin/site-capabilities', policy: { anyOf: ['system:presets'] } },
  { method: 'GET', url: '/api/admin/site-config', policy: { anyOf: ['system:config_read', 'system:presets'] } },
  { method: 'PUT', url: '/api/admin/site-config/preset', policy: { anyOf: ['system:presets'] } },
  { method: 'PUT', url: '/api/admin/site-config/reset', policy: { anyOf: ['system:presets'] } },
  { method: 'GET', url: '/api/admin/site-info', policy: { anyOf: ['system:config_read', 'system:site_info'] } },
  { method: 'PUT', url: '/api/admin/site-info', policy: { anyOf: ['system:site_info'] } },

  // 画师管理与在册查询
  { method: 'GET', url: '/api/admin/artists', policy: { anyOf: ['artists:read'] } },
  { method: 'POST', url: '/api/admin/artists', policy: { anyOf: ['artists:manage'] } },
  { method: 'DELETE', url: '/api/admin/artists/:id', policy: { anyOf: ['artists:manage'] } },
  { method: 'GET', url: '/api/admin/artists/deleted', policy: { anyOf: ['artists:read'] } },
  { method: 'POST', url: '/api/admin/artists/:id/restore', policy: { anyOf: ['artists:manage'] } },
  { method: 'PUT', url: '/api/admin/artists/:id/status', policy: { anyOf: ['artists:manage'] } },
  { method: 'GET', url: '/api/admin/artists/:id/orders', policy: { anyOf: ['orders:read'] } },

  // 画师设置与作品代理
  { method: 'GET', url: '/api/admin/artists/:id/profile', policy: { anyOf: ['artists:read'] } },
  { method: 'PUT', url: '/api/admin/artists/:id/profile', policy: { anyOf: ['artists:manage'] } },
  { method: 'GET', url: '/api/admin/artists/:id/pricing-overview', policy: { anyOf: ['artists:read'] } },
  { method: 'GET', url: '/api/admin/artists/:id/artworks', policy: { anyOf: ['artists:read'] } },
  { method: 'POST', url: '/api/admin/artists/:id/artworks', policy: { anyOf: ['artists:manage'] } },
  { method: 'DELETE', url: '/api/admin/artists/:id/artworks/:aid', policy: { anyOf: ['artists:manage', 'content:moderate'] } },
  { method: 'GET', url: '/api/admin/artists/:id/rules', policy: { anyOf: ['artists:read'] } },
  { method: 'PUT', url: '/api/admin/artists/:id/rules', policy: { anyOf: ['artists:manage'] } },

  // 画师账号安全与设备管理
  { method: 'POST', url: '/api/admin/artists/:id/totp/bind-init', policy: { anyOf: ['artists:manage'] } },
  { method: 'POST', url: '/api/admin/artists/:id/totp/bind-confirm', policy: { anyOf: ['artists:manage'] } },
  { method: 'POST', url: '/api/admin/artists/:id/totp/reset', policy: { anyOf: ['artists:manage'] } },
  { method: 'GET', url: '/api/admin/artists/:id/devices', policy: { anyOf: ['artists:manage'] } },
  { method: 'DELETE', url: '/api/admin/artists/:id/devices/:deviceId', policy: { anyOf: ['artists:manage'] } },

  // 画师流程代理与系统默认流程
  { method: 'GET', url: '/api/admin/default-workflow', policy: { anyOf: ['templates:manage'] } },
  { method: 'PUT', url: '/api/admin/default-workflow', policy: { anyOf: ['templates:manage'] } },
  { method: 'POST', url: '/api/admin/default-workflow/reset', policy: { anyOf: ['templates:manage'] } },
  { method: 'GET', url: '/api/admin/artists/:id/workflow', policy: { anyOf: ['artists:read'] } },
  { method: 'POST', url: '/api/admin/artists/:id/workflow', policy: { anyOf: ['artists:manage'] } },
  { method: 'PUT', url: '/api/admin/artists/:id/workflow/:sid', policy: { anyOf: ['artists:manage'] } },
  { method: 'DELETE', url: '/api/admin/artists/:id/workflow/:sid', policy: { anyOf: ['artists:manage'] } },
  { method: 'PUT', url: '/api/admin/artists/:id/workflow/reorder', policy: { anyOf: ['artists:manage'] } },
  { method: 'PUT', url: '/api/admin/artists/:id/workflow/payment', policy: { anyOf: ['artists:manage'] } },

  // 邀请码入驻
  { method: 'GET', url: '/api/admin/invite-codes', policy: { anyOf: ['invites:manage'] } },
  { method: 'POST', url: '/api/admin/invite-codes', policy: { anyOf: ['invites:manage'] } },
  { method: 'GET', url: '/api/admin/invite-codes/:id/uses', policy: { anyOf: ['invites:manage'] } },
  { method: 'POST', url: '/api/admin/invite-codes/:id/revoke', policy: { anyOf: ['invites:manage'] } },

  // 交付精准查单与补发（必须额外具备 files 隐私边界）
  { method: 'GET', url: '/api/admin/delivery/:orderNo', policy: { anyOf: ['delivery:read'], requirePrivacy: 'files' } },
  { method: 'POST', url: '/api/admin/delivery/:orderNo/files/:fileId/reissue', policy: { anyOf: ['delivery:reissue'], requirePrivacy: 'files' } },

  // 举报、内容处置与留言板审核
  { method: 'GET', url: '/api/admin/reports', policy: { anyOf: ['reports:read'] } },
  { method: 'POST', url: '/api/admin/reports/:id/resolve', policy: { anyOf: ['reports:resolve'] } },
  { method: 'POST', url: '/api/admin/content/:type/:id/remove', policy: { anyOf: ['content:moderate'] } },
  { method: 'POST', url: '/api/admin/content/artwork/:id/restore', policy: { anyOf: ['content:moderate'] } },
  { method: 'POST', url: '/api/admin/artists/:id/ban', policy: { anyOf: ['artists:manage'] } },
  { method: 'POST', url: '/api/admin/artists/:id/unban', policy: { anyOf: ['artists:manage'] } },
  { method: 'POST', url: '/api/admin/artists/:id/home-takedown', policy: { anyOf: ['content:moderate', 'artists:manage'] } },
  { method: 'POST', url: '/api/admin/artists/:id/home-restore', policy: { anyOf: ['content:moderate', 'artists:manage'] } },
  { method: 'GET', url: '/api/admin/messages', policy: { anyOf: ['reports:read', 'content:moderate'] } },
  { method: 'DELETE', url: '/api/admin/messages/:id', policy: { anyOf: ['content:moderate'] } },

  // 运营内容与模板字典
  { method: 'PUT', url: '/api/admin/announcement', policy: { anyOf: ['content:manage'] } },
  { method: 'GET', url: '/api/admin/showcase', policy: { anyOf: ['content:manage'] } },
  { method: 'PUT', url: '/api/admin/showcase', policy: { anyOf: ['content:manage'] } },
  { method: 'GET', url: '/api/admin/greetings', policy: { anyOf: ['content:manage'] } },
  { method: 'POST', url: '/api/admin/greetings', policy: { anyOf: ['content:manage'] } },
  { method: 'PUT', url: '/api/admin/greetings/:id', policy: { anyOf: ['content:manage'] } },
  { method: 'DELETE', url: '/api/admin/greetings/:id', policy: { anyOf: ['content:manage'] } },
  { method: 'GET', url: '/api/admin/artists/:id/greetings', policy: { anyOf: ['artists:read'] } },
  { method: 'POST', url: '/api/admin/artists/:id/greetings', policy: { anyOf: ['artists:manage'] } },
  { method: 'PUT', url: '/api/admin/artists/:id/greetings/:gid', policy: { anyOf: ['artists:manage'] } },
  { method: 'DELETE', url: '/api/admin/artists/:id/greetings/:gid', policy: { anyOf: ['artists:manage'] } },
  { method: 'GET', url: '/api/admin/special-days', policy: { anyOf: ['content:manage'] } },
  { method: 'POST', url: '/api/admin/special-days', policy: { anyOf: ['content:manage'] } },
  { method: 'PUT', url: '/api/admin/special-days/:id', policy: { anyOf: ['content:manage'] } },
  { method: 'DELETE', url: '/api/admin/special-days/:id', policy: { anyOf: ['content:manage'] } },
  { method: 'GET', url: '/api/admin/special-days/:id/greetings', policy: { anyOf: ['content:manage'] } },
  { method: 'GET', url: '/api/admin/addon-templates', policy: { anyOf: ['templates:manage'] } },
  { method: 'POST', url: '/api/admin/addon-templates', policy: { anyOf: ['templates:manage'] } },
  { method: 'PUT', url: '/api/admin/addon-templates/:id', policy: { anyOf: ['templates:manage'] } },
  { method: 'DELETE', url: '/api/admin/addon-templates/:id', policy: { anyOf: ['templates:manage'] } },
  { method: 'GET', url: '/api/admin/platforms', policy: { anyOf: ['templates:manage'] } },
  { method: 'POST', url: '/api/admin/platforms', policy: { anyOf: ['templates:manage'] } },
  { method: 'PUT', url: '/api/admin/platforms/:id', policy: { anyOf: ['templates:manage'] } },
  { method: 'DELETE', url: '/api/admin/platforms/:id', policy: { anyOf: ['templates:manage'] } },

  // 埋点分析与审计日志
  { method: 'GET', url: '/api/admin/tracking/summary', policy: { anyOf: ['analytics:read'] } },
  { method: 'GET', url: '/api/admin/tracking-config', policy: { anyOf: ['analytics:read', 'analytics:write'] } },
  { method: 'PUT', url: '/api/admin/tracking-config', policy: { anyOf: ['analytics:write'] } },
  { method: 'GET', url: '/api/admin/admin-actions', policy: { anyOf: ['audit:read'] } },
  { method: 'GET', url: '/api/admin/admin-actions/export', policy: { anyOf: ['audit:read'] } },
  { method: 'GET', url: '/api/admin/activity-events', policy: { anyOf: ['audit:read'] } },
  { method: 'GET', url: '/api/admin/activity-events/filters', policy: { anyOf: ['audit:read'] } }
]

const POLICY_MAP = new Map<string, RouteRbacPolicy>(
  ROUTE_POLICY_RULES.map(rule => [`${rule.method.toUpperCase()} ${rule.url}`, rule.policy])
)

/** 查询路由的 RBAC 策略；返回 undefined 表示未登记（调用侧按 fail-closed 仅放行 owner） */
export function lookupRoutePolicy(method: string, routeUrl: string): RouteRbacPolicy | undefined {
  return POLICY_MAP.get(`${method.toUpperCase()} ${routeUrl}`)
}

export function isAssignableAdminRole(value: unknown): value is AssignableAdminRole {
  return typeof value === 'string' && (ASSIGNABLE_ADMIN_ROLES as readonly string[]).includes(value)
}

/** 安全查询画师的显式角色行（兼容迁移前极端情况：表不存在时视作无角色，绝不放大权限） */
export function getAdminRoleRow(artistId: number): AdminRoleRow | null {
  try {
    const row = db.prepare(`
      SELECT artist_id, role, can_view_private_orders, can_view_contacts, can_access_files,
             note, granted_by, created_at, updated_at
      FROM admin_roles
      WHERE artist_id = ?
    `).get(artistId) as AdminRoleRow | undefined
    if (!row || !isAssignableAdminRole(row.role)) return null
    return row
  } catch {
    return null
  }
}

/** 统一格式化角色与三条隐私开关摘要（审计留痕唯一事实源） */
export function summarizeAdminRoleRow(row: Pick<AdminRoleRow, 'role' | 'can_view_private_orders' | 'can_view_contacts' | 'can_access_files'>): string {
  return `${row.role}(private=${row.can_view_private_orders === 1 ? 1 : 0},contacts=${row.can_view_contacts === 1 ? 1 : 0},files=${row.can_access_files === 1 ? 1 : 0})`
}

/** 原子查询并删除指定画师的显式管理角色行（软删/封禁/站长转让时同事务清理，防权限幽灵复活） */
export function deleteAdminRoleRow(artistId: number): AdminRoleRow | null {
  const existing = getAdminRoleRow(artistId)
  if (!existing) return null
  db.prepare('DELETE FROM admin_roles WHERE artist_id = ?').run(artistId)
  return existing
}

/**
 * 解析画师当前有效管理身份（每次请求实时查库，权限变更/撤销毫秒级生效）：
 * - platform_config.admin_qq → 隐式 owner（最高权限，忽略表内任何残留行）
 * - admin_roles 有合法行 → 对应角色权限 + 三条独立隐私开关
 * - 其余 → null（普通画师，无任何管理端权限）
 */
export function resolveAdminAccess(artist: Pick<Artist, 'id' | 'qq_number'> | null | undefined): AdminAccessContext | null {
  if (!artist) return null
  if (isAdminQq(artist.qq_number)) {
    return {
      role: 'owner',
      isSiteOwner: true,
      permissions: ROLE_PERMISSIONS.owner,
      privacy: { privateOrders: true, contacts: true, files: true },
      roleUpdatedAt: null
    }
  }
  const row = getAdminRoleRow(artist.id)
  if (!row) return null
  return {
    role: row.role,
    isSiteOwner: false,
    permissions: ROLE_PERMISSIONS[row.role],
    privacy: {
      privateOrders: row.can_view_private_orders === 1,
      contacts: row.can_view_contacts === 1,
      files: row.can_access_files === 1
    },
    roleUpdatedAt: row.updated_at
  }
}

/** 批量解析画师列表的管理角色（仅 2 次 SQL 查询，避免列表接口出现 2N 次 N+1 查询） */
export function resolveAdminRolesBatch(
  artists: ReadonlyArray<Pick<Artist, 'id' | 'qq_number'>>
): Map<number, AdminRole> {
  const result = new Map<number, AdminRole>()
  if (artists.length === 0) return result

  const adminQqRow = db.prepare("SELECT value FROM platform_config WHERE key = 'admin_qq'")
    .get() as { value: string | null } | undefined
  const adminQq = (adminQqRow?.value ?? '').trim()

  const roleByArtistId = new Map<number, AssignableAdminRole>()
  try {
    const rows = db.prepare('SELECT artist_id, role FROM admin_roles').all() as Array<{ artist_id: number; role: string }>
    for (const row of rows) {
      if (isAssignableAdminRole(row.role)) {
        roleByArtistId.set(row.artist_id, row.role)
      }
    }
  } catch {
    // 兼容迁移前极端情况：表不存在时视作无显式角色
  }

  for (const artist of artists) {
    if (adminQq && artist.qq_number === adminQq) {
      result.set(artist.id, 'owner')
    } else {
      const assigned = roleByArtistId.get(artist.id)
      if (assigned) result.set(artist.id, assigned)
    }
  }
  return result
}

/** 检查管理身份是否满足某路由策略 */
export function evaluateRoutePolicy(
  access: AdminAccessContext,
  policy: RouteRbacPolicy | undefined
): { allowed: true } | { allowed: false; code: 'ADMIN_PERMISSION_DENIED' | 'ADMIN_PRIVACY_SCOPE_REQUIRED'; error: string } {
  if (access.isSiteOwner) return { allowed: true }
  // fail-closed：未登记策略的管理端路由仅站点所有者可访问
  if (!policy) {
    return { allowed: false, code: 'ADMIN_PERMISSION_DENIED', error: '当前角色无权执行此操作' }
  }
  const hasPerm = policy.anyOf.some(p => access.permissions.includes(p))
  if (!hasPerm) {
    return { allowed: false, code: 'ADMIN_PERMISSION_DENIED', error: '当前角色无权执行此操作' }
  }
  if (policy.requirePrivacy && !access.privacy[policy.requirePrivacy]) {
    return {
      allowed: false,
      code: 'ADMIN_PRIVACY_SCOPE_REQUIRED',
      error: '当前角色未被授予该敏感数据访问范围，请联系站点所有者开启'
    }
  }
  return { allowed: true }
}

/** 返回目标画师是否为站点所有者或任意已授权管理员（防低权管理员越权操作其他管理员账号） */
export function isProtectedAdminTarget(artist: Pick<Artist, 'id' | 'qq_number'>): boolean {
  return resolveAdminAccess(artist) !== null
}
