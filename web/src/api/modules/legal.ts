// 端点方法 · 法务信息与站方信息（2026-11-29 合规整改 v85）
// 公开读：GET /api/legal/info（版本号 + 站方四字段）；管理端写：GET/PUT /api/admin/site-info
// 版本号唯一事实源在服务端（server/src/shared/legal-versions.ts），前端不再用 i18n 的 updated 充当版本。

import { getJson, putJson } from './http'
import type { LegalInfo, LegalVersionInfo, SiteInfo, UpdateSiteInfoRequest } from '../types'

// ─── 公开法务信息 ───
export const legalApi = {
  /** 版本号 + 站方信息（运营者/邮箱/地区/云商，未填为 null） */
  getInfo: (): Promise<LegalInfo> => getJson('/legal/info'),
  /** 窄口径版本（LegalDoc 等只需版本号的场景） */
  getVersion: (): Promise<LegalVersionInfo> => getJson('/legal/version')
}

// ─── 管理端站方信息 ───
export const adminSiteInfoApi = {
  get: (): Promise<SiteInfo> => getJson('/admin/site-info'),
  /** 部分字段更新：缺省键保持原值，显式 null/'' 清空；服务端 VALIDATION 时 detail 带 field/message */
  update: (data: UpdateSiteInfoRequest): Promise<SiteInfo> => putJson('/admin/site-info', data)
}
