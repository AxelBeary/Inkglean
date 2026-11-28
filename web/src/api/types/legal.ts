// API 边界 DTO · 法务信息与站方信息（2026-11-29 合规整改 v85；契约见 AGENTS/legal-audit-20261128/施工任务书-v3.md §0.1/§0.3）
// 形状以服务端 features/legal 与 admin site-info 路由为唯一事实源（be-consent 已确认全 camelCase）

/** 前端上报的同意语种（服务端白名单校验，落 consent_locale） */
export type ConsentLocale = 'zh-CN' | 'en'

/**
 * GET /api/legal/info 响应（公开）
 * 站方四字段未填全时为 null —— 前端据此隐藏条款出境章、运营者联系方式行与追踪页地区告知。
 */
export interface LegalInfo {
  agreementVersion: string
  effectiveAt: string
  operatorName: string | null
  contactEmail: string | null
  serverRegion: string | null
  cloudProvider: string | null
}

/** GET /api/legal/version 响应（窄口径，同源同值） */
export interface LegalVersionInfo {
  agreementVersion: string
  effectiveAt: string
}

/** 站方信息四字段（GET/PUT /api/admin/site-info；缺键保持原值，显式 null/'' 表示清空） */
export interface SiteInfo {
  operatorName: string | null
  contactEmail: string | null
  serverRegion: string | null
  cloudProvider: string | null
}

/** PUT /api/admin/site-info 请求体（允许部分字段；长度上限 120） */
export type UpdateSiteInfoRequest = Partial<SiteInfo>
