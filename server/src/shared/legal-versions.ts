/**
 * 法律文本版本号 —— 全仓唯一事实源（服务端）
 *
 * 合规整改（AGENTS/legal-audit-20261128）契约 §0.2：
 * - 前端不得再用 i18n 里的 updated 日期当版本号（文案改了但版本号没跟，是真实风险）；
 * - 版本只在这里改一处，`/api/legal/info` 下发，落库用服务端常量；
 * - 客户端传来的 `agreementVersionDisplayed` 只用于漂移检测（≠ 本常量 → 409 LEGAL_UPDATED），
 *   **不落库**——否则等于允许客户端自证版本。
 *
 * 升版节奏：改条款文本的同一提交改这两个常量；旧版本号仍是历史证据（订单行里的快照）。
 */
export const AGREEMENT_VERSION = '2026-11-29'

/** 条款生效日（YYYY-MM-DD）；与 AGREEMENT_VERSION 同日发布 */
export const AGREEMENT_EFFECTIVE_AT = '2026-11-29'

/**
 * 同意文案语种白名单（落 consent_locale）
 * 只放真正上线的语种：前端传什么都存，等于这列没有证据价值。
 */
export const CONSENT_LOCALES = ['zh-CN', 'en'] as const

export type ConsentLocale = (typeof CONSENT_LOCALES)[number]

/** 是否为白名单内的语种（类型守卫，供路由/service 写库前校验） */
export function isConsentLocale(value: unknown): value is ConsentLocale {
  return typeof value === 'string' && (CONSENT_LOCALES as readonly string[]).includes(value)
}
