// 2026-11-29 合规整改 U6：客户追踪页首次打开的一行告知
// 契约：地区与邮箱来自 GET /api/legal/info；站方信息未填全 → 整行隐藏（不在前端编造地区）；
//       每浏览器只显示一次（已读标记落 localStorage）。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'

const h = vi.hoisted(() => ({
  track: vi.fn(),
  refresh: vi.fn(),
  legalInfo: vi.fn()
}))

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
  artistApi: { refreshSignatures: vi.fn() },
  legalApi: { getInfo: h.legalInfo },
  adminSiteInfoApi: { get: vi.fn(), update: vi.fn() }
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
  default: { name: 'OrderTimeline', template: '<div />' }
}))
vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }
}))

import TrackOrder from '../TrackOrder.vue'
import { resetLegalInfoCache } from '../../../composables/useLegalInfo'

/** 最小查单响应（本文件只关心页头告知，其余按契约补齐形状） */
const TRACK = {
  orderNo: 'ALICE-001',
  status: 'wip',
  tierName: '半身',
  artistName: 'Alice',
  description: null,
  references: [],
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
  previews: [],
  revisionQuota: { limit: 0, used: 0, remaining: null }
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

async function settle() {
  await vi.advanceTimersByTimeAsync(0)
  await nextTick()
  await nextTick()
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  // 法务信息模块级缓存跨用例共享：不清会让上一个用例的「已配齐」污染本用例
  resetLegalInfoCache()
  h.track.mockReset()
  h.track.mockResolvedValue(TRACK)
  h.refresh.mockReset()
  h.refresh.mockResolvedValue({ urls: {} })
  h.legalInfo.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('TrackOrder 首访告知（U6）', () => {
  it('站方信息配齐：首访显示一行告知（含地区/邮箱），并记已读', async () => {
    h.legalInfo.mockResolvedValue({
      agreementVersion: '2026-11-29', effectiveAt: '2026-11-29',
      operatorName: '拾绘', contactEmail: 'hi@example.com', serverRegion: '美国', cloudProvider: 'Hetzner'
    })
    const wrapper = mountPage()
    await settle()

    const notice = wrapper.find('.track-legal-notice')
    expect(notice.exists()).toBe(true)
    const text = notice.text()
    expect(text).toContain('legal.trackNotice')
    expect(text).toContain('美国')
    expect(text).toContain('hi@example.com')
    expect(localStorage.getItem('huiyue_track_legal_notice_seen')).toBe('1')
    wrapper.unmount()
  })

  it('二次打开不再打扰（已读标记生效）', async () => {
    h.legalInfo.mockResolvedValue({
      agreementVersion: '2026-11-29', effectiveAt: '2026-11-29',
      operatorName: '拾绘', contactEmail: 'hi@example.com', serverRegion: '美国', cloudProvider: 'Hetzner'
    })
    localStorage.setItem('huiyue_track_legal_notice_seen', '1')
    const wrapper = mountPage()
    await settle()
    expect(wrapper.find('.track-legal-notice').exists()).toBe(false)
    wrapper.unmount()
  })

  it('站方信息未填全（地区或邮箱缺失）：整行不显示，也不写已读', async () => {
    h.legalInfo.mockResolvedValue({
      agreementVersion: '2026-11-29', effectiveAt: '2026-11-29',
      operatorName: '拾绘', contactEmail: null, serverRegion: null, cloudProvider: null
    })
    const wrapper = mountPage()
    await settle()
    expect(wrapper.find('.track-legal-notice').exists()).toBe(false)
    expect(localStorage.getItem('huiyue_track_legal_notice_seen')).toBeNull()
    wrapper.unmount()
  })
})
