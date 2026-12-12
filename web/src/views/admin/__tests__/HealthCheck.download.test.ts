// HealthCheck 诊断包下载：blob URL 延迟 60s 注销（PR #146 复审 N3）
// 同步 revoke 在非 Chromium 内核（Firefox / 旧 Safari / WKWebView）上可能让下载导航在消费 blob 前失去目标，
// 口径与 utils/download.ts 一致；本用例锁住「点击后不立即注销、60s 后才注销」。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const hoisted = vi.hoisted(() => ({
  getHealth: vi.fn(),
  getSystemVersion: vi.fn(),
  msgSuccess: vi.fn(),
  msgError: vi.fn(),
  resetSession: vi.fn()
}))

vi.mock('../../../api/index.js', () => ({
  adminApi: { getHealth: hoisted.getHealth, getSystemVersion: hoisted.getSystemVersion }
}))
vi.mock('../../../stores/artist.js', () => ({ useArtistStore: () => ({ resetSession: hoisted.resetSession }) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('element-plus', () => ({ ElMessage: { success: hoisted.msgSuccess, error: hoisted.msgError } }))

import HealthCheck from '../HealthCheck.vue'

const STUBS = {
  'el-card': { template: '<div><slot name="header" /><slot /></div>' },
  'el-button': {
    props: ['loading', 'disabled', 'type', 'text', 'size'],
    emits: ['click'],
    template: '<button :disabled="disabled" @click="$emit(\'click\')"><slot /></button>'
  },
  'el-tag': { template: '<span><slot /></span>' },
  'el-empty': { template: '<div />' },
  'el-icon': { template: '<i><slot /></i>' },
  'el-collapse-transition': { template: '<div><slot /></div>' }
}

function mountPage() {
  return mount(HealthCheck, { global: { stubs: STUBS, mocks: { $t: (key: string) => key } } })
}

describe('HealthCheck 诊断包下载', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    vi.useFakeTimers()
    hoisted.getSystemVersion.mockReset().mockRejectedValue(new Error('offline'))
    hoisted.getHealth.mockReset().mockResolvedValue({
      checks: [{ id: 'db', name: 'DB', status: 'ok', summary: 'ok', detail: {} }]
    })
    hoisted.msgSuccess.mockReset()
    hoisted.msgError.mockReset()
    fetchMock.mockReset().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: (k: string) => (k.toLowerCase() === 'content-disposition' ? 'attachment; filename="health-report-20261208.json"' : null) },
      blob: () => Promise.resolve(new Blob(['{}'], { type: 'application/json' }))
    })
    vi.stubGlobal('fetch', fetchMock)
    // happy-dom 未实现 createObjectURL/revokeObjectURL，直接注入（同 AdminActions.test.ts 手法）
    Object.defineProperty(URL, 'createObjectURL', { value: vi.fn(() => 'blob:mock-health'), configurable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
    delete (URL as unknown as { createObjectURL?: unknown }).createObjectURL
    delete (URL as unknown as { revokeObjectURL?: unknown }).revokeObjectURL
  })

  // F0124：服务端未回 Content-Disposition 时的兜底文件名用本地日，
  // 曾用 toISOString → 本地 0~8 点下载落前一天。
  it('无 Content-Disposition → 兜底文件名用本地日（本地凌晨不落 UTC 前一天）', async () => {
    // 本地 2026-12-13 00:30 → UTC 仍是 2026-12-12 16:30
    vi.setSystemTime(new Date(2026, 11, 13, 0, 30, 0))
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => null },
      blob: () => Promise.resolve(new Blob(['{}'], { type: 'application/json' }))
    })
    const anchors: HTMLAnchorElement[] = []
    const original = document.createElement.bind(document)
    const spy = vi.spyOn(document, 'createElement').mockImplementation(((tag: string, opts?: unknown) => {
      const el = original(tag, opts as ElementCreationOptions | undefined) as HTMLElement
      if (tag === 'a') anchors.push(el as HTMLAnchorElement)
      return el
    }) as typeof document.createElement)
    try {
      const wrapper = mountPage()
      await flushPromises()
      await wrapper.findAll('button').find(b => b.text().includes('admin.health.start'))!.trigger('click')
      await flushPromises()

      const dl = wrapper.findAll('button').find(b => b.text() === 'admin.health.download')
      expect(dl, '下载按钮必须渲染').toBeTruthy()
      await dl!.trigger('click')
      await flushPromises()

      expect(anchors).toHaveLength(1)
      expect(anchors[0].download).toBe('health-report-2026-12-13.json')
      wrapper.unmount()
    } finally {
      spy.mockRestore()
    }
  })

  it('下载后不立即注销 blob URL，60s 后才注销', async () => {
    const wrapper = mountPage()
    await flushPromises()
    // 先跑一次自检（无结果时下载按钮禁用）
    await wrapper.findAll('button').find(b => b.text().includes('admin.health.start'))!.trigger('click')
    await flushPromises()

    const dl = wrapper.findAll('button').find(b => b.text() === 'admin.health.download')
    expect(dl, '下载按钮必须渲染').toBeTruthy()
    expect(dl!.attributes('disabled')).toBeUndefined()
    await dl!.trigger('click')
    await flushPromises()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(hoisted.msgSuccess).toHaveBeenCalledWith('admin.health.downloaded')
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
    vi.advanceTimersByTime(60_000)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-health')
    wrapper.unmount()
  })
})
