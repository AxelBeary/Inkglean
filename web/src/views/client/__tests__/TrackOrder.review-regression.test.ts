import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick, ref } from 'vue'

const h = vi.hoisted(() => ({ track: vi.fn(), refresh: vi.fn(), summary: vi.fn() }))

vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { subdomain: 'alice' }, query: { no: 'ALICE-001', token: 'tok-1' } }),
  useRouter: () => ({ replace: vi.fn() }),
  onBeforeRouteLeave: () => {},
  onBeforeRouteUpdate: () => {}
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    locale: ref('zh-CN'),
    t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key)
  })
}))

vi.mock('../../../api/index.js', () => ({
  orderApi: { track: h.track, refreshTrackSignatures: h.refresh, getTrackSummary: h.summary },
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

/** 满足查单页渲染的最小响应，摘要请求独立控制完成时点。 */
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
        'el-button': { props: ['type', 'nativeType', 'loading'], template: '<button :type="nativeType" :data-loading="loading"><slot /></button>' },
        'el-tag': { template: '<span><slot /></span>' },
        'el-descriptions': { template: '<div><slot /></div>' },
        'el-descriptions-item': { template: '<div><slot /></div>' },
        'el-alert': { template: '<div><slot /></div>' },
        'el-steps': { template: '<div><slot /></div>' },
        'el-step': { template: '<div />' },
        'el-progress': { template: '<div />' },
        'el-dialog': { template: '<div><slot /></div>' },
        OrderSummaryExportDialog: { props: ['visible', 'summary'], template: '<div class="summary-probe" :data-visible="visible">{{ summary?.order?.orderNo }}</div>' }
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
  localStorage.clear()
  h.summary.mockReset()
  h.track.mockReset()
  h.refresh.mockReset()
  h.refresh.mockResolvedValue({ urls: {} })
})

afterEach(() => {
  vi.useRealTimers()
})


describe('TrackOrder 摘要请求在切单后复位', () => {
  it.each(['resolve', 'reject'] as const)('切单后可立即导出新订单，旧请求 %s 不改变新请求状态', async outcome => {
    let finishOld!: (value: unknown) => void
    let failOld!: (error: Error) => void
    let finishNew!: (value: unknown) => void
    h.summary.mockImplementationOnce(() => new Promise((resolve, reject) => { finishOld = resolve; failOld = reject }))
      .mockImplementationOnce(() => new Promise(resolve => { finishNew = resolve }))
    h.track.mockResolvedValueOnce(buildTrack()).mockResolvedValueOnce(buildTrack({ orderNo: 'ALICE-002' }))
    const wrapper = mountPage()
    await settle()
    const summaryButton = () => wrapper.findAll('button').find(button => button.text() === 'orderDetail.exportSummaryBtn')!
    await summaryButton().trigger('click')
    expect(h.summary).toHaveBeenCalledTimes(1)
    await wrapper.findAll('button').find(button => button.text() === 'track.otherOrder')!.trigger('click')
    await wrapper.get('form input').setValue('?no=ALICE-002&token=tok-2')
    await wrapper.get('form').trigger('submit')
    await settle()
    expect(summaryButton().attributes('data-loading')).toBe('false')
    await summaryButton().trigger('click')
    expect(h.summary).toHaveBeenNthCalledWith(2, 'ALICE-002', 'tok-2', 'zh-CN')
    if (outcome === 'resolve') finishOld({ order: { orderNo: 'ALICE-001' } })
    else failOld(new Error('old request failed'))
    await settle()
    expect(summaryButton().attributes('data-loading')).toBe('true')
    expect(wrapper.get('.summary-probe').attributes('data-visible')).toBe('false')
    finishNew({ order: { orderNo: 'ALICE-002' } })
    await settle()
    expect(summaryButton().attributes('data-loading')).toBe('false')
    expect(wrapper.get('.summary-probe').attributes('data-visible')).toBe('true')
    expect(wrapper.get('.summary-probe').text()).toBe('ALICE-002')
    wrapper.unmount()
  })
})
