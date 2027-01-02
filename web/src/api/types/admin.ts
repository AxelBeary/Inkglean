// API 边界 DTO · 管理员后台（F-09 自 web/src/api/types.ts 按域纯搬移拆分，原段落文字一字未改）
// 形状以后端 routes/service 代码为唯一事实源；本文件经 api/types.ts（barrel）再导出，下游 import 路径不变

import type { AdminRole, PublicArtistDTO } from './auth'
import type { PagedResult } from './common'

// ─── 管理员（admin.routes.ts / admin.service.ts） ───

/** GET /admin/artists 行（publicArtistDTO + isAdmin + adminRole + 登录留痕字段）
 * last_login_at/last_login_ip 被 DTO 默认剔除，仅管理端接口显式重新附带（登录留痕批 v72） */
export type AdminArtistItem = PublicArtistDTO & {
  isAdmin: boolean
  adminRole?: AdminRole | null
  last_login_at: string | null
  last_login_ip: string | null
  /** v76 内容级下架：非空 = 主页被平台下架；reason 仅管理端接口显式重附 */
  home_takedown_at: string | null
  home_takedown_reason: string | null
}

export interface AdminDeliveryFile {
  id: number
  fileName: string | null
  fileSize: number | null
  downloadLocked: boolean
}

export interface AdminDeliveryLookupResult {
  orderNo: string
  deliverables: AdminDeliveryFile[]
}

export interface AdminDeliveryReissueResult {
  url: string
  expiresInSeconds: number
}

export interface DeleteArtistResult {
  success: boolean
  message: string
}

/** GET /admin/artists/deleted 行（0817：已移除画师清单，软删兜底可恢复） */
export interface DeletedArtistItem {
  id: number
  name: string
  subdomain: string
  qqNumber: string
  isBanned: boolean
  deletedAt: string
}

/** POST /admin/artists/:id/restore 响应 */
export interface RestoreArtistResult {
  success: boolean
  message: string
}

/** GET /admin/system/version 响应（0818 拍板方案 A：更新检查只读面板） */
export interface SystemVersionResult {
  current: { version: string; commit: string; deployedAt: string | null }
  latest: { ok: boolean; sha: string | null; date: string | null }
  /** true=已是最新；false=有新提交；null=无法对比（本地 commit 未知或 GitHub 拉取失败） */
  upToDate: boolean | null
  repoUrl: string
}

/** GET /admin/stats 响应 */
export interface GlobalStats {
  artistCount: number
  orderCount: number
  activeOrders: number
}

/** POST /admin/artists/:id/totp/bind-init 响应 */
export interface TotpBindInitResult {
  qrDataUrl: string
  otpauthUri: string
  _dev_secret?: string
}

export interface TotpActionResult {
  success: boolean
  message: string
}

/** POST /admin/transfer 响应 */
export interface TransferAdminResult {
  success: boolean
  newAdminName: string
  newAdminQq: string
}

/** 回收站条目 */
export interface RecycleBinItem {
  fileName: string
  originalPath: string
  size: number
  movedAt: string
}

export type RecycleBinResult = PagedResult<RecycleBinItem>

/** DELETE /admin/recycle-bin 响应 */
export interface EmptyRecycleBinResult {
  success: boolean
  deleted: number
}

/** GET /admin/artists/:id/pricing-overview 行（SPEC-PRICE-2 只读概览） */
export interface ArtistPricingOverviewItem {
  id: number
  name: string
  is_active: number
  sizes: Array<{ id: number; name: string; base_price: number; display_status: string }>
}

/** 单项自检结果（health.service.ts） */
export interface HealthCheckItem {
  id: string
  name: string
  status: string
  summary: string
  detail: Record<string, unknown>
}

export type BusinessProbeId = 'showcase' | 'order' | 'track' | 'upload' | 'delivery'
export type BusinessProbeStatus = 'operational' | 'degraded' | 'outage' | 'disabled'
export type OverallServiceStatus = 'operational' | 'degraded' | 'outage'

export interface BusinessProbeItem {
  id: BusinessProbeId
  status: BusinessProbeStatus
  latencyMs: number
  checkedAt: string
  source: 'in-app-probe'
  detail?: Record<string, unknown>
}

export interface PublicStatusSnapshot {
  status: OverallServiceStatus
  checkedAt: string
  source: 'in-app-probe'
  services: Array<{ id: BusinessProbeId; status: BusinessProbeStatus; latencyMs: number }>
}

/** GET /admin/health 响应 */
export interface HealthResult {
  checks: HealthCheckItem[]
  businessProbes?: BusinessProbeItem[]
  timestamp: string
}

/** POST /admin/artists 请求体 */
export interface CreateArtistRequest {
  qqNumber: string
  name: string
  subdomain: string
  bio?: string | null
  artistCode?: string | null
}

/** POST /admin/transfer 请求体 */
export interface TransferAdminRequest {
  newQq: string
  currentCode: string
  newCode: string
}
// ─── 门户展示位（v88，编辑精选 + 管理员手工排序） ───

/** GET /admin/showcase 的 selected / candidates 行（后端 showcase.service.ShowcaseAdminItem） */
export interface ShowcaseAdminItem {
  id: number
  name: string
  subdomain: string
  avatar: string | null
  status: string
  /** 已封禁：选了也不会出现在公开端 */
  is_banned: boolean
  /** 主页对客户不可见（画师隐身 ∪ 平台下架）：同上 */
  hidden: boolean
  /** 开业就绪（作品 + 启用画风尺寸齐备）：未就绪的在首页会被 readyIds 过滤掉 */
  ready: boolean
  /** 仅 selected 有：当前排序位（0 起）；candidates 恒为 null */
  rank: number | null
}

/** GET /admin/showcase 响应 */
export interface ShowcaseAdminResult {
  selected: ShowcaseAdminItem[]
  candidates: ShowcaseAdminItem[]
}

/** PUT /admin/showcase 响应（整体覆盖写后回显落库的次序） */
export interface SaveShowcaseResult {
  success: boolean
  count: number
  items: number[]
}

/** REQ-045 Wave 8（T16）：多管理员角色与隐私边界 DTO */
export interface AdminRoleDefinition {
  role: import('./auth').AdminRole
  assignable: boolean
  permissions: import('./auth').AdminPermission[]
  defaultPrivacy: import('./auth').AdminPrivacyScopes
}

export interface AdminRoleMember {
  artistId: number
  name: string
  subdomain: string
  role: import('./auth').AdminRole
  isSiteOwner: boolean
  accountStatus?: 'deleted' | 'banned'
  privacy: import('./auth').AdminPrivacyScopes
  note: string | null
  grantedBy: number | null
  updatedAt: string | null
}

export interface AdminRoleCandidate {
  artistId: number
  name: string
  subdomain: string
}

export interface AdminRolesSnapshot {
  roles: AdminRoleDefinition[]
  owner: AdminRoleMember | null
  members: AdminRoleMember[]
  candidates: AdminRoleCandidate[]
}

export interface UpsertAdminRolePayload {
  role: import('./auth').AssignableAdminRole
  privacy?: Partial<import('./auth').AdminPrivacyScopes>
  note?: string | null
}
