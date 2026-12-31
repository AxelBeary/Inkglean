import db from '../../db/connection.js'
import { AppError, E } from '../../shared/errors.js'
import { isAdminQq } from '../../shared/middleware/auth.js'
import { sanitizeStoredText } from '../../shared/sanitize.js'
import { writeAdminAction } from '../compliance/compliance.service.js'
import {
  ALL_ADMIN_ROLES,
  ASSIGNABLE_ADMIN_ROLES,
  ROLE_PERMISSIONS,
  getAdminRoleRow,
  isAssignableAdminRole,
  type AdminPermission,
  type AdminPrivacyScopes,
  type AdminRole,
  type AssignableAdminRole
} from './admin-rbac.js'

export interface AdminRoleDefinitionDTO {
  role: AdminRole
  assignable: boolean
  permissions: readonly AdminPermission[]
  defaultPrivacy: AdminPrivacyScopes
}

export interface AdminRoleMemberDTO {
  artistId: number
  name: string
  subdomain: string
  role: AdminRole
  isSiteOwner: boolean
  accountStatus?: 'deleted' | 'banned'
  privacy: AdminPrivacyScopes
  note: string | null
  grantedBy: number | null
  updatedAt: string | null
}

export interface AdminRoleCandidateDTO {
  artistId: number
  name: string
  subdomain: string
}

export interface AdminRolesSnapshotDTO {
  roles: AdminRoleDefinitionDTO[]
  owner: AdminRoleMemberDTO | null
  members: AdminRoleMemberDTO[]
  candidates: AdminRoleCandidateDTO[]
}

export interface UpsertAdminRoleInput {
  role: AssignableAdminRole
  privacy?: Partial<AdminPrivacyScopes>
  note?: string | null
}

const NOTE_MAX_LEN = 200

function summarizeRoleState(
  role: AdminRole | null,
  privacy: AdminPrivacyScopes | null
): string {
  if (!role) return 'none'
  const flags = privacy
    ? `private=${privacy.privateOrders ? 1 : 0},contacts=${privacy.contacts ? 1 : 0},files=${privacy.files ? 1 : 0}`
    : 'private=0,contacts=0,files=0'
  return `${role}(${flags})`
}

/** 角色目录与默认隐私边界定义（供前端展示权限矩阵） */
export function getAdminRoleDefinitions(): AdminRoleDefinitionDTO[] {
  return ALL_ADMIN_ROLES.map(role => ({
    role,
    assignable: role !== 'owner',
    permissions: ROLE_PERMISSIONS[role],
    defaultPrivacy: role === 'owner'
      ? { privateOrders: true, contacts: true, files: true }
      : { privateOrders: false, contacts: false, files: false }
  }))
}

/** 读取站长 + 已授权多管理员成员 + 可选普通画师候选清单（不暴露明文 QQ） */
export function getAdminRolesSnapshot(): AdminRolesSnapshotDTO {
  const adminQqRow = db.prepare("SELECT value FROM platform_config WHERE key = 'admin_qq'").get() as { value: string | null } | undefined
  const adminQq = (adminQqRow?.value ?? '').trim()

  const ownerRow = adminQq
    ? db.prepare(`
        SELECT id, name, subdomain, created_at
        FROM artists
        WHERE qq_number = ? AND deleted_at IS NULL
        LIMIT 1
      `).get(adminQq) as { id: number; name: string; subdomain: string; created_at: string } | undefined
    : undefined

  const owner: AdminRoleMemberDTO | null = ownerRow
    ? {
        artistId: ownerRow.id,
        name: ownerRow.name,
        subdomain: ownerRow.subdomain,
        role: 'owner',
        isSiteOwner: true,
        privacy: { privateOrders: true, contacts: true, files: true },
        note: null,
        grantedBy: null,
        updatedAt: ownerRow.created_at
      }
    : null

  // 休眠账号的历史授权仍须可见、可撤销。新增授权和候选清单继续排除这类账号。
  const memberRows = db.prepare(`
    SELECT r.artist_id, r.role, r.can_view_private_orders, r.can_view_contacts, r.can_access_files,
           r.note, r.granted_by, r.updated_at, a.name, a.subdomain, a.qq_number,
           CASE WHEN a.deleted_at IS NOT NULL THEN 'deleted'
                WHEN a.is_banned THEN 'banned' END AS account_status
    FROM admin_roles r
    JOIN artists a ON a.id = r.artist_id
    ORDER BY r.updated_at DESC, r.artist_id ASC
  `).all() as Array<{
    artist_id: number
    role: AssignableAdminRole
    can_view_private_orders: number
    can_view_contacts: number
    can_access_files: number
    note: string | null
    granted_by: number | null
    updated_at: string
    name: string
    subdomain: string
    qq_number: string
    account_status: AdminRoleMemberDTO['accountStatus'] | null
  }>

  const assignedIds = new Set<number>()
  if (owner) assignedIds.add(owner.artistId)

  const members: AdminRoleMemberDTO[] = []
  for (const row of memberRows) {
    if (isAdminQq(row.qq_number)) continue // 站长永远以隐式 owner 身份展示，防重复
    if (!isAssignableAdminRole(row.role)) continue
    assignedIds.add(row.artist_id)
    members.push({
      artistId: row.artist_id,
      name: row.name,
      subdomain: row.subdomain,
      role: row.role,
      isSiteOwner: false,
      ...(row.account_status && { accountStatus: row.account_status }),
      privacy: {
        privateOrders: row.can_view_private_orders === 1,
        contacts: row.can_view_contacts === 1,
        files: row.can_access_files === 1
      },
      note: row.note,
      grantedBy: row.granted_by,
      updatedAt: row.updated_at
    })
  }

  const candidateRows = db.prepare(`
    SELECT id, name, subdomain
    FROM artists
    WHERE deleted_at IS NULL AND COALESCE(is_banned, 0) = 0 AND COALESCE(totp_verified, 0) = 1
    ORDER BY id ASC
  `).all() as Array<{ id: number; name: string; subdomain: string }>

  const candidates: AdminRoleCandidateDTO[] = candidateRows
    .filter(a => !assignedIds.has(a.id))
    .map(a => ({ artistId: a.id, name: a.name, subdomain: a.subdomain }))

  return {
    roles: getAdminRoleDefinitions(),
    owner,
    members,
    candidates
  }
}

/** 授予或更新成员角色（单事务落库 + 脱敏前后值留痕） */
export function upsertAdminRole(
  targetArtistId: number,
  input: UpsertAdminRoleInput,
  actorArtistId: number,
  actorIp: string | null
): AdminRoleMemberDTO {
  if (!isAssignableAdminRole(input.role)) {
    throw new AppError(E.VALIDATION, 400, {
      hint: `角色必须为 ${ASSIGNABLE_ADMIN_ROLES.join(' / ')} 之一`
    })
  }

  const target = db.prepare(`
    SELECT id, qq_number, name, subdomain, deleted_at, is_banned, totp_verified
    FROM artists
    WHERE id = ?
  `).get(targetArtistId) as {
    id: number
    qq_number: string
    name: string
    subdomain: string
    deleted_at: string | null
    is_banned: number | null
    totp_verified: number | null
  } | undefined

  if (!target || target.deleted_at) {
    throw new AppError(E.ARTIST_NOT_FOUND, 404)
  }
  if (isAdminQq(target.qq_number)) {
    throw new AppError('ADMIN_OWNER_IMMUTABLE', 400, {
      hint: '站点所有者权限不可通过角色表修改，如需交接请走站长转让流程'
    })
  }
  if (target.is_banned) {
    throw new AppError(E.VALIDATION, 400, { hint: '不能给已封禁账号授予管理员角色' })
  }
  if (!target.totp_verified) {
    throw new AppError(E.VALIDATION, 400, { hint: '仅支持给已完成动态口令绑定的账号授予管理员角色' })
  }

  const nextPrivacy: AdminPrivacyScopes = {
    privateOrders: Boolean(input.privacy?.privateOrders),
    contacts: Boolean(input.privacy?.contacts),
    files: Boolean(input.privacy?.files)
  }
  const cleanNote = input.note != null ? sanitizeStoredText(String(input.note)).trim().slice(0, NOTE_MAX_LEN) || null : null

  return db.transaction(() => {
    const existing = getAdminRoleRow(target.id)
    const beforeSummary = existing
      ? summarizeRoleState(existing.role, {
          privateOrders: existing.can_view_private_orders === 1,
          contacts: existing.can_view_contacts === 1,
          files: existing.can_access_files === 1
        })
      : 'none'
    const afterSummary = summarizeRoleState(input.role, nextPrivacy)

    const nowIso = new Date().toISOString()

    db.prepare(`
      INSERT INTO admin_roles (
        artist_id, role, can_view_private_orders, can_view_contacts, can_access_files,
        note, granted_by, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(artist_id) DO UPDATE SET
        role = excluded.role,
        can_view_private_orders = excluded.can_view_private_orders,
        can_view_contacts = excluded.can_view_contacts,
        can_access_files = excluded.can_access_files,
        note = excluded.note,
        granted_by = excluded.granted_by,
        updated_at = excluded.updated_at
    `).run(
      target.id,
      input.role,
      nextPrivacy.privateOrders ? 1 : 0,
      nextPrivacy.contacts ? 1 : 0,
      nextPrivacy.files ? 1 : 0,
      cleanNote,
      actorArtistId,
      nowIso
    )

    writeAdminAction(
      actorArtistId,
      existing ? 'admin_role_update' : 'admin_role_grant',
      'artist',
      target.id,
      `${beforeSummary} -> ${afterSummary}`,
      actorIp
    )

    const saved = getAdminRoleRow(target.id)
    return {
      artistId: target.id,
      name: target.name,
      subdomain: target.subdomain,
      role: input.role,
      isSiteOwner: false,
      privacy: nextPrivacy,
      note: saved?.note ?? cleanNote,
      grantedBy: actorArtistId,
      updatedAt: saved?.updated_at ?? new Date().toISOString()
    }
  })()
}

/** 撤销成员管理角色（单事务删行 + 脱敏前后值留痕，目标权限毫秒级失效） */
export function revokeAdminRole(
  targetArtistId: number,
  actorArtistId: number,
  actorIp: string | null
): { revoked: boolean; artistId: number } {
  const target = db.prepare('SELECT id, qq_number FROM artists WHERE id = ?')
    .get(targetArtistId) as { id: number; qq_number: string } | undefined
  if (!target) throw new AppError(E.ARTIST_NOT_FOUND, 404)
  if (isAdminQq(target.qq_number)) {
    throw new AppError('ADMIN_OWNER_IMMUTABLE', 400, { hint: '站点所有者不可被撤销管理权限' })
  }

  return db.transaction(() => {
    const existing = getAdminRoleRow(target.id)
    if (!existing) {
      throw new AppError('ADMIN_ROLE_NOT_FOUND', 404, { hint: '该账号当前未持有管理员角色' })
    }
    const beforeSummary = summarizeRoleState(existing.role, {
      privateOrders: existing.can_view_private_orders === 1,
      contacts: existing.can_view_contacts === 1,
      files: existing.can_access_files === 1
    })
    db.prepare('DELETE FROM admin_roles WHERE artist_id = ?').run(target.id)
    writeAdminAction(
      actorArtistId,
      'admin_role_revoke',
      'artist',
      target.id,
      `${beforeSummary} -> none`,
      actorIp
    )
    return { revoked: true, artistId: target.id }
  })()
}
