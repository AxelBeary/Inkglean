// issue #188-9 回归：无价单必须显式勾「本单无偿」（产品拍板：null 价 = 无偿）。
// 旧守卫只看 priceTouched（“曾经手输过”）：输入价再清空仍判 true → 放行无价单；无画风时整段不生效。
// 现口径：勾无偿即放行（价格输入禁用并清空）；未勾则要求「选了尺寸或有有效手输价」，
// 二者皆无就拦下并提示含「无偿」；priceTouched 本身不再是放行依据。
// #188-9 收尾：无偿单不再丢档位——提交载荷携带 styleSizeId + freeOrder: true、不带任何价格字段
// （服务端凭 freeOrder 跳过算价）；自定义增项价也不补写，避免把无偿单写成有价单。
// #188-9 UI 收尾：勾无偿后价目预览 / 用途加急 chip / 普通增项 / 自定义增项录入全部隐藏
// （它们只影响价格，留着"能填不生效"就是骗人），价格字段区改为「本单无偿 · 不收款」状态；
// 尺寸选择保持可用（本组的档位断言即为此）。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { ElInputNumber, ElSwitch, ElMessage } from 'element-plus'
import ElementPlus from 'element-plus'
import zhCN from '../../../../locales/zh-CN'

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
  updateCalls: 0,
  extraCalls: 0,
  styleCalc: null as Record<string, unknown> | null
}))

vi.mock('../../../../api/index.js', () => ({
  artistApi: {
    createManualOrder: (data: Record<string, unknown>) => {
      h.created = data
      // 无价单：服务端不回价格（finalPriceCents / quote_snapshot 均为 null）
      return Promise.resolve({ id: 1, order_no: 'TEST-001', quote_snapshot: null, finalPriceCents: null })
    },
    updatePrice: () => {
      h.updateCalls += 1
      return Promise.resolve({})
    },
    addExtraItem: () => {
      h.extraCalls += 1
      return Promise.resolve({})
    },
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
        work_days: 3, display_status: 'available',
        // 用途 chip + 普通增项各一条：无偿单要把这两块都藏起来（能填不生效 = 误导）
        addons: [
          {
            id: 1111, addon_template_id: 1, name: '商用', control_type: 'switch', price_mode: 'percent',
            price: 50, unit_label: null, is_enabled: true, category: 'usage', max_quantity: null
          },
          {
            id: 1112, addon_template_id: 2, name: '加人', control_type: 'quantity', price_mode: 'fixed',
            price: 100, unit_label: '人', is_enabled: true, category: 'add', max_quantity: 9
          }
        ] as unknown[]
      }
    ]
  }
]

interface RightVM {
  getDraftState: () => { finalPriceYuan: number | null; priceTouched: boolean; freeOrder: boolean }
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

const priceComp = (wrapper: ReturnType<typeof mountComp>) => wrapper.find('.mo-final-row').findComponent(ElInputNumber)
const freeSwitch = (wrapper: ReturnType<typeof mountComp>) => wrapper.find('.mo-free-row').findComponent(ElSwitch)

async function selectSizeAndCalc(wrapper: ReturnType<typeof mountComp>) {
  await wrapper.find('.tier-card').trigger('click')
  await vi.advanceTimersByTimeAsync(300)
  await flushPromises()
}

async function setFree(wrapper: ReturnType<typeof mountComp>, on: boolean) {
  await freeSwitch(wrapper).vm.$emit('update:modelValue', on)
  await flushPromises()
}

async function submit(wrapper: ReturnType<typeof mountComp>) {
  await wrapper.find('.mo-submit-btn').trigger('click')
  await flushPromises()
}

/** 添加一条自定义增项（提交后走 addExtraItem 补写） */
async function addCustomAddon(wrapper: ReturnType<typeof mountComp>, name: string, priceYuan: number) {
  await wrapper.find('.mo-price-sticky .custom-addon-label button').trigger('click')
  await flushPromises()
  const editor = wrapper.find('.mo-price-sticky .custom-addon-editor')
  await editor.find('input').setValue(name)
  const numComp = editor.findComponent(ElInputNumber)
  await numComp.vm.$emit('update:modelValue', priceYuan)
  await editor.findAll('button').at(0)!.trigger('click')
  await flushPromises()
}

describe('ManualOrderRight 无偿单（#188-9）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    h.created = null
    h.updateCalls = 0
    h.extraCalls = 0
    h.styleCalc = MOCK_STYLE_CALC
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('勾「本单无偿」后：价格输入禁用并清空，提交成功且载荷带档位 + freeOrder、不带价格', async () => {
    const wrapper = mountComp()
    await flushPromises()

    // 先选尺寸算出计算价 ¥100（未手输，脏标记 false）
    await selectSizeAndCalc(wrapper)
    expect(priceComp(wrapper).props('modelValue')).toBe(100)
    expect(priceComp(wrapper).props('disabled')).toBe(false)

    // 勾无偿 → 价格输入禁用且显示为空
    await setFree(wrapper, true)
    const vm = wrapper.vm as unknown as RightVM
    expect(priceComp(wrapper).props('disabled')).toBe(true)
    expect(priceComp(wrapper).props('modelValue')).toBeNull()
    expect(vm.getDraftState().finalPriceYuan).toBeNull()
    expect(vm.getDraftState().priceTouched).toBe(false)
    expect(vm.getDraftState().freeOrder).toBe(true)
    // 提交按钮不再显示价格
    expect(wrapper.find('.mo-submit-btn').text()).not.toContain('¥')

    await submit(wrapper)

    // 建单载荷：档位保留（#188-9 收尾）+ 显式无偿；没有任何价格字段
    expect(h.created).not.toBeNull()
    expect(h.created!.styleSizeId).toBe(111)
    expect(h.created!.freeOrder).toBe(true)
    // 无偿单的增项不计价，故不带 styleAddons
    expect(h.created!).not.toHaveProperty('styleAddons')
    expect(h.created!).not.toHaveProperty('finalPriceCents')
    expect(h.created!).not.toHaveProperty('totalPriceCents')
    expect(h.created!).not.toHaveProperty('quoteSnapshot')
    expect(h.created!).not.toHaveProperty('quote_snapshot')
    // 无偿单不调改价接口，也不落成 0 元改价
    expect(h.updateCalls).toBe(0)
    expect(wrapper.emitted('submit-partial')).toBeUndefined()
    const success = wrapper.emitted('submit-success')
    expect(success).toHaveLength(1)
    expect((success![0][0] as { order: { finalPriceCents: number | null } }).order.finalPriceCents).toBeNull()

    wrapper.unmount()
  })

  it('手输价后再清空（未勾无偿、无尺寸）→ 拦截提交并提示含「无偿」，不再按 priceTouched 放行', async () => {
    const wrapper = mountComp()
    await flushPromises()
    const warnSpy = vi.spyOn(ElMessage, 'warning').mockImplementation(() => ({} as ReturnType<typeof ElMessage.warning>))

    // 输入过 → 清空：旧口径 priceTouched 仍为 true（正是误放行根因）
    await priceComp(wrapper).vm.$emit('update:modelValue', 200)
    await flushPromises()
    await priceComp(wrapper).vm.$emit('update:modelValue', null)
    await flushPromises()
    const vm = wrapper.vm as unknown as RightVM
    expect(vm.getDraftState().priceTouched).toBe(true)
    expect(vm.getDraftState().finalPriceYuan).toBeNull()

    await submit(wrapper)

    expect(h.created).toBeNull()
    expect(warnSpy).toHaveBeenCalledWith('manualOrder.selectSizeOrPriceOrFree')
    // 文案口径：必须点明「本单无偿」这条出路（中文源文案含「无偿」）
    expect(zhCN.manualOrder.selectSizeOrPriceOrFree).toContain('无偿')

    wrapper.unmount()
  })

  it('无尺寸无价格但勾了无偿 → 放行，建单载荷无价', async () => {
    const wrapper = mountComp()
    await flushPromises()

    await setFree(wrapper, true)
    await submit(wrapper)

    expect(h.created).not.toBeNull()
    // 无档位时只留无偿标记：不出现 styleSizeId/styleAddons，也不出现任何价格字段
    expect(h.created!.freeOrder).toBe(true)
    expect(h.created!).not.toHaveProperty('styleSizeId')
    expect(h.created!).not.toHaveProperty('styleAddons')
    expect(h.created!).not.toHaveProperty('finalPriceCents')
    expect(h.updateCalls).toBe(0)
    expect(wrapper.emitted('submit-success')).toHaveLength(1)

    wrapper.unmount()
  })

  it('勾无偿后：价目预览 / 用途加急 chip / 普通增项 / 自定义增项 全部隐藏，价格区保留并显示「本单无偿 · 不收款」', async () => {
    const wrapper = mountComp()
    await flushPromises()

    // 普通单：预览、用途 chip、普通增项、自定义增项录入区都在
    await selectSizeAndCalc(wrapper)
    expect(wrapper.find('.mo-price-sticky .price-preview').exists()).toBe(true)
    expect(wrapper.find('.mult-chip--usage').exists()).toBe(true)
    expect(wrapper.find('.style-addon-item').exists()).toBe(true)
    expect(wrapper.find('.custom-addon-label').exists()).toBe(true)
    expect(wrapper.find('.mo-free-state').exists()).toBe(false)

    // 勾无偿：四个"能填但不落库"的区块全消失；价格字段区还在，但只留状态标记
    await setFree(wrapper, true)
    expect(wrapper.find('.mo-price-sticky .price-preview').exists()).toBe(false)
    expect(wrapper.find('.mult-chip--usage').exists()).toBe(false)
    expect(wrapper.find('.style-addon-item').exists()).toBe(false)
    expect(wrapper.find('.custom-addon-label').exists()).toBe(false)
    expect(wrapper.find('.mo-final-row').exists()).toBe(true)
    expect(priceComp(wrapper).props('disabled')).toBe(true)
    expect(wrapper.find('.mo-free-state').text()).toBe('manualOrder.freeOrderState')
    // 移动端同一口径：预览与自定义增项块不渲染，价格位换成状态标记
    expect(wrapper.find('.mo-mobile-bar .price-preview').exists()).toBe(false)
    expect(wrapper.find('.mo-mobile-custom').exists()).toBe(false)
    expect(wrapper.find('.mo-mobile-final .mo-free-state').exists()).toBe(true)

    wrapper.unmount()
  })

  it('临时勾选无偿再取消，保留手输价并按该价格提交', async () => {
    const wrapper = mountComp()
    await flushPromises()
    await priceComp(wrapper).vm.$emit('update:modelValue', 256)
    await setFree(wrapper, true)
    await setFree(wrapper, false)
    expect(priceComp(wrapper).props('modelValue')).toBe(256)
    await submit(wrapper)
    expect(h.updateCalls).toBe(1)
    wrapper.unmount()
  })

  it('取消勾选后恢复：预览 / chip / 增项录入区重新出现，状态标记消失', async () => {
    const wrapper = mountComp()
    await flushPromises()

    await selectSizeAndCalc(wrapper)
    await setFree(wrapper, true)
    expect(wrapper.find('.mo-price-sticky .price-preview').exists()).toBe(false)
    expect(wrapper.find('.custom-addon-label').exists()).toBe(false)

    await setFree(wrapper, false)
    expect(wrapper.find('.mo-price-sticky .price-preview').exists()).toBe(true)
    expect(wrapper.find('.mult-chip--usage').exists()).toBe(true)
    expect(wrapper.find('.style-addon-item').exists()).toBe(true)
    expect(wrapper.find('.custom-addon-label').exists()).toBe(true)
    expect(wrapper.find('.mo-free-state').exists()).toBe(false)
    expect(priceComp(wrapper).props('disabled')).toBe(false)

    wrapper.unmount()
  })

  it('无偿单带自定义增项 → 建单照常，但增项价不落库（不调 addExtraItem）', async () => {
    const wrapper = mountComp()
    await flushPromises()

    await selectSizeAndCalc(wrapper)
    await addCustomAddon(wrapper, '加急费', 50)
    await setFree(wrapper, true)
    await submit(wrapper)

    // 档位带上了，但增项价一个都没写——无偿单里"增项"不产生金额行
    expect(h.created!.styleSizeId).toBe(111)
    expect(h.created!.freeOrder).toBe(true)
    expect(h.extraCalls).toBe(0)
    expect(h.updateCalls).toBe(0)
    expect(wrapper.emitted('submit-success')).toHaveLength(1)

    wrapper.unmount()
  })

  it('正常单带自定义增项 → 增项价照写（无偿守卫不误伤普通单）', async () => {
    const wrapper = mountComp()
    await flushPromises()

    await selectSizeAndCalc(wrapper)
    await addCustomAddon(wrapper, '加急费', 50)
    await submit(wrapper)

    expect(h.created!.styleSizeId).toBe(111)
    expect(h.created!).not.toHaveProperty('freeOrder')
    expect(h.extraCalls).toBe(1)
    expect(wrapper.emitted('submit-success')).toHaveLength(1)

    wrapper.unmount()
  })

  it('正常档位单不被改坏：只选尺寸不勾无偿 → 载荷带 styleSizeId，不调改价', async () => {
    const wrapper = mountComp()
    await flushPromises()

    await selectSizeAndCalc(wrapper)
    await submit(wrapper)

    expect(h.created).not.toBeNull()
    expect(h.created!.styleSizeId).toBe(111)
    // 普通单不带无偿标记（freeOrder 缺省 = false，服务端走原路径）
    expect(h.created!).not.toHaveProperty('freeOrder')
    expect(h.updateCalls).toBe(0)
    expect(wrapper.emitted('submit-success')).toHaveLength(1)

    wrapper.unmount()
  })
})
