// issue #188-10 回归：长 quote_snapshot 让改价恒 400，手输价永远落不了库。
// 根因：手动录单把手输价补写成 POST create 后的 updatePrice，同时把**建单响应里的 quote_snapshot
// 原样回传**；该快照由服务端按增项拼串生成（buildStyleQuoteSnapshot 无长度上限，20 条长名增项
// 即 >500 字符），而 PUT /api/artist/orders/:id/price 的 body schema 对该字段 maxLength: 500，
// 超长在进 handler 之前就 400 —— 且部分完成重试会拿同一条超长快照再撞一次，等于“恒 400”。
// 修法：改价不再回传 quoteSnapshot（服务端 UPDATE 是 COALESCE(?, quote_snapshot)，缺省保留原值）。
// 本用例断言：请求体不含该字段、快照对象未被清空/截断、提交走到成功而非部分完成。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { ElInputNumber } from 'element-plus'
import ElementPlus from 'element-plus'

// happy-dom 无 ResizeObserver，Element Plus 内部可能用到
if (!window.ResizeObserver) {
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
}

vi.mock('vue-i18n', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) })
  }
})

// 建单响应里的快照长度：600 > PUT /price schema 的 500 上限（历史缺陷的触发条件）
const LONG_SNAPSHOT = '长'.repeat(600)
const PAYLOAD_LIMIT = 500

const h = vi.hoisted(() => ({
  created: null as Record<string, unknown> | null,
  updatedPrice: null as Record<string, unknown> | null,
  updatePriceCalls: 0,
  orderSnapshot: null as string | null,
  styleCalc: null as Record<string, unknown> | null
}))

vi.mock('../../../../api/index.js', () => ({
  artistApi: {
    createManualOrder: (data: Record<string, unknown>) => {
      h.created = data
      // 建单响应原样带回服务端生成的快照（可能很长）
      return Promise.resolve({ id: 1, order_no: 'TEST-001', quote_snapshot: h.orderSnapshot })
    },
    updatePrice: (id: number, data: Record<string, unknown>) => {
      h.updatePriceCalls += 1
      h.updatedPrice = { id, ...data }
      return Promise.resolve({})
    },
    addExtraItem: () => Promise.resolve({}),
    updateDeadline: () => Promise.resolve({}),
    updateStartDate: () => Promise.resolve({}),
    advanceStage: () => Promise.resolve({}),
    updateStatus: () => Promise.resolve({}),
    addNote: () => Promise.resolve({})
  },
  artistPublicApi: {
    calculateStylePrice: () => Promise.resolve(h.styleCalc)
  }
}))

import ManualOrderRight from '../ManualOrderRight.vue'

const MOCK_STYLE_CALC = {
  styleName: '厚涂', sizeName: '头像', baseCents: 10000,
  fixedAddonItems: [] as unknown[], percentAddonItems: [] as unknown[],
  subtotalCents: 10000, usage: null, rush: null,
  afterMultipliersCents: 10000, discount: null, totalCents: 10000
}

const MOCK_STYLES = [
  {
    id: 11, name: '厚涂', description: null as string | null, cover_image: null as string | null, sort_order: 1,
    sizes: [
      {
        id: 111, name: '头像', base_price: 100, sort_order: 1,
        image: null as string | null, image_artwork_id: null as number | null,
        artwork_image_path: null as string | null, description: null as string | null,
        work_days: 3, display_status: 'available', addons: [] as unknown[]
      }
    ]
  }
]

function resetState() {
  h.created = null
  h.updatedPrice = null
  h.updatePriceCalls = 0
  h.orderSnapshot = null
  h.styleCalc = MOCK_STYLE_CALC
}

function mountComp() {
  return mount(ManualOrderRight, {
    props: {
      styles: MOCK_STYLES as never[],
      subdomain: 'alice',
      validateForm: () => Promise.resolve(true),
      clientQq: '123456789'
    },
    global: {
      plugins: [ElementPlus],
      mocks: { $t: (key: string) => key },
      stubs: {
        'el-tooltip': { template: '<span><slot /></span>' },
        'el-icon': { template: '<span><slot /></span>' },
        transition: { template: '<div><slot /></div>' }
      }
    }
  })
}

/** 选尺寸 → 等防抖算价完成 → 手输最终价 → 提交 */
async function submitWithManualPrice(wrapper: ReturnType<typeof mountComp>, priceYuan: number) {
  await wrapper.find('.tier-card').trigger('click')
  await vi.advanceTimersByTimeAsync(300)
  await flushPromises()

  const priceComp = wrapper.find('.mo-final-row').findComponent(ElInputNumber)
  await priceComp.vm.$emit('update:modelValue', priceYuan)
  await flushPromises()

  await wrapper.find('.mo-submit-btn').trigger('click')
  await flushPromises()
}

describe('ManualOrderRight 改价载荷（#188-10 长快照）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetState()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('建单响应快照 600 字时：改价请求体不含 quoteSnapshot，快照未被清空/截断，且不算部分完成', async () => {
    h.orderSnapshot = LONG_SNAPSHOT
    const wrapper = mountComp()
    await flushPromises()

    await submitWithManualPrice(wrapper, 200)

    // 改价确实发生，且只写价
    expect(h.updatePriceCalls).toBe(1)
    expect(h.updatedPrice).not.toBeNull()
    expect(h.updatedPrice!.id).toBe(1)
    expect(h.updatedPrice!.finalPriceCents).toBe(20000)
    // 核心断言：不再回传 quoteSnapshot（旧实现回传 600 字 → PUT /price 恒 400）
    expect(h.updatedPrice).not.toHaveProperty('quoteSnapshot')
    expect(Object.keys(h.updatedPrice!).sort()).toEqual(['finalPriceCents', 'id'])
    expect(JSON.stringify(h.updatedPrice)).not.toContain(LONG_SNAPSHOT)
    expect(JSON.stringify(h.updatedPrice).length).toBeLessThan(PAYLOAD_LIMIT)

    // 改价成功 = 走到 submit-success，不是“部分完成/重试”那条路（旧实现 400 会一直卡在这里）
    expect(wrapper.emitted('submit-partial')).toBeUndefined()
    const success = wrapper.emitted('submit-success')
    expect(success).toHaveLength(1)
    // 快照未被清空/截断：成功事件带回的订单仍持有原始 600 字快照
    const order = (success![0][0] as { order: { quote_snapshot: string | null } }).order
    expect(order.quote_snapshot).toBe(LONG_SNAPSHOT)
    expect(order.quote_snapshot!.length).toBe(600)

    // 新建单路径不被打坏：create 载荷仍带尺寸、不带快照
    expect(h.created).not.toBeNull()
    expect(h.created!.styleSizeId).toBe(111)
    expect(h.created).not.toHaveProperty('quote_snapshot')

    wrapper.unmount()
  })

  it('快照为 null 时同样不回传该字段（请求形状恒定，不随快照有无抖动）', async () => {
    h.orderSnapshot = null
    const wrapper = mountComp()
    await flushPromises()

    await submitWithManualPrice(wrapper, 88)

    expect(h.updatePriceCalls).toBe(1)
    expect(h.updatedPrice!.finalPriceCents).toBe(8800)
    expect(h.updatedPrice).not.toHaveProperty('quoteSnapshot')
    expect(wrapper.emitted('submit-partial')).toBeUndefined()
    expect(wrapper.emitted('submit-success')).toHaveLength(1)

    wrapper.unmount()
  })
})
