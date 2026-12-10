// ManualOrder 多标签草稿互害测试（G-4 / R-17）
// 覆盖：storage 事件——未修改静默同步、已修改不打断（last-edit-wins）、
//       他标签页清除信号重置本地草稿状态、提交成功清草稿（广播源）+ 幂等键 header 透传
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import ElementPlus, { ElInputNumber } from 'element-plus'

// happy-dom 无 ResizeObserver，Element Plus 内部可能用到，补齐
if (!window.ResizeObserver) {
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
}

// crypto.randomUUID（提交意图幂等键用；Node 低版本无全局暴露时兜底）
if (!globalThis.crypto || typeof globalThis.crypto.randomUUID !== 'function') {
  Object.defineProperty(globalThis, 'crypto', {
    value: { ...(globalThis.crypto || {}), randomUUID: () => '00000000-0000-4000-8000-000000000001' },
    configurable: true
  })
}

interface CreatedOptions {
  headers: Record<string, string>
}

interface ManualOrderVM {
  form: { clientQq: string; clientName: string }
}

const h = vi.hoisted(() => ({
  profile: { subdomain: 'alice' },
  created: null as Record<string, unknown> | null,
  createdOptions: null as CreatedOptions | null,
  // #188-11：默认无画风（既有用例口径不变）；需要右栏画风/尺寸的用例自行注入
  styles: [] as unknown[]
}))

// 818-D: ManualOrder 新增 useRoute（读 /orders/new?from=&fill= 预填）；测试默认无回填 query
vi.mock('vue-router', () => ({
  useRoute: () => ({ params: {}, query: {} })
}))

// 部分 mock：保留真实 createI18n（stores/artist 顶层 import i18n/index 需初始化），仅覆写 useI18n
vi.mock('vue-i18n', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) })
  }
})

vi.mock('element-plus', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('element-plus')
  return {
    ...actual,
    ElMessageBox: { confirm: vi.fn(() => Promise.resolve('confirm')) },
    ElMessage: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }
  }
})

vi.mock('../../../api/index.js', () => ({
  artistApi: {
    getProfile: () => Promise.resolve(h.profile),
    getWorkflow: () => Promise.resolve({ stages: [] }),
    getOrders: () => Promise.resolve({ items: [] }),
    createManualOrder: (data: Record<string, unknown>, options: CreatedOptions) => {
      h.created = data
      h.createdOptions = options
      return Promise.resolve({ id: 1, order_no: 'TEST-001', quote_snapshot: null as string | null })
    },
    updatePrice: () => Promise.resolve({}),
    addExtraItem: () => Promise.resolve({}),
    updateDeadline: () => Promise.resolve({}),
    updateStartDate: () => Promise.resolve({}),
    advanceStage: () => Promise.resolve({}),
    updateStatus: () => Promise.resolve({})
  },
  artistPublicApi: {
    getPricing: () => Promise.resolve({ styles: [], installments: [], discountEnabled: false }),
    getPublicStyles: () => Promise.resolve(h.styles),
    calculateStylePrice: () => Promise.resolve(null)
  },
  uploadApi: { reference: () => Promise.resolve({ filePath: 'references/t.png', url: '/uploads/references/t.png' }) }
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

const DRAFT_KEY = 'huiyue_manual_order_draft_alice'

// #188-11：右栏画风/尺寸/增项数据（尺寸 111 带 2 条普通增项，尺寸 112 带 1 条）
const MOCK_STYLES = [
  {
    id: 11, name: '厚涂', description: null, cover_image: null, sort_order: 1,
    sizes: [
      {
        id: 111, name: '头像', base_price: 100, sort_order: 1,
        image: null, image_artwork_id: null, artwork_image_path: null, description: null,
        work_days: 3, display_status: 'available',
        addons: [
          { id: 501, addon_template_id: null, name: '描线', control_type: 'switch', price_mode: 'fixed', price: 20, unit_label: null, is_enabled: true, category: 'add', max_quantity: null },
          { id: 502, addon_template_id: null, name: '加人', control_type: 'quantity', price_mode: 'fixed', price: 30, unit_label: '位', is_enabled: true, category: 'add', max_quantity: 9 }
        ]
      },
      {
        id: 112, name: '全身', base_price: 200, sort_order: 2,
        image: null, image_artwork_id: null, artwork_image_path: null, description: null,
        work_days: 7, display_status: 'available',
        addons: [
          { id: 504, addon_template_id: null, name: '背景', control_type: 'switch', price_mode: 'fixed', price: 40, unit_label: null, is_enabled: true, category: 'add', max_quantity: null }
        ]
      }
    ]
  },
  // 第二画风：让“单画风自动选中”不在 init 期间触发 dirty（该自动选中会 emit dirty → 本页被标成用户已修改，
  // storage 同步按 last-edit-wins 直接跳过，本用例要测的是同步本身）
  {
    id: 12, name: '扁平', description: null, cover_image: null, sort_order: 2,
    sizes: [
      {
        id: 121, name: '半身', base_price: 150, sort_order: 1,
        image: null, image_artwork_id: null, artwork_image_path: null, description: null,
        work_days: 4, display_status: 'available',
        addons: [] as unknown[]
      }
    ]
  }
]

/** 带右栏状态的草稿载荷（#188-11 多标签场景） */
function draftWithStyle(styleState: Record<string, unknown>, finalPriceYuan: number | null, priceTouched: boolean) {
  return JSON.stringify({
    form: {
      clientQq: '10001', clientName: 'Remote', description: '', note: '',
      priority: 'medium', deadline: null, startDate: null, clientNotify: false
    },
    styleState,
    customAddons: [],
    finalPriceYuan,
    priceTouched
  })
}

function draftPayload(clientName: string = 'Remote') {
  return JSON.stringify({
    form: {
      clientQq: '10001',
      clientName,
      description: '',
      priority: 'medium',
      deadline: null as string | null,
      startDate: null as string | null,
      clientNotify: false
    },
    styleState: {},
    customAddons: [] as unknown[],
    finalPriceYuan: null as number | null,
    priceTouched: false
  })
}

function dispatchStorage(key: string, newValue: string | null) {
  const ev = new Event('storage')
  Object.defineProperty(ev, 'key', { value: key })
  Object.defineProperty(ev, 'newValue', { value: newValue })
  window.dispatchEvent(ev)
}

function mountPage() {
  h.created = null
  h.createdOptions = null
  localStorage.clear()
  const wrapper = mount(ManualOrder, {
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
  return { wrapper, vm: wrapper.vm as unknown as ManualOrderVM }
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('ManualOrder 多标签草稿（G-4）', () => {
  it('storage 事件（他标签页草稿变更）→ 本页未被修改则静默同步表单并落盘', async () => {
    const { wrapper, vm } = mountPage()
    await flushPromises()

    dispatchStorage(DRAFT_KEY, draftPayload('Remote'))
    await flushPromises()
    await vi.advanceTimersByTimeAsync(800)

    expect(vm.form.clientQq).toBe('10001')
    expect(vm.form.clientName).toBe('Remote')
    expect(localStorage.getItem(DRAFT_KEY)).not.toBeNull()
    wrapper.unmount()
  })

  it('storage 事件 → 本页已被用户修改则不打断（last-edit-wins）', async () => {
    const { wrapper, vm } = mountPage()
    await flushPromises()

    // 先远端同步一版
    dispatchStorage(DRAFT_KEY, draftPayload('Remote1'))
    await flushPromises()
    expect(vm.form.clientName).toBe('Remote1')

    // 用户本地修改
    vm.form.clientName = 'LocalEdit'
    await flushPromises()

    // 他标签页又来一版 → 不覆盖本地正在编辑的内容
    dispatchStorage(DRAFT_KEY, draftPayload('Remote2'))
    await flushPromises()
    expect(vm.form.clientName).toBe('LocalEdit')
    wrapper.unmount()
  })

  it('清除信号（他标签页提交清草稿）→ 本页重置本地草稿状态（防重复提交）', async () => {
    const { wrapper, vm } = mountPage()
    await flushPromises()

    dispatchStorage(DRAFT_KEY, draftPayload())
    await flushPromises()
    expect(vm.form.clientQq).toBe('10001')

    dispatchStorage(DRAFT_KEY, null)
    await flushPromises()
    expect(vm.form.clientQq).toBe('')
    expect(vm.form.clientName).toBe('')
    wrapper.unmount()
  })

  it('提交成功清草稿（storage 天然广播源）且幂等键 header 随提交携带', async () => {
    const { wrapper } = mountPage()
    await flushPromises()

    dispatchStorage(DRAFT_KEY, draftPayload())
    await flushPromises()
    await vi.advanceTimersByTimeAsync(800) // 等防抖落盘
    expect(localStorage.getItem(DRAFT_KEY)).not.toBeNull()

    // #188-9 之后无价单必须显式勾「本单无偿」；本用例只关心草稿清除与幂等键，先手输一个价走有价路径
    await wrapper.find('.mo-final-row').findComponent(ElInputNumber).vm.$emit('update:modelValue', 100)
    await flushPromises()

    await wrapper.find('.mo-submit-btn').trigger('click')
    await flushPromises()

    expect(h.created).not.toBeNull()
    expect(h.created!.clientQq).toBe('10001')
    // G-4（D-2 契约衔接）: 提交意图幂等键随 header 携带
    expect(h.createdOptions!.headers['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/)
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull()
    wrapper.unmount()
  })

  // #188-11：storage 同步入口（ManualOrder.vue onDraftStorage → applyDraft → setDraftState）
  // 他标签页把草稿从“有尺寸有增项有手输价”改成“无尺寸无增项无价”后，本页右栏不得残留上一份草稿，
  // 回写本地存储的也必须是新草稿；同时证明远端回填引发的落盘是有限次（不死循环）。
  it('storage 草稿从有尺寸有增项改成无尺寸无增项 → 右栏不残留且回写的是新草稿（不死循环）', async () => {
    h.styles = MOCK_STYLES
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')
    const { wrapper } = mountPage()
    await flushPromises()

    // 同步 A：尺寸 111 + 两条增项 + 手输价 ¥200
    dispatchStorage(DRAFT_KEY, draftWithStyle({
      styleId: 11, sizeId: 111,
      addonSelections: { '501': { toggled: true }, '502': { quantity: 2 } },
      usageId: null, rushId: null
    }, 200, true))
    await flushPromises()
    await vi.advanceTimersByTimeAsync(300) // 算价防抖
    await flushPromises()
    expect(wrapper.findAll('.style-addon-item')).toHaveLength(2)
    expect(wrapper.find('.mo-submit-btn').text()).toContain('¥200')

    // 同步 B：尺寸/增项/价全清（他标签页清掉了选择）
    dispatchStorage(DRAFT_KEY, draftWithStyle({}, null, false))
    await flushPromises()
    await vi.advanceTimersByTimeAsync(800) // 等本页防抖落盘
    await flushPromises()

    // 右栏不残留 A：增项列表消失、按钮不再显示旧价
    expect(wrapper.findAll('.style-addon-item')).toHaveLength(0)
    expect(wrapper.find('.mo-submit-btn').text()).not.toContain('¥')

    // 回写的是 B（不是 A 的残留）
    const saved = JSON.parse(localStorage.getItem(DRAFT_KEY) as string)
    expect(saved.styleState.sizeId ?? null).toBeNull()
    expect(saved.finalPriceYuan ?? null).toBeNull()
    expect(saved.priceTouched).toBe(false)

    // 不死循环：再空转 3 秒，落盘次数不再增长（远端回填只调度一次防抖保存）
    const writes = setItemSpy.mock.calls.length
    await vi.advanceTimersByTimeAsync(3000)
    expect(setItemSpy.mock.calls.length).toBe(writes)

    h.styles = []
    wrapper.unmount()
  })
})
