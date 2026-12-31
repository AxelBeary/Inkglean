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

/** 脱敏管理转让留痕中的明文 QQ 号段（5–15 位连续数字） */
function maskTransferReason(reason: string | null | undefined): string | null | undefined {
  if (typeof reason !== 'string' || !reason) return reason
  return reason.replace(/\b\d{5,15}\b/g, match => maskContact(match) ?? '****')
}

/** 按调用方隐私边界脱敏画师行里的联系方式字段（fail-closed：access 缺省一律脱敏） */
export function redactArtistContacts<T extends object>(
  row: T & { qq_number?: string | null; contact_qq?: string | null },
  access: AdminAccessContext | undefined
): T {
  if (access?.privacy.contacts) return row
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
 * 按调用方隐私边界脱敏画师订单行（fail-closed）：
 * - 无条件剥离内部鉴权哈希 customer_token_hash；
 * - 无 privateOrders 权限时隐藏约稿私稿需求正文、报价快照与参考图路径（保留状态/排期/金额供排查）；
 * - 无 contacts 权限时隐藏买家 QQ 与称呼。
 */
export function redactOrderForAdmin<
  T extends {
    description?: string | null
    client_qq?: string | null
    client_name?: string | null
    focus_image_path?: string | null
    quote_snapshot?: string | null
    customer_token_hash?: string | null
  }
>(row: T, access: AdminAccessContext | undefined): Omit<T, 'customer_token_hash'> & { privateRedacted?: boolean } {
  const { customer_token_hash, ...rest } = row
  void customer_token_hash
  const hidePrivate = !access?.privacy.privateOrders
  const hideContacts = !access?.privacy.contacts
  if (!hidePrivate && !hideContacts) return rest
  return {
    ...rest,
    ...(hidePrivate
      ? {
          description: null,
          focus_image_path: null,
          quote_snapshot: null,
          privateRedacted: true
        }
      : {}),
    ...(hideContacts
      ? {
          client_qq: maskContact(rest.client_qq) ?? '',
          client_name: rest.client_name ? '***' : null
        }
      : {})
  }
}

/** 按调用方隐私边界脱敏举报行中的联系方式与取证 IP（fail-closed） */
export function redactReportForAdmin<T extends { contact?: string | null; report_ip?: string | null }>(
  row: T,
  access: AdminAccessContext | undefined
): T {
  if (access?.privacy.contacts) return row
  return {
    ...row,
    contact: maskContact(row.contact),
    report_ip: maskIp(row.report_ip)
  }
}

/** 按调用方隐私边界脱敏管理处置留痕中的操作者 IP 与站长转让 QQ（fail-closed） */
export function redactAdminActionForAdmin<T extends { admin_ip?: string | null; action?: string | null; reason?: string | null }>(
  row: T,
  access: AdminAccessContext | undefined
): T {
  if (access?.privacy.contacts) return row
  return {
    ...row,
    admin_ip: maskIp(row.admin_ip),
    ...(row.action === 'admin_transfer' && typeof row.reason === 'string'
      ? { reason: maskTransferReason(row.reason) ?? row.reason }
      : {})
  }
}

/** 按调用方隐私边界脱敏桌面设备账本中的来源 IP 与设备指纹（fail-closed） */
export function redactDeviceForAdmin<T extends { last_login_ip?: string | null; device_uuid?: string }>(
  row: T,
  access: AdminAccessContext | undefined
): Omit<T, 'device_uuid'> & { device_uuid?: string } {
  if (access?.privacy.contacts) return row
  const { device_uuid, ...rest } = row
  void device_uuid
  return {
    ...rest,
    last_login_ip: maskIp(row.last_login_ip)
  }
}

/** 按调用方隐私边界脱敏管理端留言列表中的取证 IP（fail-closed） */
export function redactGuestbookMessageForAdmin<T extends { ip?: string | null }>(
  row: T,
  access: AdminAccessContext | undefined
): T {
  if (access?.privacy.contacts) return row
  return {
    ...row,
    ip: maskIp(row.ip)
  }
}

const META_CONTACT_KEYS = new Set(['qqNumber', 'qq', 'clientQq', 'client_qq', 'contact', 'email'])

/** 按调用方隐私边界脱敏事件流水中的来源 IP、meta 内联系方式字段与站长转让原因（fail-closed） */
export function redactActivityEventForAdmin<
  T extends { ip?: string | null; action?: string | null; meta?: Record<string, unknown> }
>(row: T, access: AdminAccessContext | undefined): T {
  if (access?.privacy.contacts) return row
  let nextMeta = row.meta
  if (row.meta && typeof row.meta === 'object') {
    const cloned: Record<string, unknown> = { ...row.meta }
    for (const key of Object.keys(cloned)) {
      if (META_CONTACT_KEYS.has(key) && typeof cloned[key] === 'string') {
        cloned[key] = maskContact(cloned[key] as string)
      }
    }
    if (row.action === 'admin_transfer' && typeof cloned.reason === 'string') {
      cloned.reason = maskTransferReason(cloned.reason)
    }
    nextMeta = cloned
  }
  return {
    ...row,
    ip: maskIp(row.ip),
    meta: nextMeta
  }
}
