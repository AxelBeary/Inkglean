import type { AdminAccessContext } from './admin-rbac.js'

/** 脱敏 QQ / 邮箱 / 联系方式（保留首尾极少量定位字符，避免泄露明文） */
export function maskContact(raw: string | null | undefined): string | null {
  if (raw == null) return null
  const value = String(raw).trim()
  if (!value) return null
  if (value.includes('@')) {
    const [local, domain] = value.split('@')
    const head = local.slice(0, Math.min(2, local.length))
    return `${head}***@${domain}`
  }
  if (value.length <= 4) return '****'
  return `${value.slice(0, 2)}***${value.slice(-2)}`
}

/** 脱敏 IP 地址（IPv4 保留前两段，IPv6 保留首段） */
export function maskIp(raw: string | null | undefined): string | null {
  if (raw == null) return null
  const value = String(raw).trim()
  if (!value) return null
  if (value.includes('.')) {
    const parts = value.split('.')
    if (parts.length === 4) return `${parts[0]}.${parts[1]}.*.*`
  }
  if (value.includes(':')) {
    const parts = value.split(':')
    return `${parts[0] || ''}:****`
  }
  return '***'
}

/** 按调用方隐私边界脱敏画师行里的联系方式字段 */
export function redactArtistContacts<T extends object>(
  row: T & { qq_number?: string | null; contact_qq?: string | null },
  access: AdminAccessContext | undefined
): T {
  if (!access || access.privacy.contacts) return row
  const next: Record<string, unknown> = { ...row }
  if ('qq_number' in row && row.qq_number !== undefined) {
    next.qq_number = maskContact(row.qq_number) ?? ''
  }
  if ('contact_qq' in row && row.contact_qq !== undefined) {
    next.contact_qq = maskContact(row.contact_qq)
  }
  return next as T
}

/**
 * 按调用方隐私边界脱敏画师订单行：
 * - 无 privateOrders 权限时隐藏约稿私稿需求正文与参考图路径（保留状态/排期/金额供排查）；
 * - 无 contacts 权限时隐藏买家 QQ 与称呼。
 */
export function redactOrderForAdmin<
  T extends {
    description?: string | null
    client_qq?: string | null
    client_name?: string | null
    focus_image_path?: string | null
  }
>(row: T, access: AdminAccessContext | undefined): T & { privateRedacted?: boolean } {
  if (!access) return row
  const hidePrivate = !access.privacy.privateOrders
  const hideContacts = !access.privacy.contacts
  if (!hidePrivate && !hideContacts) return row
  return {
    ...row,
    ...(hidePrivate
      ? {
          description: null,
          focus_image_path: null,
          privateRedacted: true
        }
      : {}),
    ...(hideContacts
      ? {
          client_qq: maskContact(row.client_qq) ?? '',
          client_name: row.client_name ? '***' : null
        }
      : {})
  }
}

/** 按调用方隐私边界脱敏举报行中的联系方式与取证 IP */
export function redactReportForAdmin<T extends { contact?: string | null; report_ip?: string | null }>(
  row: T,
  access: AdminAccessContext | undefined
): T {
  if (!access || access.privacy.contacts) return row
  return {
    ...row,
    contact: maskContact(row.contact),
    report_ip: maskIp(row.report_ip)
  }
}

/** 按调用方隐私边界脱敏管理处置留痕中的操作者 IP */
export function redactAdminActionForAdmin<T extends { admin_ip?: string | null }>(
  row: T,
  access: AdminAccessContext | undefined
): T {
  if (!access || access.privacy.contacts) return row
  return {
    ...row,
    admin_ip: maskIp(row.admin_ip)
  }
}

/** 按调用方隐私边界脱敏桌面设备账本中的来源 IP */
export function redactDeviceForAdmin<T extends { last_login_ip?: string | null }>(
  row: T,
  access: AdminAccessContext | undefined
): T {
  if (!access || access.privacy.contacts) return row
  return {
    ...row,
    last_login_ip: maskIp(row.last_login_ip)
  }
}

/** 按调用方隐私边界脱敏管理端留言列表中的取证 IP */
export function redactGuestbookMessageForAdmin<T extends { ip?: string | null }>(
  row: T,
  access: AdminAccessContext | undefined
): T {
  if (!access || access.privacy.contacts) return row
  return {
    ...row,
    ip: maskIp(row.ip)
  }
}

const META_CONTACT_KEYS = new Set(['qqNumber', 'qq', 'clientQq', 'client_qq', 'contact', 'email'])

/** 按调用方隐私边界脱敏事件流水中的来源 IP 与 meta 内联系方式字段 */
export function redactActivityEventForAdmin<
  T extends { ip?: string | null; meta?: Record<string, unknown> }
>(row: T, access: AdminAccessContext | undefined): T {
  if (!access || access.privacy.contacts) return row
  let nextMeta = row.meta
  if (row.meta && typeof row.meta === 'object') {
    const cloned: Record<string, unknown> = { ...row.meta }
    for (const key of Object.keys(cloned)) {
      if (META_CONTACT_KEYS.has(key) && typeof cloned[key] === 'string') {
        cloned[key] = maskContact(cloned[key] as string)
      }
    }
    nextMeta = cloned
  }
  return {
    ...row,
    ip: maskIp(row.ip),
    meta: nextMeta
  }
}
