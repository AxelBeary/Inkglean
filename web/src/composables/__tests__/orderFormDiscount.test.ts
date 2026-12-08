// 折扣码验证竞态回归（2026-12-08 深调 M-3）：
// A 码验证在途时用户把输入改成 B，watch 只清结果不推进序号 → A 的晚到响应仍回写，
// 后续算价把 B 当成已验证、提交门禁（填了码必须有验证结果）也被绕过。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { nextTick, reactive, ref } from 'vue'

const h = vi.hoisted(() => ({ validateDiscount: vi.fn() }))

vi.mock('../../api/index.js', () => ({
  artistPublicApi: { validateDiscount: h.validateDiscount }
}))

import { useOrderFormDiscount } from '../orderFormDiscount'

function makeState() {
  return {
    subdomain: 'alice',
    form: reactive({ discountCode: '' }),
    selectedSizeId: ref<number | null>(null),
    stylePricePreview: ref(null),
    pricingData: ref(null),
    scheduleStyleCalc: vi.fn()
  }
}

describe('useOrderFormDiscount 验证竞态', () => {
  beforeEach(() => h.validateDiscount.mockReset())

  it('验证在途时改码：旧码响应不得回写结果', async () => {
    let resolveA!: (v: unknown) => void
    h.validateDiscount.mockImplementationOnce(() => new Promise(r => { resolveA = r }))
    const state = makeState()
    const d = useOrderFormDiscount(state)

    state.form.discountCode = 'A'
    const inFlight = d.validateDiscountCode()
    state.form.discountCode = 'B'
    await nextTick() // watch(clearDiscount) 执行

    resolveA({ discountType: 'percent', discountValue: 10 })
    await inFlight

    expect(d.discountResult.value).toBeNull()
    expect(d.discountValidating.value).toBe(false)
  })

  it('改码后新验证正常生效（序号推进不误伤后续请求）', async () => {
    h.validateDiscount.mockResolvedValueOnce({ discountType: 'fixed', discountValue: 20 })
    const state = makeState()
    const d = useOrderFormDiscount(state)

    state.form.discountCode = 'B'
    await nextTick() // 真实交互里用户输入后才会点「验证」，watch 已先行清场
    await d.validateDiscountCode()

    expect(d.discountResult.value).toEqual({ discountType: 'fixed', discountValue: 20 })
  })
})
