// issue #188-9 回归：客户端查单页「无偿订单」徽标（产品拍板：finalPriceCents == null = 无偿）。
// 旧实现只给 0 元单（=== 0）做了显式徽标，null 价整块价格区不渲染 → 客户看到空白，误以为漏了价格/收款。
// 口径：null → 「无偿订单 / 无需收款」徽标，不显示金额与付款进度；0 元单仍走既有 zeroOrder 口径。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import zhCN from '../../../locales/zh-CN'

const h = vi.hoisted(() => ({ track: vi.fn(), refresh: vi.fn() }))

vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { subdomain: 'alice' }, query: { no: 'ALICE-001', token: 'tok-1' } }),
  useRouter: () => ({ replace: vi.fn() }),
  onBeforeRouteLeave: () => {},
  onBeforeRouteUpdate: () => {}
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key)
  })
}))

vi.mock('../../../api/index.js', () => ({
  orderApi: { track: h.track, refreshTrackSignatures: h.refresh },
  legalApi: { getInfo: () => Promise.resolve(null), getVersion: () => Promise.resolve(null) },
  artistApi: { refreshSignatures: vi.fn() }
}))

vi.mock('../../../composables/useArtistPublicProfile.js', () => ({
  fetchArtistPublicProfile: () => Promise.resolve(null)
}))
vi.mock('../../../composables/usePalette.js', () => ({ usePalette: () => {} }))
vi.mock('../../../composables/useOneTimeDownload.js', () => ({
  confirmOneTimeDownload: vi.fn(),
  downloadOneTimeFile: vi.fn()
}))
vi.mock('../../../components/client/ClientFloatingActions.vue', () => ({
  default: { name: 'ClientFloatingActions', template: '<div />' }
}))
vi.mock('../../../components/shared/OrderTimeline.vue', () => ({
  default: { name: 'OrderTimeline', template: '<div />' }
}))
vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }
}))

import TrackOrder from '../TrackOrder.vue'

/** 查单响应（字段对齐契约；本文件只关心价格口径） */
function buildTrack(overrides: Record<string, unknown> = {}) {
  return {
    orderNo: 'ALICE-001',
    status: 'wip',
    tierName: '半身',
    artistName: 'Alice',
    description: null,
    references: [] as unknown[],
    position: null,
    total: null,
    workflowStages: [],
    currentStageId: null,
    currentStageName: null,
    deliverables: [],
    extraItems: [],
    finalPriceCents: null,
    paidTotalCents: 0,
    installments: [],
    payments: [],
    deadline: null,
    queueZone: 'formal',
    queueDisplay: null,
    createdAt: '2026-11-01 10:00',
    updatedAt: '2026-11-02 10:00',
    previews: [] as unknown[],
    revisionQuota: { limit: 0, used: 0, remaining: null },
    ...overrides
  }
}

function mountPage() {
  return mount(TrackOrder, {
    global: {
      mocks: {
        $t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
        $router: { push: vi.fn() }
      },
      stubs: {
        'el-page-header': { template: '<div><slot name="title" /><slot /></div>' },
        'el-card': { template: '<div><slot name="header" /><slot /></div>' },
        'el-form': { template: '<form><slot /></form>' },
        'el-form-item': { template: '<div><slot /></div>' },
        'el-input': true,
        'el-button': { template: '<button><slot /></button>' },
        'el-tag': { template: '<span><slot /></span>' },
        'el-descriptions': { template: '<div><slot /></div>' },
        'el-descriptions-item': { template: '<div><slot /></div>' },
        'el-alert': { template: '<div><slot /></div>' },
        'el-steps': { template: '<div><slot /></div>' },
        'el-step': { template: '<div />' },
        'el-progress': { template: '<div />' },
        'el-dialog': { template: '<div><slot /></div>' }
      }
    }
  })
}

/** fake timers 下等 onMounted 自动查询落地 */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0)
  await nextTick()
}

beforeEach(() => {
  vi.useFakeTimers()
  h.track.mockReset()
  h.refresh.mockReset()
  h.refresh.mockResolvedValue({ urls: {} })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('TrackOrder 无偿订单徽标（#188-9）', () => {
  it('finalPriceCents = null → 渲染「无偿订单」徽标，不显示金额与付款进度', async () => {
    h.track.mockResolvedValue(buildTrack({ finalPriceCents: null, paidTotalCents: 0, installments: [] }))
    const wrapper = mountPage()
    await settle()

    const block = wrapper.find('.price-block')
    expect(block.exists()).toBe(true)
    // 无偿徽标（文案经 t 原样返回 key，源文案另断言含「无偿」）
    expect(block.text()).toContain('track.freeOrder')
    expect(block.text()).toContain('track.freeOrderHint')
    expect(zhCN.track.freeOrder).toContain('无偿')
    expect(zhCN.track.freeOrderHint).toContain('无需收款')

    // 不显示金额行、0 元徽标与付款进度条
    expect(block.find('.final-price-row').exists()).toBe(false)
    expect(block.find('.pay-progress').exists()).toBe(false)
    expect(block.text()).not.toContain('track.zeroOrder')
    expect(block.text()).not.toContain('¥')

    wrapper.unmount()
  })

  it('finalPriceCents = 0 仍是「0 元订单」口径，不被误判为无偿', async () => {
    h.track.mockResolvedValue(buildTrack({ finalPriceCents: 0, paidTotalCents: 0, installments: [] }))
    const wrapper = mountPage()
    await settle()

    const block = wrapper.find('.price-block')
    expect(block.text()).toContain('track.zeroOrder')
    expect(block.text()).not.toContain('track.freeOrder')
    // 0 元单仍显示金额行（¥0.00），付款进度不显示
    expect(block.find('.final-price-row').exists()).toBe(true)
    expect(block.find('.pay-progress').exists()).toBe(false)

    wrapper.unmount()
  })
})
