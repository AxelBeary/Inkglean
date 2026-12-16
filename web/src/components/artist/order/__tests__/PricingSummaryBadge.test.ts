// I05 (REQ-045 T07): PricingSummaryBadge 单元测试
// 覆盖：无高级项基础报价提示、商用+加急+增项组合摘要、无偿单口径、绝不渲染内部备注、键盘展开/折叠
import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import type { StylePriceResult } from '../../../../api/types'

vi.mock('vue-i18n', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) })
  }
})

import PricingSummaryBadge from '../PricingSummaryBadge.vue'

// ─── 测试数据（形状对齐 PublicStyleAddon / StylePriceResult） ───
const USAGE = { id: 1113, addon_template_id: 93, name: '商用', control_type: 'switch', price_mode: 'percent', price: 50, unit_label: null as string | null, category: 'usage', max_quantity: null as number | null, is_enabled: true }
const RUSH = { id: 1114, addon_template_id: 94, name: '加急', control_type: 'switch', price_mode: 'percent', price: 30, unit_label: null as string | null, category: 'rush', max_quantity: null as number | null, is_enabled: true }
const REGULAR_QTY = { id: 1111, addon_template_id: 91, name: '表情差分', control_type: 'quantity', price_mode: 'fixed', price: 15, unit_label: '个', category: 'add', max_quantity: 5, is_enabled: true }

const PRICE_PREVIEW = {
  styleName: '厚涂', sizeName: '头像', baseCents: 8000,
  fixedAddonItems: [{ name: '表情差分', quantity: 2, unitCents: 1500, amountCents: 3000, source: 'add' }],
  percentAddonItems: [] as unknown[],
  subtotalCents: 11000, usage: '商用', rush: null as string | null,
  afterMultipliersCents: 16500, discount: null as string | null, totalCents: 16500
} as unknown as StylePriceResult

function mountBadge(props: Record<string, unknown> = {}) {
  return mount(PricingSummaryBadge, {
    props: {
      // 折叠态为摘要的主展示态（默认展开由宿主决定，这里显式收起验证摘要）
      modelValue: false,
      ...props
    }
  })
}

describe('PricingSummaryBadge（I05 折叠摘要）', () => {
  it('无任何高级项：折叠态显示「基础报价」提示，按钮 aria-expanded=false', () => {
    const w = mountBadge()
    const btn = w.find('.ps-toggle')
    expect(btn.exists()).toBe(true)
    expect(btn.attributes('aria-expanded')).toBe('false')
    expect(w.text()).toContain('manualOrder.pricingExpand')
    expect(w.text()).toContain('manualOrder.pricingSummaryBase')
    expect(w.findAll('.ps-chip')).toHaveLength(0)
  })

  it('商用 + 加急 + 普通增项 + 自定义增项：折叠态按序展示生效因子 chip', () => {
    const w = mountBadge({
      usageAddons: [USAGE],
      rushAddons: [RUSH],
      regularAddons: [REGULAR_QTY],
      selectedUsageId: 1113,
      selectedRushId: 1114,
      addonSelections: { 1111: { quantity: 2 } },
      customAddons: [{ uid: 'ca-1', name: '特典', priceYuan: 20 }],
      customAddonsTotal: 20,
      stylePricePreview: PRICE_PREVIEW
    })
    const chips = w.findAll('.ps-chip')
    expect(chips).toHaveLength(4)
    // 用途 +50% / 加急 +30%（百分比因子带名称与倍率）
    expect(chips[0].classes()).toContain('ps-chip--usage')
    expect(chips[0].text()).toContain('manualOrder.pricingSummaryPercent:{"name":"商用","percent":50}')
    expect(chips[1].classes()).toContain('ps-chip--rush')
    expect(chips[1].text()).toContain('manualOrder.pricingSummaryPercent:{"name":"加急","percent":30}')
    // 普通增项：数量 + 计价引擎明细行合计（前端不复算）
    expect(chips[2].classes()).toContain('ps-chip--regular')
    expect(chips[2].text()).toContain('manualOrder.pricingSummaryRegularAmount:{"n":1,"amount":"¥30.00"}')
    // 自定义增项：数量 + 合计
    expect(chips[3].classes()).toContain('ps-chip--custom')
    expect(chips[3].text()).toContain('manualOrder.pricingSummaryCustomAmount:{"n":1,"amount":"¥20.00"}')
    // 折叠态不渲染编辑区（编辑区归宿主，组件只管摘要）
    expect(w.text()).not.toContain('manualOrder.pricingSummaryBase')
  })

  it('无偿单：不渲染切换按钮与任何高级摘要，恒显无偿状态', () => {
    const w = mountBadge({
      freeOrder: true,
      usageAddons: [USAGE],
      selectedUsageId: 1113,
      customAddons: [{ uid: 'ca-1', name: '特典', priceYuan: 20 }]
    })
    expect(w.find('.ps-toggle').exists()).toBe(false)
    expect(w.findAll('.ps-chip')).toHaveLength(1)
    expect(w.find('.ps-chip--free').text()).toContain('manualOrder.freeOrderState')
    expect(w.text()).not.toContain('manualOrder.pricingSummaryCustom')
  })

  it('绝不渲染内部备注：组件不接收任何 note/artistNote 字段，输出不含备注文案', () => {
    const w = mountBadge({
      usageAddons: [USAGE],
      selectedUsageId: 1113,
      customAddons: [{ uid: 'ca-1', name: '特典', priceYuan: 20 }]
    })
    const text = w.text()
    expect(text).not.toContain('artistNote')
    expect(text).not.toContain('manualOrder.note')
    expect(text).not.toContain('notePlaceholder')
  })

  it('键盘展开/折叠：Enter 与 Space 均切换 aria-expanded，并 emit v-model 更新', async () => {
    const w = mountBadge()
    const btn = w.find('.ps-toggle')

    await btn.trigger('keydown.enter')
    expect(btn.attributes('aria-expanded')).toBe('true')
    expect(w.emitted('update:modelValue')?.at(-1)).toEqual([true])
    expect(w.text()).toContain('manualOrder.pricingCollapse')

    await btn.trigger('keydown.space')
    expect(btn.attributes('aria-expanded')).toBe('false')
    expect(w.emitted('update:modelValue')?.at(-1)).toEqual([false])
    expect(w.text()).toContain('manualOrder.pricingExpand')

    // 鼠标点击同路径（宿主 v-model 主入口）
    await btn.trigger('click')
    expect(btn.attributes('aria-expanded')).toBe('true')
  })
})
