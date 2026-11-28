import db from '../../db/connection.js'
import { AppError, E } from '../../shared/errors.js'
import { sanitizeStoredText } from '../../shared/sanitize.js'

// ============================================
// 站方信息（合规整改 legal-audit-20261128 · 契约 §0.1）
// 存储：复用既有 platform_config 键值表四键（不建新表、不加列）：
//   operator_name   运营者名称（如：拾绘 · 个人运营）
//   contact_email   对外联系邮箱
//   server_region   服务器国家/地区（如：美国）
//   cloud_provider  云服务商（如：Hetzner / AWS us-east-1）
// 语义：缺键/空串一律对外返回 null（前端据此隐藏「信息出境」章节与运营者联系方式行，
// 后台显示「合规信息未填写」）——不用占位假值，未填就是未填。
// 安全：与平台公告同口径，入库前 sanitizeStoredText、读路径再消毒一次（兜底脏数据）。
// ============================================

/** 单字段长度上限（契约 §0.1：PUT 校验邮箱格式、长度上限 120） */
export const SITE_INFO_MAX_LENGTH = 120

/** 对外字段 → platform_config 键 */
const SITE_INFO_KEYS = {
  operatorName: 'operator_name',
  contactEmail: 'contact_email',
  serverRegion: 'server_region',
  cloudProvider: 'cloud_provider'
} as const

export type SiteInfoField = keyof typeof SITE_INFO_KEYS

export interface SiteInfo {
  operatorName: string | null
  contactEmail: string | null
  serverRegion: string | null
  cloudProvider: string | null
}

/** PUT 入参：字段缺省 = 保持原值；显式 null/空串 = 清空（前端表单四个框总是全量提交） */
export type SiteInfoPatch = Partial<Record<SiteInfoField, string | null>>

function readValue(key: string): string | null {
  const row = db.prepare('SELECT value FROM platform_config WHERE key = ?').get(key) as { value: string } | undefined
  const raw = row?.value
  if (!raw || !raw.trim()) return null
  // 读路径二次消毒（纵深防御：防越权直写/历史脏数据带出可脚本内容）
  const value = sanitizeStoredText(raw).trim()
  return value ? value : null
}

/** 读取站方信息（缺键/空串 → null，绝不返回占位文案） */
export function getSiteInfo(): SiteInfo {
  return {
    operatorName: readValue(SITE_INFO_KEYS.operatorName),
    contactEmail: readValue(SITE_INFO_KEYS.contactEmail),
    serverRegion: readValue(SITE_INFO_KEYS.serverRegion),
    cloudProvider: readValue(SITE_INFO_KEYS.cloudProvider)
  }
}

/** 四键是否齐全（后台「合规信息未填写」提示与测试断言共用；不作为对外字段） */
export function isSiteInfoComplete(info: SiteInfo = getSiteInfo()): boolean {
  return Boolean(info.operatorName && info.contactEmail && info.serverRegion && info.cloudProvider)
}

/** 邮箱格式：宽松但要求 local@domain.tld（不引 ajv-formats，全仓 schema 零 format 使用） */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

function normalizeField(field: SiteInfoField, raw: string | null | undefined): string {
  if (raw == null) return ''
  if (typeof raw !== 'string') {
    throw new AppError(E.VALIDATION, 400, { field, message: '字段必须是字符串或 null' })
  }
  const value = sanitizeStoredText(raw).trim()
  if (value.length > SITE_INFO_MAX_LENGTH) {
    throw new AppError(E.VALIDATION, 400, {
      field,
      maxLength: SITE_INFO_MAX_LENGTH,
      message: `「${field}」超长（上限 ${SITE_INFO_MAX_LENGTH} 字）`
    })
  }
  if (field === 'contactEmail' && value && !EMAIL_PATTERN.test(value)) {
    throw new AppError(E.VALIDATION, 400, { field, message: '联系邮箱格式不正确' })
  }
  return value
}

/** upsert 单键（platform_config key 主键；REPLACE 会先删后插，不用） */
function upsert(key: string, value: string): void {
  db.prepare(`
    INSERT INTO platform_config (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, value)
}

/**
 * 保存站方信息（管理端）
 * 只写请求里出现的键——缺省 ≠ 清空（避免后台只改一格时把其余三格抹掉；
 * 前端表单四格总是全量提交，清空即传空串）。返回保存后的完整四键视图。
 */
export function saveSiteInfo(patch: SiteInfoPatch): SiteInfo {
  const writes: Array<{ key: string; value: string }> = []
  for (const field of Object.keys(SITE_INFO_KEYS) as SiteInfoField[]) {
    if (!(field in patch)) continue
    writes.push({ key: SITE_INFO_KEYS[field], value: normalizeField(field, patch[field]) })
  }
  if (writes.length > 0) {
    db.transaction(() => {
      for (const { key, value } of writes) upsert(key, value)
    })()
  }
  return getSiteInfo()
}
