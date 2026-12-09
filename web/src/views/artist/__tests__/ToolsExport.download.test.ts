// ToolsExport 收入 CSV 导出：blob URL 延迟 60s 注销（PR #146 复审 N3）
// 同步 revoke 在非 Chromium 内核上可能让下载在消费 blob 前失去目标（口径同 utils/download.ts）。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const hoisted = vi.hoisted(() => ({
  getIncomeSummary: vi.fn(),
  msgSuccess: vi.fn(),
  msgError: vi.fn(),
  resetSession: vi.fn()
}))

vi.mock('../../../api/index.js', () => ({ artistApi: { getIncomeSummary: hoisted.getIncomeSummary } }))
vi.mock('../../../stores/artist.js', () => ({ useArtistStore: () => ({ resetSession: hoisted.resetSession }) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('element-plus', () => ({ ElMessage: { success: hoisted.msgSuccess, error: hoisted.msgError } }))
vi.mock('../../../components/artist/IncomeTrendCharts.vue', () => ({
  default: { name: 'IncomeTrendCharts', template: '<div />' }
}))

import ToolsExport from '../ToolsExport.vue'

const STUBS = {
  'el-form': { template: '<form><slot /></form>' },
  'el-date-picker': { template: '<div />' },
  'el-alert': { template: '<div class="alert-stub"><slot /></div>' },
  'el-button': {
    props: ['loading', 'disabled', 'type'],
    emits: ['click'],
    template: '<button type="button" :disabled="disabled" @click="$emit(\'click\')"><slot /></button>'
  }
}

describe('ToolsExport 收入 CSV 导出', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    vi.useFakeTimers()
    hoisted.getIncomeSummary.mockReset().mockResolvedValue({ orderIncomeCents: 0, standaloneIncomeCents: 0, totalCents: 0 })
    hoisted.msgSuccess.mockReset()
    hoisted.msgError.mockReset()
    fetchMock.mockReset().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: (k: string) => (k.toLowerCase() === 'content-disposition' ? 'attachment; filename="income-20261201-20261208.csv"' : null) },
      // 表头 + 一行数据：不触发「空数据」分支
      text: () => Promise.resolve('date,amount\r\n2026-12-01,100\r\n')
    })
    vi.stubGlobal('fetch', fetchMock)
    Object.defineProperty(URL, 'createObjectURL', { value: vi.fn(() => 'blob:mock-income'), configurable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
    delete (URL as unknown as { createObjectURL?: unknown }).createObjectURL
    delete (URL as unknown as { revokeObjectURL?: unknown }).revokeObjectURL
  })

  it('导出后不立即注销 blob URL，60s 后才注销', async () => {
    const wrapper = mount(ToolsExport, { global: { stubs: STUBS, mocks: { $t: (key: string) => key } } })
    await flushPromises()

    const btn = wrapper.findAll('button').find(b => b.text().includes('toolsExport.exportBtn'))
    expect(btn, '导出按钮必须渲染').toBeTruthy()
    await btn!.trigger('click')
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(hoisted.msgSuccess).toHaveBeenCalledWith('toolsExport.downloaded')
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
    vi.advanceTimersByTime(60_000)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-income')
    wrapper.unmount()
  })
})
