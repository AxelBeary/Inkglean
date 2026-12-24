import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import OrderSummaryExportDialog from '../../components/artist/order/OrderSummaryExportDialog.vue'
import type { DesensitizedOrderSummaryV1 } from '../../api/types/order'
import en from '../../locales/en'

const mock = vi.hoisted(() => ({
  copyText: vi.fn()
}))

vi.mock('../../utils/clipboard', () => ({ copyText: mock.copyText }))

enableAutoUnmount(afterEach)

describe('Web Audit Wave 2 回归（2026-12-23）', () => {
  beforeEach(() => {
    mock.copyText.mockReset().mockResolvedValue(true)
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('OrderSummaryExportDialog 使用合法 <dl>、英文标点及安全下载文件名', async () => {
    const i18n = createI18n({ legacy: false, locale: 'en', messages: { en } })
    const summary: DesensitizedOrderSummaryV1 = {
      format: 'inkglean-order-summary-v1',
      siteName: 'Inkglean',
      recordSource: 'site_recorded_facts_only',
      generatedAt: '2026-12-23T00:00:00.000Z',
      disclaimer: 'Records only.',
      order: {
        orderNo: 'IG/2026:12*01',
        status: 'confirmed',
        tierName: 'Bust',
        artistName: 'Alice',
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-02T00:00:00.000Z',
        currentStageName: null,
        pricing: {
          isFreeOrder: false,
          finalPriceCents: 10000,
          paidTotalCents: 5000,
          extraItems: [{ name: 'Background', priceCents: 2000 }]
        },
        dateFact: {
          rawDeadline: '2026-12-30',
          rawStartDate: null,
          orderTimezone: null,
          timezoneConfirmed: false,
          calendarDayNote: 'Unconfirmed'
        },
        statements: []
      }
    }

    const w = mount(OrderSummaryExportDialog, {
      props: { visible: true, summary },
      global: {
        plugins: [i18n],
        stubs: {
          ElDialog: { template: '<div><slot /><slot name="footer" /></div>' },
          ElAlert: { template: '<div><slot /></div>' },
          ElTag: { template: '<span><slot /></span>' },
          ElButton: { template: '<button class="ose-btn"><slot /></button>' }
        }
      }
    })

    // 附加项使用 <dl> 而非裸 <div> 包裹 <dt>/<dd>
    expect(w.find('dl.ose-extras').exists()).toBe(true)

    // 英文模式下纯文本使用 ': ' 与 ' (...)'，不混入中文全角冒号/括号
    const buttons = w.findAll('button.ose-btn')
    await buttons[1]!.trigger('click')
    const copied = mock.copyText.mock.calls[0]?.[0] as string
    expect(copied).toContain(': Inkglean')
    expect(copied).not.toContain('：Inkglean')
    expect(copied).toContain(' (')

    // 下载文件名已清洗非法路径字符
    const downloads: string[] = []
    const origCreate = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      const el = origCreate(tag)
      if (tag === 'a') {
        Object.defineProperty(el, 'click', { value: () => { downloads.push((el as HTMLAnchorElement).download) } })
      }
      return el
    }) as typeof document.createElement)
    Object.defineProperty(URL, 'createObjectURL', { value: vi.fn(() => 'blob:mock'), configurable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true })
    vi.useFakeTimers()
    await buttons[2]!.trigger('click')
    expect(downloads).toEqual(['IG_2026_12_01-summary.txt'])
  })
})
