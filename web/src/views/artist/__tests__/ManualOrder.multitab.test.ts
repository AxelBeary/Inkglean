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
  updatePrice: vi.fn(),
  createdCount: 0,
  createFailed: false,
  confirm: vi.fn(() => Promise.resolve('confirm')),
  waitCreate: null as Promise<void> | null,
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
    ElMessageBox: { confirm: h.confirm },
    ElMessage: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }
  }
})

vi.mock('../../../api/modules/manual-pricing', () => ({
  manualPricingApi: {
    getPricing: () => Promise.resolve({ styles: [], installments: [], discountEnabled: false }),
    getStyles: () => Promise.resolve(h.styles),
    calculateStylePrice: () => Promise.resolve(null)
  }
}))

vi.mock('../../../api/index.js', () => ({
  artistApi: {
    getProfile: () => Promise.resolve(h.profile),
    getWorkflow: () => Promise.resolve({ stages: [] }),
    getOrders: () => Promise.resolve({ items: [] }),
    createManualOrder: async (data: Record<string, unknown>, options: CreatedOptions) => {
      h.createdCount++
      await h.waitCreate
      if (h.createFailed) return Promise.reject(new Error('failed'))
      h.created = data
      h.createdOptions = options
      return Promise.resolve({ id: h.createdCount, order_no: 'TEST-001', quote_snapshot: null as string | null })
    },
    updatePrice: h.updatePrice,
    addExtraItem: () => Promise.resolve({}),
    updateDeadline: () => Promise.resolve({}),
    updateStartDate: () => Promise.resolve({}),
    advanceStage: () => Promise.resolve({}),
    updateStatus: () => Promise.resolve({})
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

function mountPage(saved?: string) {
  h.createdCount = 0
  h.createFailed = false
  h.waitCreate = null
  h.updatePrice.mockReset().mockResolvedValue({})
  h.created = null
  h.createdOptions = null
  localStorage.clear()
  if (saved) localStorage.setItem(DRAFT_KEY, saved)
  const wrapper = mount(ManualOrder, {
    global: {
      plugins: [ElementPlus],
      mocks: {
        $t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key)
      },
      stubs: {
        'el-date-picker': { template: '<div class="date-picker-stub" />' },
        'el-upload': { template: '<div class="upload-stub" />' },
        'el-dialog': { name: 'DialogStub', props: ['modelValue'], template: '<div v-if="modelValue"><slot /></div>' },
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

async function enterAndSubmit() {
  const { wrapper, vm } = mountPage()
  await flushPromises()
  await wrapper.get('input[placeholder="manualOrder.clientQqPlaceholder"]').setValue('10001')
  await vi.advanceTimersByTimeAsync(800)
  expect(localStorage.getItem(DRAFT_KEY)).not.toBeNull()
  wrapper.get('.mo-final-row').getComponent(ElInputNumber).vm.$emit('update:modelValue', 100)
  await flushPromises()
  return { wrapper, vm, submit: async () => {
    await wrapper.get('.mo-submit-btn').trigger('click')
    await flushPromises()
    expect(h.createdCount).toBe(1)
  } }
}

describe('ManualOrder 建单后不再保存已消费草稿', () => {
  it('成功后待执行的防抖、刷新和离页都不恢复原单', async () => {
    const { wrapper, submit } = await enterAndSubmit()
    try {
      await submit()
      expect(localStorage.getItem(DRAFT_KEY)).toBeNull()
      await vi.advanceTimersByTimeAsync(900)
      expect(localStorage.getItem(DRAFT_KEY)).toBeNull()
      window.dispatchEvent(new Event('beforeunload'))
      expect(localStorage.getItem(DRAFT_KEY)).toBeNull()
    } finally {
      wrapper.unmount()
    }
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull()
  })

  it('创建后立即消费草稿，即使后续改价尚未结束', async () => {
    const { wrapper, submit } = await enterAndSubmit()
    let resolve!: () => void
    h.updatePrice.mockReturnValueOnce(new Promise<void>(done => { resolve = done }))
    try {
      await submit()
      expect(h.updatePrice).toHaveBeenCalledTimes(1)
      window.dispatchEvent(new Event('beforeunload'))
      expect(localStorage.getItem(DRAFT_KEY)).toBeNull()
    } finally {
      resolve()
      await flushPromises()
      wrapper.unmount()
    }
  })

  it('部分完成后刷新不复现，重试只补失败步骤，保留其他标签的新草稿', async () => {
    const { wrapper, submit, vm } = await enterAndSubmit()
    try {
      h.updatePrice.mockRejectedValueOnce(new Error('price failed'))
      let retry!: () => void
      h.confirm.mockReturnValueOnce(new Promise(done => { retry = () => done('confirm') }))
      await submit()
      expect(h.updatePrice).toHaveBeenCalledTimes(1)
      window.dispatchEvent(new Event('beforeunload'))
      expect(localStorage.getItem(DRAFT_KEY)).toBeNull()
      localStorage.setItem(DRAFT_KEY, draftPayload('New'))
      dispatchStorage(DRAFT_KEY, draftPayload('New'))
      await flushPromises()
      expect(vm.form.clientName).toBe('')
      retry()
      await flushPromises()
      expect(h.createdCount).toBe(1)
      expect(h.updatePrice).toHaveBeenCalledTimes(2)
    } finally {
      wrapper.unmount()
    }
    expect(localStorage.getItem(DRAFT_KEY)).toBe(draftPayload('New'))
  })

  it('关闭补写提示后开始新单，改价与草稿均属于新单', async () => {
    const { wrapper, submit, vm } = await enterAndSubmit()
    try {
      h.updatePrice.mockRejectedValueOnce(new Error('failed'))
      h.confirm.mockRejectedValueOnce('cancel')
      await submit()
      expect(vm.form.clientQq).toBe('')
      await wrapper.get('input[placeholder="manualOrder.clientQqPlaceholder"]').setValue('10002')
      wrapper.get('.mo-final-row').getComponent(ElInputNumber).vm.$emit('update:modelValue', 200)
      await vi.advanceTimersByTimeAsync(900)
      expect(JSON.parse(localStorage.getItem(DRAFT_KEY)!).form.clientQq).toBe('10002')
      await wrapper.get('.mo-submit-btn').trigger('click')
      await flushPromises()
      expect(h.createdCount).toBe(2)
      expect(h.updatePrice.mock.calls).toEqual([[1, { finalPriceCents: 10000 }], [2, { finalPriceCents: 20000 }]])
    } finally {
      wrapper.unmount()
    }
  })

  it('本页提交不会误删其他标签刚写入的草稿', async () => {
    const { wrapper, submit } = await enterAndSubmit()
    try {
      const newer = draftPayload('Other')
      localStorage.setItem(DRAFT_KEY, newer)
      dispatchStorage(DRAFT_KEY, newer)
      await submit()
      expect(localStorage.getItem(DRAFT_KEY)).toBe(newer)
    } finally {
      wrapper.unmount()
    }
  })

  it.each([true, false])('单画风等待恢复期间保留原稿，其他标签已提交时跳过恢复，已提交 %s', async (consumed) => {
    let accept!: () => void
    h.confirm.mockReturnValueOnce(new Promise(done => { accept = () => done('confirm') }))
    h.styles = MOCK_STYLES.slice(0, 1)
    const { wrapper, vm } = mountPage(draftPayload())
    try {
      await flushPromises()
      await vi.advanceTimersByTimeAsync(900)
      expect(localStorage.getItem(DRAFT_KEY)).toBe(draftPayload())
      if (consumed) {
        localStorage.removeItem(DRAFT_KEY)
        dispatchStorage(DRAFT_KEY, null)
      }
      accept()
      await flushPromises()
      await vi.advanceTimersByTimeAsync(900)
      expect(vm.form.clientName).toBe(consumed ? '' : 'Remote')
      if (consumed) expect(localStorage.getItem(DRAFT_KEY)).toBeNull()
    } finally {
      wrapper.unmount()
      h.styles = []
    }
  })

  it('关闭成功弹窗重置订单，直接再点提交不会重复创建', async () => {
    const { wrapper, submit, vm } = await enterAndSubmit()
    try {
      await submit()
      const dialogs = wrapper.findAllComponents({ name: 'DialogStub' })
      dialogs.at(-1)!.vm.$emit('update:modelValue', false)
      await flushPromises()
      expect(vm.form.clientQq).toBe('')
      await wrapper.get('.mo-submit-btn').trigger('click')
      await flushPromises()
      expect(h.createdCount).toBe(1)
    } finally {
      wrapper.unmount()
    }
  })

  it('建单失败后刷新保留草稿与最新手输价格', async () => {
    const { wrapper, submit } = await enterAndSubmit()
    try {
      h.createFailed = true
      await submit()
      window.dispatchEvent(new Event('beforeunload'))
      const saved = JSON.parse(localStorage.getItem(DRAFT_KEY)!)
      expect(saved.form.clientQq).toBe('10001')
      expect(saved.finalPriceYuan).toBe(100)
    } finally {
      wrapper.unmount()
    }
  })

  it('恢复后清空最后一个字段，删除本页原稿', async () => {
    const { wrapper, vm } = mountPage(draftPayload('A').replace('10001', ''))
    try {
      await flushPromises()
      expect(vm.form.clientName).toBe('A')
      await vi.advanceTimersByTimeAsync(900)
      expect(localStorage.getItem(DRAFT_KEY)).not.toBeNull()
      vm.form.clientName = ''
      await vi.advanceTimersByTimeAsync(900)
      expect(localStorage.getItem(DRAFT_KEY)).toBeNull()
    } finally {
      wrapper.unmount()
    }
  })

  it('切换无偿标记后自动更新草稿', async () => {
    const { wrapper, vm } = mountPage()
    try {
      await flushPromises()
      vm.form.clientQq = '10001'
      await vi.advanceTimersByTimeAsync(900)
      expect(JSON.parse(localStorage.getItem(DRAFT_KEY)!).freeOrder).toBe(false)
      await wrapper.get('.mo-free-row .el-switch').trigger('click')
      await vi.advanceTimersByTimeAsync(900)
      expect(JSON.parse(localStorage.getItem(DRAFT_KEY)!).freeOrder).toBe(true)
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['before', 'after', 'none'])('请求中离页，建单成功后只删除自己的离页快照，其他标签写入时间 %s', async (newer) => {
    const { wrapper, submit } = await enterAndSubmit()
    let done!: () => void
    h.waitCreate = new Promise<void>(resolve => { done = resolve })
    await submit()
    expect(wrapper.get('input[placeholder="manualOrder.clientQqPlaceholder"]').attributes('disabled')).toBeDefined()
    if (newer === 'before') {
      localStorage.setItem(DRAFT_KEY, draftPayload('New'))
      dispatchStorage(DRAFT_KEY, draftPayload('New'))
      await vi.advanceTimersByTimeAsync(900)
    }
    wrapper.unmount()
    expect(localStorage.getItem(DRAFT_KEY)).not.toBeNull()
    if (newer === 'after') localStorage.setItem(DRAFT_KEY, draftPayload('New'))
    done()
    await flushPromises()
    expect(h.updatePrice).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem(DRAFT_KEY)).toBe(newer !== 'none' ? draftPayload('New') : null)
  })

  it('清空最后一个字段并立即离页，取消防抖且删除自己的旧草稿', async () => {
    const { wrapper, vm } = mountPage(draftPayload('A').replace('10001', ''))
    await flushPromises()
    expect(vm.form.clientName).toBe('A')
    vm.form.clientName = ''
    await flushPromises()
    wrapper.unmount()
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull()
  })

  it('继续录入后仅保存新数据，离页保留防抖窗口内的输入', async () => {
    const { wrapper, submit, vm } = await enterAndSubmit()
    try {
      await submit()
      const next = wrapper.findAll('button').find(b => b.text().includes('manualOrder.continueEntry'))
      await next!.trigger('click')
      await flushPromises()
      expect(vm.form.clientQq).toBe('')
      await wrapper.get('input[placeholder="manualOrder.clientQqPlaceholder"]').setValue('10002')
    } finally {
      wrapper.unmount()
    }
    const saved = JSON.parse(localStorage.getItem(DRAFT_KEY)!)
    expect(saved.form.clientQq).toBe('10002')
    expect(saved.finalPriceYuan).toBeNull()
  })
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
