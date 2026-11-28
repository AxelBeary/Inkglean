import { AGREEMENT_EFFECTIVE_AT, AGREEMENT_VERSION } from '../../shared/legal-versions.js'
import { getSiteInfo } from './site-info.service.js'
import type { FastifyInstance } from 'fastify'

// ============================================
// 公开法律信息（合规整改 legal-audit-20261128 · 契约 §0.1/§0.2）
// 版本常量是唯一事实源（服务端）；前端不再用 i18n 的 updated 日期当版本号。
// 站方信息四键未填全时一律 null —— 前端据此隐藏「信息出境」章节与运营者联系方式行。
// 管理端读写在 admin-system.routes.ts（requireAdmin），不在这里。
// ============================================

export default async function legalRoutes(fastify: FastifyInstance) {
  /**
   * GET /api/legal/info
   * 公开：条款版本 + 生效日 + 站方信息（缺键为 null）
   */
  fastify.get('/api/legal/info', async () => ({
    agreementVersion: AGREEMENT_VERSION,
    effectiveAt: AGREEMENT_EFFECTIVE_AT,
    ...getSiteInfo()
  }))

  /**
   * GET /api/legal/version
   * 公开：只要版本号/生效日的窄口径（裁决书 §4.4），与 /api/legal/info 同源同值
   */
  fastify.get('/api/legal/version', async () => ({
    agreementVersion: AGREEMENT_VERSION,
    effectiveAt: AGREEMENT_EFFECTIVE_AT
  }))
}
