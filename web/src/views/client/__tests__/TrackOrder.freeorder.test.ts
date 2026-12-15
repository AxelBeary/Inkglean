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
vi.mock('../../../composables/useArtistAccent.js', () => ({ useArtistAccent: () => {} }))
vi.mock('../../../composables/useOneTimeDownload.js', () => ({
  confirmOneTimeDownload: vi.fn(),
  downloadOneTimeFile: vi.fn()
}))
vi.mock('../../../components/client/ClientFloatingActions.vue', () => ({
  default: { name: 'ClientFloatingActions', template: '<div />' }
}))
vi.mock('../../../components/shared/OrderTimeline.vue', () => ({
  default: {
    name: 'OrderTimeline',
    props: ['stages', 'currentStageId'],
    template: '<div class="timeline-probe" :data-current-stage-id="currentStageId"><span v-for="stage in stages" :key="stage.id">{{ stage.name }}</span></div>'
  }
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
        'el-input': { template: '<input @input="$emit(\'update:modelValue\', $event.target.value)" />' },
        'el-button': { props: ['type', 'nativeType'], template: '<button :type="nativeType"><slot /></button>' },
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

  it('finalPriceCents = 0 仍是「0 元订单」口径，票据显示¥0而不是无偿', async () => {
    h.track.mockResolvedValue(buildTrack({ finalPriceCents: 0, paidTotalCents: 0, installments: [] }))
    const wrapper = mountPage()
    await settle()

    const block = wrapper.find('.price-block')
    expect(block.text()).toContain('track.zeroOrder')
    expect(block.text()).not.toContain('track.freeOrder')
    // 0 元单仍显示金额行（¥0.00），付款进度不显示
    expect(block.find('.final-price-row').exists()).toBe(true)
    expect(block.find('.pay-progress').exists()).toBe(false)
    expect(wrapper.find('.track-receipt').text()).toContain('track.receiptTotal')
    expect(wrapper.find('.track-receipt').text()).toContain('¥0.00')
    expect(wrapper.find('.track-receipt').text()).not.toContain('track.freeOrder')

    wrapper.unmount()
  })

  it('无偿订单的只读收据沿用无偿口径，不把空价伪装成¥0', async () => {
    h.track.mockResolvedValue(buildTrack({ finalPriceCents: null, paidTotalCents: 0, installments: [] }))
    const wrapper = mountPage()
    await settle()

    const receipt = wrapper.find('.track-receipt')
    expect(receipt.text()).toContain('track.freeOrder')
    expect(receipt.text()).not.toContain('¥0')
    expect(receipt.text()).not.toContain('track.receiptPaid')
    expect(receipt.text()).not.toContain('track.receiptRemaining')
    wrapper.unmount()
  })

  it('结果先给交付与当前阶段，订单资料放在进度之后', async () => {
    h.track.mockResolvedValue(buildTrack({
      position: 2,
      total: 4,
      deliverables: [{ id: 7, fileName: 'finished.png', downloadLocked: true }]
    }))
    const wrapper = mountPage()
    await settle()

    const main = wrapper.find('.deliverables').element
    const timeline = wrapper.find('.timeline-block').element
    const metadata = wrapper.find('.order-meta').element
    expect(main.compareDocumentPosition(timeline) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(timeline.compareDocumentPosition(metadata) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(wrapper.find('.timeline-probe').attributes('data-current-stage-id')).toBe('3')
    expect(wrapper.find('.stage-progress-label').text()).toContain('track.stepWip')
    expect(wrapper.find('.stage-progress-label').text()).toContain('"current":3')
    expect(wrapper.find('.stage-progress-label').text()).toContain('"total":5')
    expect(wrapper.find('.position-info').text()).toContain('track.positionText')
    wrapper.unmount()
  })

  it('粘贴链接按回车时，表单提交与键盘抬起只发一次请求', async () => {
    h.track.mockResolvedValue(buildTrack())
    const wrapper = mountPage()
    await settle()
    await wrapper.findAll('button').find(button => button.text() === 'track.otherOrder')!.trigger('click')
    h.track.mockClear()
    const input = wrapper.get('form input')
    const button = wrapper.get('form button')
    await input.setValue('?no=DEMO&token=demo')
    await wrapper.get('form').trigger('submit')
    await input.trigger('keyup.enter')
    expect(h.track).toHaveBeenCalledTimes(1)
    expect(button.attributes('type')).toBe('submit')
    wrapper.unmount()
  })

  it.each([
    { queuePosition: 2, expected: 'track.queuedPosition:{"pos":2}' },
    { queuePosition: null, expected: 'track.queued' }
  ])('候补只显示一条排队提示，位次 $queuePosition', async ({ queuePosition, expected }) => {
    h.track.mockResolvedValue(buildTrack({
      status: 'pending', queueZone: 'buffer', queueStatus: 'queued', queuePosition,
      position: queuePosition, total: queuePosition ? 4 : null
    }))
    const wrapper = mountPage()
    await settle()
    expect(wrapper.findAll('.position-info').map(row => row.text())).toEqual([expected])
    wrapper.unmount()
  })

  it('自定义流程保留画师节点名与服务端当前阶段 ID', async () => {
    h.track.mockResolvedValue(buildTrack({
      workflowStages: [{ id: 21, name: '线稿', sortOrder: 1 }, { id: 22, name: '上色', sortOrder: 2 }],
      currentStageId: 22,
      currentStageName: '上色'
    }))
    const wrapper = mountPage()
    await settle()

    expect(wrapper.find('.timeline-probe').text()).toContain('线稿')
    expect(wrapper.find('.timeline-probe').text()).toContain('上色')
    expect(wrapper.find('.timeline-probe').attributes('data-current-stage-id')).toBe('22')
    expect(wrapper.find('.stage-progress-label').text()).toContain('"name":"上色"')
    expect(wrapper.find('.stage-progress-label').text()).toContain('"current":2')
    expect(wrapper.find('.stage-progress-label').text()).toContain('"total":2')
    wrapper.unmount()
  })
})
