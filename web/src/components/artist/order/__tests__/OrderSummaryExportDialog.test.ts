// I24 (REQ-045)：脱敏订单摘要查看与导出弹窗单元测试
// 覆盖：站点/来源/时间/免责声明渲染、无偿单不显示 0 元、时区未确认降级提示、复制与下载行为
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import type { ComponentMountingOptions } from '@vue/test-utils'
import OrderSummaryExportDialog from '../OrderSummaryExportDialog.vue'

vi.mock('vue-i18n', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) })
  }
})

// ─── 本地契约类型（与 I23 DesensitizedOrderSummaryV1 逐字段对齐） ───

interface SummaryFixture {
  format: string
  siteName: string
  recordSource: string
  generatedAt: string
  disclaimer: string
  order: {
    orderNo: string
    status: string
    tierName: string | null
    artistName: string
    createdAt: string
    updatedAt: string
    currentStageName: string | null
    pricing: {
      isFreeOrder: boolean
      finalPriceCents: number | null
      paidTotalCents: number | null
      extraItems: Array<{ name: string; priceCents: number | null }>
    }
    dateFact: {
      rawDeadline: string | null
      rawStartDate: string | null
      orderTimezone: string | null
      timezoneConfirmed: boolean
      calendarDayNote: string
    }
    statements: Array<{ actor: string; content: string; recordedAt: string }>
  }
}

function buildSummary(overrides?: {
  isFreeOrder?: boolean
  timezoneConfirmed?: boolean
  statements?: SummaryFixture['order']['statements']
}): SummaryFixture {
  const free = overrides?.isFreeOrder ?? false
  const tzConfirmed = overrides?.timezoneConfirmed ?? false
  return {
    format: 'inkglean-order-summary-v1',
    siteName: '拾绘示例站',
    recordSource: 'site_recorded_facts_only',
    generatedAt: '2026-12-09T08:00:00.000Z',
    disclaimer: '本摘要仅反映本站留存的记录事实，不构成官方背书、付款证明、送达确认或责任认定。',
    order: {
      orderNo: 'IG-20261209-0001',
      status: 'in_progress',
      tierName: '头像',
      artistName: '画师甲',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-05T00:00:00.000Z',
      currentStageName: 'line',
      pricing: {
        isFreeOrder: free,
        finalPriceCents: free ? null : 20000,
        paidTotalCents: free ? null : 10000,
        extraItems: [{ name: '表情差分', priceCents: 1500 }]
      },
      dateFact: {
        rawDeadline: '2026-12-20',
        rawStartDate: '2026-12-06',
        orderTimezone: tzConfirmed ? 'Asia/Shanghai' : null,
        timezoneConfirmed: tzConfirmed,
        calendarDayNote: tzConfirmed
          ? '日历日按该单明确记录的时区（Asia/Shanghai）计算与显示。'
          : '订单时区未确认，仅呈现原始记录日期；不作逾期或剩余天数判断。'
      },
      statements: overrides?.statements ?? [
        { actor: '画师甲', content: '买家要求增加背景。', recordedAt: '2026-12-03T00:00:00.000Z' }
      ]
    }
  }
}

// ─── Element Plus 组件桩（el-dialog 默认 jsdom 不渲染 teleport 弹层） ───

const globalOpts: ComponentMountingOptions<typeof OrderSummaryExportDialog>['global'] = {
  stubs: {
    'el-dialog': {
      name: 'ElDialog',
      props: ['modelValue', 'title', 'width', 'closeOnClickModal'],
      emits: ['update:modelValue'],
      template: '<div class="dialog-stub"><slot /><slot name="footer" /></div>'
    },
    'el-alert': { props: ['type', 'closable', 'showIcon'], template: '<div class="alert-stub"><slot /></div>' },
    'el-tag': { props: ['type', 'size'], template: '<span class="tag-stub"><slot /></span>' },
    'el-button': {
      name: 'ElButton',
      props: ['type', 'disabled'],
      emits: ['click'],
      template: '<button type="button" class="ose-btn" :disabled="disabled" @click="$emit(\'click\')"><slot /></button>'
    }
  }
}

function mountDialog(summary: SummaryFixture | null, visible = true) {
  return mount(OrderSummaryExportDialog, {
    props: { summary, visible },
    global: globalOpts
  })
}

const clipboardWriteText = vi.fn<(text: string) => Promise<void>>()
const createObjectURL = vi.fn(() => 'blob:mock-url')
const revokeObjectURL = vi.fn()
const anchorClick = vi.fn<() => void>()

beforeEach(() => {
  clipboardWriteText.mockReset().mockResolvedValue()
  vi.stubGlobal('isSecureContext', true)
  vi.stubGlobal('navigator', { clipboard: { writeText: clipboardWriteText } })
  vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(anchorClick)
  anchorClick.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('OrderSummaryExportDialog（I24 脱敏摘要弹窗）', () => {
  it('负数增项在页面与复制文本中使用货币符号前置负号', async () => {
    const summary = buildSummary()
    summary.order.pricing.extraItems[0] = { name: '减价抵扣', priceCents: -5000 }
    const w = mountDialog(summary)
    expect(w.text()).toContain('-¥50.00')
    expect(w.text()).not.toContain('¥-50.00')
    const copyBtn = w.findAll('button.ose-btn').find(b => b.text().includes('orderSummaryExport.copyBtn'))
    await copyBtn!.trigger('click')
    expect(clipboardWriteText.mock.calls[0]?.[0]).toContain('：-¥50.00')
  })

  it('渲染站点名、记录来源、生成时间与固定免责声明', () => {
    const w = mountDialog(buildSummary())
    const text = w.text()
    expect(text).toContain('拾绘示例站')
    expect(text).toContain('orderSummaryExport.recordSourceLabel')
    expect(text).toContain('orderSummaryExport.recordSourceValue')
    expect(text).toContain('2026-12-09T08:00:00.000Z')
    // 固定免责声明原样醒目呈现
    const disclaimer = w.find('.ose-disclaimer')
    expect(disclaimer.exists()).toBe(true)
    expect(disclaimer.text()).toContain('本摘要仅反映本站留存的记录事实')
    // 订单基础事实
    expect(text).toContain('IG-20261209-0001')
    expect(text).toContain('画师甲')
    // 单方记录说明带记录主体与时间
    expect(text).toContain('orderSummaryExport.statementMeta:{"actor":"画师甲","time":"2026-12-03T00:00:00.000Z"}')
    expect(text).toContain('买家要求增加背景。')
  })

  it('无偿单不显示 0 元，呈现无偿标识与「未记录价格」说明', () => {
    const w = mountDialog(buildSummary({ isFreeOrder: true }))
    const text = w.text()
    expect(text).toContain('orderSummaryExport.freeOrderTag')
    expect(text).toContain('orderSummaryExport.freeOrderNote')
    expect(text).not.toContain('¥0.00')
  })

  it('非无偿单缺少报价时，弹窗与导出文本均显示未记录', async () => {
    const summary = buildSummary()
    summary.order.pricing.finalPriceCents = null
    const w = mountDialog(summary)
    expect(w.text()).not.toContain('¥0.00')
    expect(w.text()).toContain('orderSummaryExport.finalPriceLabelorderSummaryExport.notRecorded')
    const copyBtn = w.findAll('button.ose-btn').find(b => b.text().includes('orderSummaryExport.copyBtn'))
    await copyBtn!.trigger('click')
    expect(clipboardWriteText.mock.calls[0]?.[0]).toContain('orderSummaryExport.finalPriceLabel：orderSummaryExport.notRecorded')
  })

  it('有偿单显示已记录金额；附加项计价与未计价分别呈现', () => {
    const w = mountDialog(buildSummary())
    const text = w.text()
    expect(text).toContain('¥200.00')
    expect(text).toContain('¥100.00')
    expect(text).toContain('¥15.00')
    expect(text).not.toContain('orderSummaryExport.freeOrderTag')
  })

  it('时区未确认：降级提示并仅显示原始日期，无逾期/倒计判断', () => {
    const w = mountDialog(buildSummary({ timezoneConfirmed: false }))
    const warning = w.find('.ose-tz-warning')
    expect(warning.exists()).toBe(true)
    expect(warning.text()).toContain('orderSummaryExport.timezoneUnconfirmedNote')
    expect(w.text()).toContain('2026-12-20')
    expect(w.text()).toContain('orderSummaryExport.timezoneUnconfirmed')
  })

  it('时区已确认：显示该单记录的时区，无降级提示', () => {
    const w = mountDialog(buildSummary({ timezoneConfirmed: true }))
    expect(w.find('.ose-tz-warning').exists()).toBe(false)
    expect(w.text()).toContain('Asia/Shanghai')
  })

  it('复制纯文本摘要：写入剪贴板，内容含关键事实且零敏感键', async () => {
    const w = mountDialog(buildSummary())
    const buttons = w.findAll('button.ose-btn')
    const copyBtn = buttons.find(b => b.text().includes('orderSummaryExport.copyBtn'))
    expect(copyBtn).toBeDefined()
    await copyBtn!.trigger('click')
    expect(clipboardWriteText).toHaveBeenCalledTimes(1)
    const s = clipboardWriteText.mock.calls[0]?.[0] ?? ''
    expect(s).not.toBe('')
    expect(s).toContain('拾绘示例站')
    expect(s).toContain('IG-20261209-0001')
    expect(s).toContain('本摘要仅反映本站留存的记录事实')
    expect(s).toContain('orderSummaryExport.timezoneUnconfirmedNote')
    // 脱敏红线：纯文本中绝不出现私密查单 token / 客户联系方式键
    expect(s).not.toContain('trackToken')
    expect(s).not.toContain('track_token')
    expect(s).not.toContain('clientQq')
  })

  it('下载摘要 (.txt)：Blob 本地生成并触发锚点下载，文件名含订单号', async () => {
    const w = mountDialog(buildSummary())
    const buttons = w.findAll('button.ose-btn')
    const downloadBtn = buttons.find(b => b.text().includes('orderSummaryExport.downloadBtn'))
    expect(downloadBtn).toBeDefined()
    vi.useFakeTimers()
    await downloadBtn!.trigger('click')
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    expect(anchorClick).toHaveBeenCalledTimes(1)
    expect(revokeObjectURL).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1000)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-url')
    expect(anchorClick).toHaveBeenCalled()
  })

  it('summary 为 null：显示空态且复制/下载禁用', async () => {
    const w = mountDialog(null)
    expect(w.text()).toContain('orderSummaryExport.empty')
    const disabled = w.findAll('button.ose-btn').filter(b => b.attributes('disabled') !== undefined)
    expect(disabled.length).toBe(2)
    const copyBtn = w.findAll('button.ose-btn').find(b => b.text().includes('orderSummaryExport.copyBtn'))
    await copyBtn!.trigger('click')
    expect(clipboardWriteText).not.toHaveBeenCalled()
  })
})
