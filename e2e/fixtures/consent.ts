/**
 * 合规整改（legal-audit-20261128 · 契约 §0.3/§0.4）：e2e 直连下单 / 邀请入驻必须携带的同意声明
 *
 * 为什么集中一处：版本号只有一个事实源（server/src/shared/legal-versions.ts），e2e 是独立 TS 工程
 * （root tsconfig，不 import server 源码），所以这里保留一份副本；**升版时两边同批改**。
 * 版本不匹配时服务端返回 409 LEGAL_UPDATED，e2e 会立刻红——这正是漂移检测该有的效果。
 */
export const AGREEMENT_VERSION_FOR_E2E = '2026-11-29'

export const CONSENT_PAYLOAD = {
  agreementVersionDisplayed: AGREEMENT_VERSION_FOR_E2E,
  // 条款 + 18 岁同意：服务端严格判字面 true，缺失 → 400 TERMS_NOT_AGREED。
  // 集中在这里补一处，全部 e2e 下单/入驻用例自动跟上。
  termsAgreed: true,
  crossBorderAgreed: true,
  consentLocale: 'zh-CN'
} as const
