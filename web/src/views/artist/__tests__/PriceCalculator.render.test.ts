// PriceCalculator 结果卡渲染 + 算价交互回归
// 覆盖：基础价 / 固定增项 / 百分比增项 / 倍率增量 / 合计均按 StylePriceResult（整数分）渲染；
// 2026-12-08 深调新增：百分比增项按 % 显示、数量上限读后端 max_quantity、展示态尺寸拦截、切尺寸后旧响应不回写。
import { describe, it, expect, vi, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const h = vi.hoisted(() => ({ calculateStylePrice: vi.fn(), info: vi.fn(), error: vi.fn() }))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))
vi.mock('element-plus', () => ({
  ElMessage: { info: (...a: unknown[]) => h.info(...a), error: (...a: unknown[]) => h.error(...a) }
}))
vi.mock('../../../api/index.js', () => ({
  artistPublicApi: {
    getPublicStyles: () => Promise.resolve([
      {
        id: 1,
        name: '厚涂',
        sizes: [
          {
            id: 2, name: '头像', base_price: 80, display_status: 'available', work_days: 3,
            addons: [
              { id: 5, name: '商用', control_type: 'switch', price_mode: 'percent', price: 10, unit_label: null, category: 'usage', max_quantity: null, is_enabled: true },
              { id: 6, name: '表情差分', control_type: 'quantity', price_mode: 'fixed', price: 15, unit_label: '个', category: 'add', max_quantity: 5, is_enabled: true }
            ]
          },
          { id: 4, name: '半身', base_price: 120, display_status: 'available', addons: [], work_days: 5 },
          { id: 3, name: '全身(展示)', base_price: 200, display_status: 'showcase', addons: [], work_days: 7 }
        ]
      }
    ]),
    getPricing: () => Promise.resolve({ multipliers: [] }),
    calculateStylePrice: (...args: unknown[]) => h.calculateStylePrice(...args)
  },
  artistApi: { getProfile: () => Promise.resolve({ subdomain: 'alice' }) }
}))
vi.mock('../../../stores/artist.js', () => ({
  useArtistStore: () => ({
    subdomain: 'alice',
    profile: { subdomain: 'alice' },
    fetchProfile: vi.fn()
  })
}))
vi.mock('../../../components/ArtistLayout.vue', () => ({
  default: { name: 'ArtistLayout', template: '<div><slot /></div>' }
}))

import PriceCalculator from '../PriceCalculator.vue'

const RESULT = {
  styleName: '厚涂',
  sizeName: '头像',
  baseCents: 8000,
  fixedAddonItems: [{ name: '精细线稿', quantity: 1, unitCents: 2000, amountCents: 2000, source: 'add' }],
  percentAddonItems: [{ name: '商用授权', quantity: 1, percent: 10, amountCents: 800, source: 'add' }],
  subtotalCents: 10800,
  usage: { name: '商用 ×2', percent: 100, incrementCents: 10800 },
  rush: null,
  afterMultipliersCents: 21600,
  discount: null,
  totalCents: 21600
}

function mountCalc() {
  return mount(PriceCalculator, {
    global: {
      mocks: {
        $t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
        $tm: (key: string) => [key]
      },
      stubs: {
        'el-switch': { template: '<input type="checkbox" />' },
        'el-input-number': {
          props: ['modelValue', 'min', 'max'],
          template: '<input type="number" :max="max" />'
        },
        'el-radio-group': { template: '<div><slot /></div>' },
        'el-radio-button': { template: '<label><slot /></label>' }
      },
      directives: { loading: {} }
    }
  })
}

afterEach(() => {
  vi.useRealTimers()
  h.calculateStylePrice.mockReset()
  h.info.mockReset()
  h.error.mockReset()
})

describe('PriceCalculator 结果卡渲染', () => {
  it('按 StylePriceResult 渲染基础价 / 增项 / 倍率 / 合计', async () => {
    vi.useFakeTimers()
    h.calculateStylePrice.mockResolvedValue(RESULT)
    const wrapper = mountCalc()
    await flushPromises()
    await vi.advanceTimersByTimeAsync(400)
    await flushPromises()

    const card = wrapper.find('.calc-result')
    expect(card.exists()).toBe(true)
    const text = card.text()
    expect(text).toContain('¥80')      // 基础价 8000 分
    expect(text).toContain('¥20')      // 固定增项 2000 分
    expect(text).toContain('¥8')       // 百分比增项 800 分
    expect(text).toContain('¥108')     // 倍率增量 10800 分
    expect(text).toContain('¥216')     // 合计 21600 分
    expect(text).not.toContain('¥0')
    wrapper.unmount()
  })
})

describe('PriceCalculator 算价交互（2026-12-08 深调）', () => {
  it('百分比增项显示 +10% 而不是 ¥10', async () => {
    h.calculateStylePrice.mockResolvedValue(RESULT)
    const wrapper = mountCalc()
    await flushPromises()

    const percentRow = wrapper.findAll('.addon-item').find(r => r.text().includes('商用'))
    expect(percentRow).toBeTruthy()
    expect(percentRow!.find('.addon-item-price').text()).toBe('+10%')
    wrapper.unmount()
  })

  it('数量增项上限读后端 max_quantity（5），不再写死 99', async () => {
    h.calculateStylePrice.mockResolvedValue(RESULT)
    const wrapper = mountCalc()
    await flushPromises()

    const qtyInput = wrapper.findAll('.addon-item input[type="number"]')
    // 第一个 number input 是数量增项（switch 增项渲染 checkbox）
    expect(qtyInput[0].attributes('max')).toBe('5')
    wrapper.unmount()
  })

  it('展示态尺寸点击被拦截并说明原因，不发起算价', async () => {
    vi.useFakeTimers()
    h.calculateStylePrice.mockResolvedValue(RESULT)
    const wrapper = mountCalc()
    await flushPromises()
    await vi.advanceTimersByTimeAsync(300) // 先让首轮算价落地，再清计数
    h.calculateStylePrice.mockClear()

    const showcase = wrapper.findAll('.size-card').find(c => c.text().includes('全身(展示)'))
    expect(showcase).toBeTruthy()
    await showcase!.trigger('click')
    await vi.advanceTimersByTimeAsync(400)

    expect(h.info).toHaveBeenCalledWith('orderForm.sizeShowcaseBlocked')
    expect(h.calculateStylePrice).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('切换尺寸后旧算价响应不回写（调度即推进序号）', async () => {
    vi.useFakeTimers()
    let resolveFirst!: (v: unknown) => void
    h.calculateStylePrice.mockImplementationOnce(() => new Promise(r => { resolveFirst = r }))
    h.calculateStylePrice.mockResolvedValueOnce(RESULT)
    const wrapper = mountCalc()
    await flushPromises()
    await vi.advanceTimersByTimeAsync(300) // 首轮算价已发出（悬挂）

    // 切到另一个尺寸：调度新算价；旧响应此刻返回，必须被丢弃
    const halfBody = wrapper.findAll('.size-card').find(c => c.text().includes('半身'))
    await halfBody!.trigger('click')
    resolveFirst({ ...RESULT, totalCents: 11100 })
    await flushPromises()

    expect(wrapper.text()).not.toContain('¥111')
    wrapper.unmount()
  })
})
