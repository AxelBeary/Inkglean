// I05 (REQ-045 T07) 集成回归：高级报价折叠摘要与计价/提交零漂移
// 覆盖：默认展开（保既有 stylemode 交互）→ 勾高级项 → 折叠摘要一致且编辑区隐藏 → 再展开选择保留 →
//       折叠不触碰计价引擎（算价调用载荷与提交载荷与展开态 100% 一致）
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { ElSwitch } from 'element-plus'
import ElementPlus from 'element-plus'

// happy-dom 无 ResizeObserver，Element Plus 内部可能用到，补齐
if (!window.ResizeObserver) {
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
}

// ─── Mocks（vi.mock 自动提升；脚手架与 ManualOrder.stylemode.test.ts 同源） ───
vi.mock('vue-router', () => ({
  useRoute: () => ({ params: {}, query: {} })
}))

vi.mock('vue-i18n', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) })
  }
})

const h = vi.hoisted(() => ({
  profile: null as { subdomain: string } | null,
  styles: [] as unknown[],
  pricing: null as Record<string, unknown> | null,
  styleCalc: null as Record<string, unknown> | null,
  styleCalcCalls: vi.fn(),
  created: null as Record<string, unknown> | null,
  extraItems: [] as { id: number; data: { name: string; priceCents: number } }[]
}))

vi.mock('../../../api/modules/manual-pricing', () => ({
  manualPricingApi: {
    getPricing: () => Promise.resolve(h.pricing),
    getStyles: () => Promise.resolve(h.styles),
    calculateStylePrice: h.styleCalcCalls
  }
}))

vi.mock('../../../api/index.js', () => ({
  artistApi: {
    getProfile: () => Promise.resolve(h.profile),
    getWorkflow: () => Promise.resolve({ stages: [] }),
    getOrders: () => Promise.resolve({ items: [] }),
    createManualOrder: (data: Record<string, unknown>) => { h.created = data; return Promise.resolve({ id: 1, order_no: 'TEST-001', quote_snapshot: null as string | null }) },
    updatePrice: () => Promise.resolve({}),
    addExtraItem: (id: number, data: { name: string; priceCents: number }) => { h.extraItems.push({ id, data }); return Promise.resolve({}) },
    updateDeadline: () => Promise.resolve({}),
    updateStartDate: () => Promise.resolve({}),
    advanceStage: () => Promise.resolve({}),
    updateStatus: () => Promise.resolve({}),
    addNote: () => Promise.resolve({})
  },
  uploadApi: { reference: () => Promise.resolve({ filePath: 'references/test.png', url: '/uploads/references/test.png' }) }
}))

vi.mock('../../../components/ArtistLayout.vue', () => ({
  default: { name: 'ArtistLayout', template: '<div><slot /></div>' }
}))
vi.mock('../../../composables/usePasteUpload.js', async () => {
  const { ref } = await import('vue')
  return {
    usePasteUpload: () => ({ pasteError: ref(null) })
  }
})
vi.mock('../../../composables/useDropGuard.js', () => ({
  useDropGuard: () => ({
    guardDragEnter: () => true,
    guardDragOver: () => true,
    guardDrop: () => true
  })
}))

import ManualOrder from '../ManualOrder.vue'

// ─── 测试数据（与 stylemode 测试同口径：switch 增项 + 用途 chip） ───
const ADDON_SWITCH = { id: 1112, addon_template_id: 92, name: '换装', control_type: 'switch', price_mode: 'fixed', price: 40, unit_label: null as string | null, category: 'add', max_quantity: null as number | null, is_enabled: true }
const ADDON_USAGE = { id: 1113, addon_template_id: 93, name: '商用', control_type: 'switch', price_mode: 'percent', price: 50, unit_label: null as string | null, category: 'usage', max_quantity: null as number | null, is_enabled: true }

const MOCK_STYLES = [
  {
    id: 11, name: '厚涂', description: null as string | null, cover_image: null as string | null, sort_order: 1,
    sizes: [
      { id: 111, name: '头像', base_price: 80, sort_order: 1, image: null as string | null, image_artwork_id: null as number | null, artwork_image_path: null as string | null, description: null as string | null, work_days: 3, display_status: 'available', addons: [ADDON_SWITCH, ADDON_USAGE] }
    ]
  }
]

const MOCK_STYLE_CALC = {
  styleName: '厚涂', sizeName: '头像', baseCents: 8000,
  fixedAddonItems: [{ name: '换装', quantity: 1, unitCents: 4000, amountCents: 4000, source: 'add' }] as unknown[],
  percentAddonItems: [{ name: '商用', percent: 50, amountCents: 4000, source: 'usage' }] as unknown[],
  subtotalCents: 12000, usage: '商用', rush: null as string | null,
  afterMultipliersCents: 18000, discount: null as string | null, totalCents: 18000
}

function setupState() {
  h.profile = { subdomain: 'alice' }
  h.styles = MOCK_STYLES
  h.pricing = { styles: [] as unknown[], installments: [] as unknown[], discountEnabled: false }
  h.styleCalc = MOCK_STYLE_CALC
  h.styleCalcCalls.mockReset().mockResolvedValue(h.styleCalc)
  h.created = null
  h.extraItems = []
}

function mountPage() {
  return mount(ManualOrder, {
    global: {
      plugins: [ElementPlus],
      mocks: {
        $t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key)
      },
      stubs: {
        'el-date-picker': { template: '<div class="date-picker-stub" />' },
        'el-upload': { template: '<div class="upload-stub" />' },
        'el-dialog': { props: ['modelValue'], template: '<div v-if="modelValue"><slot /></div>' },
        'el-tooltip': { template: '<span><slot /></span>' },
        'el-icon': { template: '<span><slot /></span>' },
        'el-empty': { template: '<div class="empty-stub" />' }
      }
    }
  })
}

/** 在指定区块（按标题键定位 .mo-field）内点第 n 张卡片 */
async function clickCardInSection(wrapper: ReturnType<typeof mountPage>, titleKey: string, n: number) {
  const section = wrapper.findAll('.mo-field').find(f => f.text().includes(titleKey))
  const cards = section!.findAll('.tier-card')
  await cards[n].trigger('click')
  await flushPromises()
}

describe('ManualOrder 高级报价折叠摘要（I05 / T07）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    setupState()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('展开改高级项 → 折叠摘要一致 → 报价金额不漂移 → 再展开选择保留，提交载荷一致', async () => {
    setupState()
    const wrapper = mountPage()
    await flushPromises()

    // 1. 默认展开：选尺寸后高级编辑区直接可见（保既有 stylemode 交互）
    await clickCardInSection(wrapper, 'manualOrder.sizeTitle', 0)
    expect(wrapper.find('.style-addon-item').exists()).toBe(true)
    expect(wrapper.findAll('.mult-chip--usage')).toHaveLength(1)
    const toggle = wrapper.find('.ps-toggle')
    expect(toggle.exists()).toBe(true)
    expect(toggle.attributes('aria-expanded')).toBe('true')

    // 2. 勾高级项：switch 增项 + 用途 chip，防抖算价
    const switchComp = wrapper.find('.style-addon-item').findComponent(ElSwitch)
    await switchComp.vm.$emit('change', true)
    await wrapper.find('.mult-chip--usage').trigger('click')
    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()
    expect(h.styleCalcCalls).toHaveBeenLastCalledWith({ styleSizeId: 111, addons: [{ styleAddonId: 1112 }, { styleAddonId: 1113 }] })

    // 3. 折叠：摘要 chip 呈现生效因子，编辑区隐藏
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('.style-addon-item').exists()).toBe(false)
    expect(wrapper.find('.mult-chip--usage').exists()).toBe(false)
    const chips = wrapper.findAll('.ps-chip')
    expect(chips.length).toBeGreaterThanOrEqual(2)
    expect(chips.some(c => c.classes().includes('ps-chip--usage'))).toBe(true)
    expect(chips.some(c => c.classes().includes('ps-chip--regular'))).toBe(true)
    expect(chips.some(c => c.text().includes('manualOrder.pricingSummaryPercent:{"name":"商用","percent":50}'))).toBe(true)
    // 折叠态不重算价：折叠本身不触发新的 calculateStylePrice
    const callsAfterCollapse = h.styleCalcCalls.mock.calls.length

    // 4. 再展开：选择保留、摘要退场，计价不漂移
    await toggle.trigger('click')
    expect(wrapper.find('.style-addon-item').exists()).toBe(true)
    expect(wrapper.findAll('.mult-chip--usage')).toHaveLength(1)
    expect(h.styleCalcCalls.mock.calls.length).toBe(callsAfterCollapse)

    // 5. 折叠状态下提交：载荷与展开态完全一致（折叠仅 UI，不参与计价/提交）
    await toggle.trigger('click')
    const qqInput = wrapper.find('input[placeholder="manualOrder.clientQqPlaceholder"]')
    await qqInput.setValue('123456789')
    await wrapper.find('.mo-submit-btn').trigger('click')
    await flushPromises()

    expect(h.created).not.toBeNull()
    expect(h.created!.styleSizeId).toBe(111)
    expect(h.created!.styleAddons).toEqual([{ styleAddonId: 1112 }, { styleAddonId: 1113 }])
    expect(h.created!.freeOrder).toBeUndefined()

    wrapper.unmount()
  })

  it('未选任何高级项时折叠态显示「基础报价」；无尺寸时不出折叠区', async () => {
    setupState()
    const wrapper = mountPage()
    await flushPromises()

    // 未选尺寸：折叠区不渲染
    expect(wrapper.find('.ps-toggle').exists()).toBe(false)

    await clickCardInSection(wrapper, 'manualOrder.sizeTitle', 0)
    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()

    // 选尺寸但无任何高级项：折叠后只有「基础报价」提示，无 chip
    await wrapper.find('.ps-toggle').trigger('click')
    expect(wrapper.find('.ps-toggle').attributes('aria-expanded')).toBe('false')
    expect(wrapper.text()).toContain('manualOrder.pricingSummaryBase')
    expect(wrapper.findAll('.ps-chip')).toHaveLength(0)

    wrapper.unmount()
  })
})
