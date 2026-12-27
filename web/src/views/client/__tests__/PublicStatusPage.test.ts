// REQ-045 §7 / T22：公开服务状态页（/status）组件测试（五条探针展示 / 过期标签 / 异常态诚实报错与重试）
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import zhCN from '../../../locales/zh-CN'
import type { PublicStatusSnapshot } from '../../../api/types'

const getStatusMock = vi.hoisted(() => vi.fn())

vi.mock('../../../api/modules/site-capabilities', () => ({
  publicStatusApi: { get: getStatusMock }
}))

import PublicStatusPage from '../PublicStatusPage.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  messages: { 'zh-CN': zhCN }
})

function makeSnapshot(overrides: Partial<PublicStatusSnapshot> = {}): PublicStatusSnapshot {
  return {
    status: 'operational',
    checkedAt: new Date().toISOString(),
    source: 'in-app-probe',
    services: [
      { id: 'showcase', status: 'operational', latencyMs: 2 },
      { id: 'order', status: 'operational', latencyMs: 3 },
      { id: 'track', status: 'operational', latencyMs: 1 },
      { id: 'upload', status: 'operational', latencyMs: 4 },
      { id: 'delivery', status: 'operational', latencyMs: 2 }
    ],
    ...overrides
  }
}

function mountPage() {
  return mount(PublicStatusPage, {
    global: {
      plugins: [i18n],
      stubs: { RouterLink: { template: '<a><slot /></a>' } }
    }
  })
}

describe('PublicStatusPage（/status 公开服务状态页）', () => {
  beforeEach(() => {
    getStatusMock.mockReset().mockResolvedValue(makeSnapshot())
  })

  it('正常渲染五条核心服务探针、新鲜度标签与站内自检边界说明', async () => {
    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.find('[data-overall-status="operational"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-service-id]').map(n => n.attributes('data-service-id'))).toEqual([
      'showcase', 'order', 'track', 'upload', 'delivery'
    ])
    expect(wrapper.find('.ps-freshness').classes()).not.toContain('is-stale')
    expect(wrapper.find('.ps-scope-note').text()).toContain(zhCN.publicStatus.scopeNote)
  })

  it('快照超过 5 分钟标为已过期（绝不冒充新鲜）；降级状态如实呈现', async () => {
    const oldTime = new Date(Date.now() - 10 * 60_000).toISOString()
    getStatusMock.mockResolvedValueOnce(makeSnapshot({
      status: 'degraded',
      checkedAt: oldTime,
      services: [
        { id: 'showcase', status: 'operational', latencyMs: 2 },
        { id: 'order', status: 'operational', latencyMs: 3 },
        { id: 'track', status: 'operational', latencyMs: 1 },
        { id: 'upload', status: 'degraded', latencyMs: 12 },
        { id: 'delivery', status: 'operational', latencyMs: 2 }
      ]
    }))
    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.find('[data-overall-status="degraded"]').exists()).toBe(true)
    expect(wrapper.find('[data-service-id="upload"]').attributes('data-service-status')).toBe('degraded')
    expect(wrapper.find('.ps-freshness').classes()).toContain('is-stale')
  })

  it('接口不可达时展示异常横幅（不冒充绿灯），点重试可恢复', async () => {
    getStatusMock.mockRejectedValueOnce(new Error('offline'))
    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
    expect(wrapper.find('[data-overall-status]').exists()).toBe(false)

    await wrapper.find('[role="alert"] button').trigger('click')
    await flushPromises()

    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.find('[data-overall-status="operational"]').exists()).toBe(true)
  })
})
