import { AppError, E } from '../../shared/errors.js'
import { AGREEMENT_VERSION, isConsentLocale, type ConsentLocale } from '../../shared/legal-versions.js'

// ============================================
// 同意语义校验（合规整改 legal-audit-20261128 · 契约 §0.3 / 裁决书 §4.4）
// 下单与邀请入驻共用；**调用点必须在 withIdempotency 之前**
//（幂等命中直接回放旧响应，校验写在 exec 里会被缓存路径整段跳过——工程官 §1.4）。
// ============================================

/** 客户端提交的同意声明（raw，来自 request.body） */
export interface ConsentDeclaration {
  agreementVersionDisplayed?: unknown
  /** 服务条款 + 已满 18 周岁（第 1 步那一个勾）——缺它就没有「同意」这件事发生过 */
  termsAgreed?: unknown
  crossBorderAgreed?: unknown
  consentLocale?: unknown
}

/** 服务端确认后可落库的同意记录（时间不在这里——由 INSERT 的 CURRENT_TIMESTAMP 写） */
export interface ConsentRecord {
  agreementVersion: string
  consentLocale: ConsentLocale
}

/**
 * 校验客户端同意声明，返回可落库的同意记录；不合法直接抛业务错误。
 *
 * 错误语义（前端按码映射，勿把字段名直接怼给用户）：
 * - 版本漂移 → 409 LEGAL_UPDATED（「服务条款已更新，请刷新后重新确认」）。
 *   先查版本：已开的老标签页同时缺两字段时应提示刷新，而不是提示勾选。
 * - `termsAgreed !== true` → 400 TERMS_NOT_AGREED。
 *   ⚠️ 这一条是本文件最要紧的：没有它，服务端会照写 agreement_version + agreed_at，
 *   等于**伪造一份用户从未做出过的同意记录**（PR #126 审计 BLOCKER-1 实测：
 *   不带任何条款字段直连 POST /api/orders → 200 + 落库「已同意」）。
 *   同样严格布尔，理由同 crossBorderAgreed。
 * - `crossBorderAgreed !== true` → 400 CROSS_BORDER_NOT_AGREED。
 *   严格布尔：只认字面 true。`'true'` / `1` / `'1'` 一律拒——全局 ajv 开了 coerceTypes，
 *   所以路由 schema 里这个字段**不声明 type**，由这里逐字节判定；
 *   同意是证据，不接受「能转成真值」的近似。
 * - `consentLocale` 不在白名单 → 400 VALIDATION（契约：zh-CN | en）。
 */
export function assertConsent(input: ConsentDeclaration): ConsentRecord {
  if (input.agreementVersionDisplayed !== AGREEMENT_VERSION) {
    throw new AppError(E.LEGAL_UPDATED, 409, { agreementVersion: AGREEMENT_VERSION })
  }
  if (input.termsAgreed !== true) {
    throw new AppError(E.TERMS_NOT_AGREED, 400)
  }
  if (input.crossBorderAgreed !== true) {
    throw new AppError(E.CROSS_BORDER_NOT_AGREED, 400)
  }
  if (!isConsentLocale(input.consentLocale)) {
    throw new AppError(E.VALIDATION, 400, { field: 'consentLocale' })
  }
  return { agreementVersion: AGREEMENT_VERSION, consentLocale: input.consentLocale }
}
