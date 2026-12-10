// issue #188-11 回归：setDraftState 回填“只写不删”，清不掉的旧尺寸/旧增项/旧手输价会进下一轮保存与提交。
// 生产入口：多标签 storage 同步（ManualOrder.vue onDraftStorage → applyDraft → setDraftState）、
// 初次草稿恢复、“再来一单”预填（applyReorderPrefill 明确传 addonSelections: {} / finalPriceYuan: null）。
// 旧实现只在草稿里有键时覆盖，草稿没有的键原样留着：来稿改成“无尺寸无增项”时，上一份草稿的
// 尺寸、增项开关、用途、手输价都留在组件里，还会被 800ms 防抖保存写回 localStorage。
// 修法：回填前按 reset 口径整体清空（clearSelectionState），再按草稿逐项恢复。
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

const h = vi.hoisted(() => ({
  created: null as Record<string, unknown> | null,
  styleCalc: null as Record<string, unknown> | null
}))

vi.mock('../../../../api/index.js', () => ({
  artistApi: {
    createManualOrder: (data: Record<string, unknown>) => {
      h.created = data
      return Promise.resolve({ id: 1, order_no: 'TEST-001', quote_snapshot: null as string | null })
    },
    updatePrice: () => Promise.resolve({}),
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

// 单画风（生产里最常见的形态）+ 两个档位，档位 111 带 2 个普通增项 + 1 个用途，档位 112 带 1 个普通增项。
// 档位切换让“旧增项键必须消失”可被直接断言。
const MOCK_STYLES = [
  {
    id: 11, name: '厚涂', description: null as string | null, cover_image: null as string | null, sort_order: 1,
    sizes: [
      {
        id: 111, name: '头像', base_price: 100, sort_order: 1,
        image: null as string | null, image_artwork_id: null as number | null,
        artwork_image_path: null as string | null, description: null as string | null,
        work_days: 3, display_status: 'available',
        addons: [
          { id: 501, addon_template_id: null, name: '描线', control_type: 'switch', price_mode: 'fixed', price: 20, unit_label: null, is_enabled: true, category: 'add', max_quantity: null },
          { id: 502, addon_template_id: null, name: '加人', control_type: 'quantity', price_mode: 'fixed', price: 30, unit_label: '位', is_enabled: true, category: 'add', max_quantity: 9 },
          { id: 503, addon_template_id: null, name: '商用', control_type: 'radio', price_mode: 'percent', price: 50, unit_label: null, is_enabled: true, category: 'usage', max_quantity: null }
        ]
      },
      {
        id: 112, name: '全身', base_price: 200, sort_order: 2,
        image: null as string | null, image_artwork_id: null as number | null,
        artwork_image_path: null as string | null, description: null as string | null,
        work_days: 7, display_status: 'available',
        addons: [
          { id: 504, addon_template_id: null, name: '背景', control_type: 'switch', price_mode: 'fixed', price: 40, unit_label: null, is_enabled: true, category: 'add', max_quantity: null }
        ]
      }
    ]
  }
]

interface DraftLite {
  styleId?: number | null
  sizeId?: number | null
  addonSelections?: Record<string, { toggled?: boolean; quantity?: number }> | null
  usageId?: number | null
  rushId?: number | null
  customAddons?: Array<{ name?: string; priceYuan?: number | string | null }> | null
  finalPriceYuan?: number | null
  priceTouched?: boolean | null
}

interface RightVM {
  setDraftState: (s: DraftLite | null | undefined) => void
  getDraftState: () => {
    styleId: number | null
    sizeId: number | null
    addonSelections: Record<string, { toggled: boolean; quantity: number }>
    usageId: number | null
    rushId: number | null
    customAddons: Array<{ name: string; priceYuan: number }>
    finalPriceYuan: number | null
    priceTouched: boolean
  }
}

// 草稿 A：尺寸 111 + 2 条普通增项 + 用途 503 + 1 条自定义增项 + 手输价 200
const DRAFT_A: DraftLite = {
  styleId: 11,
  sizeId: 111,
  addonSelections: { '501': { toggled: true }, '502': { quantity: 2 } },
  usageId: 503,
  rushId: null,
  customAddons: [{ name: 'A 自定义增项', priceYuan: 30 }],
  finalPriceYuan: 200,
  priceTouched: true
}

function mountComp() {
  return mount(ManualOrderRight, {
    props: {
      styles: MOCK_STYLES as never[],
      subdomain: 'alice',
      validateForm: () => Promise.resolve(true)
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

/** 回填一份草稿并等防抖链路（可选算价）跑完 */
async function fill(wrapper: ReturnType<typeof mountComp>, draft: DraftLite, advanceMs = 300) {
  ;(wrapper.vm as unknown as RightVM).setDraftState(draft)
  await flushPromises()
  if (advanceMs > 0) await vi.advanceTimersByTimeAsync(advanceMs)
  await flushPromises()
}

describe('ManualOrderRight 草稿回填清旧状态（#188-11）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    h.created = null
    h.styleCalc = MOCK_STYLE_CALC
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('先填 A（尺寸+2 增项+手输价）再回填 B（无尺寸无增项）→ A 的尺寸/增项/用途/价全部消失，下一轮保存写回 B', async () => {
    const wrapper = mountComp()
    await flushPromises()
    const vm = wrapper.vm as unknown as RightVM

    // ─── A 草稿：组件上必须有尺寸 111、两条增项、用途、自定义增项、手输价 ¥200 ───
    await fill(wrapper, DRAFT_A)
    const a = vm.getDraftState()
    expect(a.sizeId).toBe(111)
    expect(a.priceTouched).toBe(true)
    expect(a.finalPriceYuan).toBe(200)
    expect(a.addonSelections['501']).toEqual({ toggled: true, quantity: 0 })
    expect(a.addonSelections['502']).toEqual({ toggled: false, quantity: 2 })
    expect(a.usageId).toBe(503)
    expect(a.customAddons).toEqual([{ name: 'A 自定义增项', priceYuan: 30 }])
    expect(wrapper.findAll('.style-addon-item')).toHaveLength(2)
    expect(wrapper.find('.mo-submit-btn').text()).toContain('¥200')

    // ─── B 草稿：无尺寸、无增项、无价（他标签页把选择清掉了） ───
    await fill(wrapper, { styleId: 11, sizeId: null, addonSelections: {}, usageId: null, rushId: null, customAddons: [], finalPriceYuan: null, priceTouched: false }, 0)

    // 组件状态不得残留 A（核心断言：旧实现这四处都还在）
    const b = vm.getDraftState()
    expect(b.sizeId).toBeNull()
    expect(b.addonSelections).toEqual({})
    expect(b.usageId).toBeNull()
    expect(b.rushId).toBeNull()
    expect(b.customAddons).toEqual([])
    expect(b.finalPriceYuan).toBeNull()
    expect(b.priceTouched).toBe(false)

    // “下一轮保存写回的是 B”：父组件 saveDraft 直接用 getDraftState 序列化，整份必须等于 B
    expect(b).toEqual({
      styleId: 11,
      sizeId: null,
      addonSelections: {},
      usageId: null,
      rushId: null,
      customAddons: [],
      finalPriceYuan: null,
      priceTouched: false
    })

    // DOM 同步：无选中尺寸卡、增项列表消失、自定义增项清空、提交按钮不再显示旧价
    expect(wrapper.findAll('.tier-card--active')).toHaveLength(0)
    expect(wrapper.findAll('.style-addon-item')).toHaveLength(0)
    expect(wrapper.findAll('.custom-addon-item')).toHaveLength(0)
    expect(wrapper.find('.mo-submit-btn').text()).not.toContain('¥')

    wrapper.unmount()
  })

  it('回填另一档位（112 + 自家增项）→ 只保留草稿里的增项，111 的旧增项键与用途全清', async () => {
    const wrapper = mountComp()
    await flushPromises()
    const vm = wrapper.vm as unknown as RightVM

    await fill(wrapper, DRAFT_A)

    await fill(wrapper, {
      styleId: 11,
      sizeId: 112,
      addonSelections: { '504': { toggled: true } },
      usageId: null,
      rushId: null,
      customAddons: [],
      finalPriceYuan: null,
      priceTouched: false
    })

    const st = vm.getDraftState()
    expect(st.sizeId).toBe(112)
    expect(Object.keys(st.addonSelections)).toEqual(['504'])
    expect(st.addonSelections['504'].toggled).toBe(true)
    expect(st).not.toHaveProperty('addonSelections.501')
    expect(st.usageId).toBeNull()
    // 手输价随之作废：脏标记清零后价回归计算价（100），不是 A 的手输价 200
    expect(st.priceTouched).toBe(false)
    expect(st.finalPriceYuan).toBe(100)

    wrapper.unmount()
  })
})
