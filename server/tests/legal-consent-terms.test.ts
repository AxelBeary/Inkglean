import '../src/db/init.js'
import { describe, it, expect } from 'vitest'
import { assertConsent } from '../src/features/legal/consent.js'
import { AGREEMENT_VERSION } from '../src/shared/legal-versions.js'

/**
 * PR #126 审计 BLOCKER-1 的路径级回归。
 *
 * 缺陷实录（D:/inkglean-review/reports/pr126.md）：原 assertConsent 只校验
 * agreementVersionDisplayed + crossBorderAgreed + consentLocale，**没有 termsAgreed**。
 * 而 order-create 在 consent 非空时无条件写 agreement_version / agreed_at / cross_border_agreed_at。
 * 净效果：不带任何「服务条款/18 岁」声明直连 POST /api/orders → 200 + 落库一条
 * 「已同意服务条款」记录，而用户从未同意过 —— 平台自己造的伪证。
 *
 * 为什么必须有这组用例：原 1514 个前端用例、2434 个后端用例全绿，没有一条守
 * 「同意必须是用户主动做出的动作」这第零步。变异实测（审计报告 W1/W2/W4/W5）
 * 把 termsAgreed 默认值改成 true、或把校验器掏空，全部存活。
 */
describe('assertConsent: 条款同意（termsAgreed）是硬门禁', () => {
  const base = {
    agreementVersionDisplayed: AGREEMENT_VERSION,
    consentLocale: 'zh-CN' as const,
    crossBorderAgreed: true,
  }

  it('TC-CONSENT-T01 缺 termsAgreed → 400 TERMS_NOT_AGREED（不得落库任何同意证据）', () => {
    expect(() => assertConsent({ ...base })).toThrowError(/TERMS_NOT_AGREED|请先阅读并同意服务条款/)
    try { assertConsent({ ...base }) } catch (e) {
      expect((e as { code?: string }).code).toBe('TERMS_NOT_AGREED')
      expect((e as { status?: number }).status ?? 400).toBe(400)
    }
  })

  it('TC-CONSENT-T02 termsAgreed=false → 400（勾了又取消也算未同意）', () => {
    expect(() => assertConsent({ ...base, termsAgreed: false })).toThrow()
  })

  it('TC-CONSENT-T03 termsAgreed 非字面 true（"true" / 1 / "1"）一律拒——同意是证据，不接受近似真值', () => {
    for (const bad of ['true', 1, '1', {}, []]) {
      expect(() => assertConsent({ ...base, termsAgreed: bad }), `值 ${JSON.stringify(bad)} 必须被拒`).toThrow()
    }
  })

  it('TC-CONSENT-T04 termsAgreed === true 且其余齐备 → 放行，返回可落库记录', () => {
    const r = assertConsent({ ...base, termsAgreed: true })
    expect(r.agreementVersion).toBe(AGREEMENT_VERSION)
    expect(r.consentLocale).toBe('zh-CN')
  })

  it('TC-CONSENT-T05 版本漂移优先于条款未同意（老标签页应先提示刷新，不是先提示勾选）', () => {
    expect(() => assertConsent({ ...base, agreementVersionDisplayed: '1999-01-01' })).toThrowError(/LEGAL_UPDATED|服务条款已更新/)
  })
})
