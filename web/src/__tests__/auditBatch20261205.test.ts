// 2026-12-05 Web 审计修复批次回归测试（纯新增，不改动任何既有测试文件）
// 覆盖：A07-01 内置浏览器识别与 DeliveryPage/useTrackDownloads 拦截、
//       A06-01 changePriority 同步 version & PreviewPanel settings-updated、
//       A05-01 useOrderForm 300ms 防抖窗旧报价不覆写 priceStale、
//       A05-02 customAddonsTotal 整数分求和精度、
//       A05-04 useSignatureRefresh pageshow(persisted) 与 online 补刷、
//       A05-05 http buildUrl 过滤 NaN/Infinity、
//       A06-02 QueueCardSlideCancel pointercancel 处理、
//       A07-03 PortalSplit 动态响应 matchMedia change 与 resize
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { defineComponent, h as vh, nextTick, ref } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import zhCN from '../locales/zh-CN'
import en from '../locales/en'

const h = vi.hoisted(() => ({
  delivery: vi.fn(),
  downloadStart: vi.fn(),
  downloadConfirm: vi.fn(),
  downloadAsset: vi.fn(),
  updatePriority: vi.fn(),
  getOrderPreviews: vi.fn(),
  updateOrderPreviewSettings: vi.fn(),
  refreshSignatures: vi.fn(),
  getProfile: vi.fn(),
  getWorkflow: vi.fn(),
  getPricing: vi.fn(),
  getPublicStyles: vi.fn(),
  calculateStylePrice: vi.fn(),
  validateDiscount: vi.fn(),
  createOrder: vi.fn(),
  push: vi.fn(),
  msgSuccess: vi.fn(),
  msgWarning: vi.fn(),
  msgError: vi.fn()
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { subdomain: 'alice', orderNo: 'ALICE-001' }, query: { token: 'tok-123' } }),
  useRouter: () => ({ push: h.push })
}))

vi.mock('vue-i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-i18n')>()
  return {
    ...actual,
    useI18n: () => ({
      locale: { value: 'zh-CN' },
      t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key)
    })
  }
})

vi.mock('element-plus', () => ({
  ElMessage: { success: h.msgSuccess, warning: h.msgWarning, error: h.msgError, info: vi.fn() },
  ElMessageBox: { confirm: vi.fn(), alert: vi.fn() }
}))

vi.mock('../api/index', () => ({
  orderApi: {
    delivery: h.delivery,
    deliveryDownloadStart: h.downloadStart,
    deliveryDownloadConfirm: h.downloadConfirm,
    create: h.createOrder
  },
  artistApi: {
    updatePriority: h.updatePriority,
    getOrderPreviews: h.getOrderPreviews,
    updateOrderPreviewSettings: h.updateOrderPreviewSettings,
    refreshSignatures: h.refreshSignatures
  },
  artistPublicApi: {
    getProfile: h.getProfile,
    getWorkflow: h.getWorkflow,
    getPricing: h.getPricing,
    getPublicStyles: h.getPublicStyles,
    calculateStylePrice: h.calculateStylePrice,
    validateDiscount: h.validateDiscount
  },
  legalApi: {
    getInfo: () => Promise.resolve(null),
    getVersion: () => Promise.resolve(null)
  },
  uploadApi: {
    reference: vi.fn(),
    signReferences: vi.fn(),
    preview: vi.fn()
  }
}))

vi.mock('../composables/useArtistPublicProfile', () => ({
  fetchArtistPublicProfile: () => Promise.resolve({ name: 'Alice', subdomain: 'alice', rules: '', status: 'open' })
}))

vi.mock('../composables/usePalette', () => ({
  usePalette: () => {}
}))

vi.mock('../composables/usePasteUpload', async () => {
  const { ref: vueRef } = await import('vue')
  return {
    usePasteUpload: () => ({ isPasteUploading: vueRef(false), pasteError: vueRef('') })
  }
})

vi.mock('../utils/download', () => ({
  downloadAsset: h.downloadAsset
}))

vi.mock('../utils/sanitize', () => ({
  sanitizeHtml: (html: string) => html || ''
}))

vi.mock('../utils/track', () => ({
  trackEvent: vi.fn(),
  getAnonToken: () => Promise.resolve('anon-token-test'),
  getFreshAnonToken: () => Promise.resolve('anon-token-fresh-test')
}))

import '../i18n/index'
import { detectInAppBrowser, isInAppBrowser } from '../utils/inAppBrowser'
import { composeWatermarked } from '../utils/watermark'
import { getJson } from '../api/modules/http'
import { useTrackDownloads } from '../composables/useTrackDownloads'
import { useOrderActions, type OrderDetailState } from '../composables/useOrderActions'
import { useOrderForm } from '../composables/useOrderForm'
import { useManualOrderPricing } from '../composables/useManualOrderPricing'
import {
  useSignatureRefresh,
  __resetCrossInstanceWarnForTest,
  VISIBLE_REFRESH_THRESHOLD_MS
} from '../composables/useSignatureRefresh'
import DeliveryPage from '../views/client/DeliveryPage.vue'
import PreviewPanel from '../components/artist/order/PreviewPanel.vue'
import QueueCardSlideCancel from '../components/artist/queue/list/QueueCardSlideCancel.vue'
import PortalSplit from '../components/portal/PortalSplit.vue'
import type { PublicArtStyle, StylePriceResult } from '../api/types'

const ORIGINAL_UA = navigator.userAgent
const ORIGINAL_INNER_W = window.innerWidth
const ORIGINAL_INNER_H = window.innerHeight

function setUserAgent(ua: string) {
  Object.defineProperty(navigator, 'userAgent', { configurable: true, value: ua })
}

const BUTTON_STUB = {
  props: ['loading', 'disabled', 'type', 'size'],
  emits: ['click'],
  template: '<button type="button" @click="$emit(\'click\')"><slot /></button>'
}

function makeStylePrice(totalCents: number): StylePriceResult {
  return {
    styleName: '厚涂',
    sizeName: '头像',
    baseCents: totalCents,
    fixedAddonItems: [],
    percentAddonItems: [],
    subtotalCents: totalCents,
    usage: null,
    rush: null,
    afterMultipliersCents: totalCents,
    discount: null,
    totalCents
  }
}

const MOCK_STYLES: PublicArtStyle[] = [
  {
    id: 11,
    name: '厚涂',
    description: null,
    cover_image: null,
    sort_order: 1,
    sizes: [
      {
        id: 111, name: '头像', base_price: 80, sort_order: 1,
        image: null, image_artwork_id: null, artwork_image_path: null,
        description: null, work_days: null, free_revisions: 0,
        display_status: 'available', addons: []
      },
      {
        id: 112, name: '全身', base_price: 200, sort_order: 2,
        image: null, image_artwork_id: null, artwork_image_path: null,
        description: null, work_days: null, free_revisions: 0,
        display_status: 'available', addons: []
      }
    ]
  },
  {
    id: 12,
    name: '线稿',
    description: null,
    cover_image: null,
    sort_order: 2,
    sizes: [
      {
        id: 121, name: '头像', base_price: 50, sort_order: 1,
        image: null, image_artwork_id: null, artwork_image_path: null,
        description: null, work_days: null, free_revisions: 0,
        display_status: 'available', addons: []
      }
    ]
  }
]

beforeEach(() => {
  sessionStorage.clear()
  setUserAgent(ORIGINAL_UA)
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: ORIGINAL_INNER_W })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: ORIGINAL_INNER_H })
  __resetCrossInstanceWarnForTest()
  vi.clearAllMocks()
  h.delivery.mockResolvedValue({
    orderNo: 'ALICE-001',
    artistName: 'Alice',
    deliverables: [
      { id: 7, fileName: 'final.png', fileSize: 1024, downloadLocked: false, downloadPending: false }
    ]
  })
  h.downloadStart.mockResolvedValue({ url: 'https://example.test/signed', confirmationToken: 'tok-c' })
  h.downloadConfirm.mockResolvedValue({ success: true })
  h.downloadAsset.mockResolvedValue(undefined)
  h.getWorkflow.mockResolvedValue({ stages: [] })
  h.getPricing.mockResolvedValue({ styles: [], installments: [], discountEnabled: false })
  h.getPublicStyles.mockResolvedValue(MOCK_STYLES)
  h.refreshSignatures.mockResolvedValue({ urls: {} })
  h.getOrderPreviews.mockResolvedValue({
    previewVisibleToClient: false,
    freeRevisionLimit: 0,
    revisionUsed: 0,
    previews: []
  })
  h.updateOrderPreviewSettings.mockResolvedValue({
    previewVisibleToClient: true,
    freeRevisionLimit: 2
  })
})

afterEach(() => {
  setUserAgent(ORIGINAL_UA)
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: ORIGINAL_INNER_W })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: ORIGINAL_INNER_H })
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('A07-01: 内置浏览器识别与一次性下载拦截', () => {
  it('detectInAppBrowser 准确区分微信 / 手 Q / 微博与独立浏览器', () => {
    const wechatIos = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.45'
    const wechatAndroid = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/116.0.0.0 Mobile MQQBrowser/6.2 TBS/046512 Safari/537.36 MicroMessenger/8.0.42'
    const qqIos = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 QQ/9.0.10.608'
    const qqAndroid = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/109.0.0.0 Mobile MQQBrowser/6.2 TBS/046512 Safari/537.36 V1_AND_SQ_8.9.70 QQ/8.9.70.11675'
    const weiboUa = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Weibo (iPhone14,2__weibo__14.0.0)'
    const standaloneQqBrowser = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/109.0.5414.86 MQQBrowser/14.2 Mobile Safari/537.36'
    const chromeUa = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
    const safariUa = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'

    expect(detectInAppBrowser(wechatIos)).toBe('wechat')
    expect(detectInAppBrowser(wechatAndroid)).toBe('wechat')
    expect(detectInAppBrowser(qqIos)).toBe('qq')
    expect(detectInAppBrowser(qqAndroid)).toBe('qq')
    expect(detectInAppBrowser(weiboUa)).toBe('weibo')
    expect(isInAppBrowser(wechatIos)).toBe(true)
    expect(isInAppBrowser(qqAndroid)).toBe(true)
    expect(isInAppBrowser(weiboUa)).toBe(true)

    expect(detectInAppBrowser(standaloneQqBrowser)).toBeNull()
    expect(detectInAppBrowser(chromeUa)).toBeNull()
    expect(detectInAppBrowser(safariUa)).toBeNull()
    expect(isInAppBrowser(chromeUa)).toBe(false)
    expect(isInAppBrowser(safariUa)).toBe(false)
  })

  it('inAppBrowser 中英文词条键集完全成对', () => {
    expect(Object.keys(zhCN.inAppBrowser).sort()).toEqual(Object.keys(en.inAppBrowser).sort())
  })

  it('DeliveryPage 在微信 UA 下拦截下载、弹出引导且零调用 deliveryDownloadStart', async () => {
    setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 MicroMessenger/8.0.45')
    const wrapper = mount(DeliveryPage, {
      global: {
        mocks: {
          $t: (key: string) => key,
          $router: { push: vi.fn() }
        },
        stubs: {
          'el-page-header': { template: '<div><slot name="title" /><slot /></div>' },
          'el-card': { template: '<div><slot name="header" /><slot /></div>' },
          'el-form': true,
          'el-form-item': { template: '<div><slot /></div>' },
          'el-input': true,
          'el-button': BUTTON_STUB,
          'el-tag': { template: '<span><slot /></span>' },
          'el-result': true
        },
        directives: { loading: {} }
      }
    })
    await flushPromises()

    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    const downloadBtn = wrapper.findAll('button').find(b => b.text() === 'delivery.download')
    expect(downloadBtn).toBeTruthy()
    await downloadBtn!.trigger('click')
    await flushPromises()

    expect(wrapper.find('[role="dialog"]').exists()).toBe(true)
    expect(h.downloadStart).not.toHaveBeenCalled()
    expect(h.downloadAsset).not.toHaveBeenCalled()
    expect(h.downloadConfirm).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('useTrackDownloads 在手 Q UA 下拦截下载、置位弹窗状态且不消耗 nonce', async () => {
    setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 QQ/9.0.10.608')
    let downloads!: ReturnType<typeof useTrackDownloads>
    const wrapper = mount(defineComponent({
      setup() {
        downloads = useTrackDownloads()
        return () => vh('div')
      }
    }))
    downloads.showDownloadOrder({ orderNo: 'ALICE-001', token: 'tok-123' })
    await downloads.downloadDeliverable(7, 'final.png')

    expect(downloads.inAppBrowserBlocked.value).toBe(true)
    expect(h.downloadStart).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})

describe('A05-01: useOrderForm 300ms 防抖窗内旧报价不覆写 priceStale', () => {
  it('切换尺寸后在 300ms 防抖窗内旧报价返回被丢弃，priceBlocking 维持 true', async () => {
    vi.useFakeTimers()
    const resolvers: Array<(v: StylePriceResult) => void> = []
    h.calculateStylePrice.mockImplementation(() => new Promise<StylePriceResult>((resolve) => {
      resolvers.push(resolve)
    }))

    let of!: ReturnType<typeof useOrderForm>
    const wrapper = mount(defineComponent({
      setup() {
        const formRef = ref(null)
        of = useOrderForm('alice', formRef)
        return () => vh('div')
      }
    }))
    await flushPromises()

    // 选画风 11 + 尺寸 111 → 300ms 后发起第 1 次报价请求（在途）
    of.selectStyle(11)
    of.selectSize(111)
    await vi.advanceTimersByTimeAsync(300)
    expect(h.calculateStylePrice).toHaveBeenCalledTimes(1)
    expect(of.priceBlocking.value).toBe(true)

    // 第 1 次报价尚未返回时，立刻切换尺寸 112（进入新的 300ms 防抖窗）
    of.selectSize(112)
    await vi.advanceTimersByTimeAsync(100)
    expect(h.calculateStylePrice).toHaveBeenCalledTimes(1)

    // 旧请求在 300ms 防抖窗内迟到返回 → 必须被 seq 丢弃，绝不覆写预览价或清掉 priceStale
    resolvers[0](makeStylePrice(8000))
    await flushPromises()
    expect(of.stylePricePreview.value).toBeNull()
    expect(of.priceBlocking.value).toBe(true)

    // 走完剩余 200ms 触发第 2 次报价并返回 → 正常更新预览价并放行提交
    await vi.advanceTimersByTimeAsync(200)
    expect(h.calculateStylePrice).toHaveBeenCalledTimes(2)
    resolvers[1](makeStylePrice(20000))
    await flushPromises()
    expect(of.stylePricePreview.value?.totalCents).toBe(20000)
    expect(of.priceBlocking.value).toBe(false)

    wrapper.unmount()
  })
})

describe('A05-02: useManualOrderPricing customAddonsTotal 整数分精度', () => {
  it('0.1 + 0.2 - 0.3 精确归零且 0.1 + 0.2 精确等于 0.3', () => {
    let pricing!: ReturnType<typeof useManualOrderPricing>
    const wrapper = mount(defineComponent({
      setup() {
        pricing = useManualOrderPricing({
          styles: ref<PublicArtStyle[]>([]),
          getSubdomain: () => 'alice'
        })
        return () => vh('div')
      }
    }))

    pricing.customAddonName.value = '项 A'
    pricing.customAddonPrice.value = 0.1
    pricing.addCustomAddon()

    pricing.customAddonName.value = '项 B'
    pricing.customAddonPrice.value = 0.2
    pricing.addCustomAddon()

    expect(pricing.customAddonsTotal.value).toBe(0.3)

    pricing.customAddonName.value = '抵扣 C'
    pricing.customAddonPrice.value = -0.3
    pricing.addCustomAddon()

    expect(pricing.customAddonsTotal.value).toBe(0)
    expect(Object.is(pricing.customAddonsTotal.value, 0)).toBe(true)
    wrapper.unmount()
  })
})

describe('A05-05: http.ts buildUrl 过滤 NaN / Infinity', () => {
  it('查询参数中的 NaN / Infinity / -Infinity 被跳过，0 与正常值保留', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    )
    vi.stubGlobal('fetch', fetchMock)

    await getJson('/artist/orders', {
      params: {
        page: 1,
        badNan: Number.NaN,
        posInf: Number.POSITIVE_INFINITY,
        negInf: Number.NEGATIVE_INFINITY,
        zero: 0,
        q: 'ok'
      }
    })

    const url = fetchMock.mock.calls[0][0] as string
    expect(url).toBe('/api/artist/orders?page=1&zero=0&q=ok')
    expect(url).not.toContain('badNan')
    expect(url).not.toContain('posInf')
    expect(url).not.toContain('negInf')
  })
})

describe('A05-04: useSignatureRefresh pageshow(persisted) 与 online 补刷', () => {
  function mountRefreshHost() {
    let ctx!: ReturnType<typeof useSignatureRefresh>
    const wrapper = mount(defineComponent({
      setup() {
        ctx = useSignatureRefresh({
          collect: () => ['a.png'],
          apply: () => {},
          request: h.refreshSignatures
        })
        return () => vh('div')
      }
    }))
    return { wrapper, ctx }
  }

  it('pageshow 仅在 persisted=true 且超过阈值时补刷；卸载后清理监听', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-05T10:00:00Z'))
    const { wrapper } = mountRefreshHost()

    await vi.advanceTimersByTimeAsync(VISIBLE_REFRESH_THRESHOLD_MS + 1000)

    // persisted=false 不补刷
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: false }))
    await vi.advanceTimersByTimeAsync(400)
    expect(h.refreshSignatures).not.toHaveBeenCalled()

    // persisted=true 立即按防抖补刷
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
    await vi.advanceTimersByTimeAsync(400)
    expect(h.refreshSignatures).toHaveBeenCalledTimes(1)
    expect(h.refreshSignatures).toHaveBeenCalledWith(['a.png'])

    // 卸载后不再响应 pageshow / online
    wrapper.unmount()
    h.refreshSignatures.mockClear()
    await vi.advanceTimersByTimeAsync(VISIBLE_REFRESH_THRESHOLD_MS + 1000)
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(400)
    expect(h.refreshSignatures).not.toHaveBeenCalled()
  })

  it('online 在存在未恢复错误（refreshError !== null）时无视阈值立即补刷', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-05T10:00:00Z'))
    h.refreshSignatures.mockRejectedValueOnce(new Error('offline'))
    const { wrapper, ctx } = mountRefreshHost()

    ctx.refreshNow()
    await vi.advanceTimersByTimeAsync(400)
    expect(ctx.refreshError.value).not.toBeNull()

    // 仅过 5 秒（远未到 2 分钟阈值），网络恢复触发 online → 立刻补刷并清空错误
    h.refreshSignatures.mockReset().mockResolvedValue({ urls: { 'a.png': '/uploads/a.png?sig=new' } })
    await vi.advanceTimersByTimeAsync(5000)
    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(400)

    expect(h.refreshSignatures).toHaveBeenCalledTimes(1)
    expect(ctx.refreshError.value).toBeNull()
    wrapper.unmount()
  })
})

describe('A06-01: changePriority 同步 order.version 与 PreviewPanel settings-updated', () => {
  it('useOrderActions.changePriority 成功时经 applyOrder 同步最新 version', async () => {
    const order = ref<OrderDetailState | null>({
      id: 1,
      order_no: 'A-001',
      artist_id: 1,
      style_size_id: null,
      client_qq: '10001',
      client_name: null,
      description: null,
      priority: 'medium',
      status: 'wip',
      source: 'self',
      client_notify: 0,
      queue_position: null,
      completed_at: null,
      price_snapshot: null,
      total_price_cents: null,
      queue_zone: 'formal',
      current_stage_id: null,
      deadline: null,
      paid_total_cents: 0,
      version: 7,
      created_at: '2026-12-01',
      updated_at: '2026-12-01',
      clientQq: '10001',
      totalPriceCents: null,
      paidCents: 0,
      unpaidCents: null,
      speechText: null,
      paidTotalCents: 0,
      remainingCents: null,
      installments: [],
      startDate: null
    })
    const applyOrder = vi.fn((next: OrderDetailState | null) => {
      if (next && order.value && next.version < order.value.version) return
      order.value = next
    })
    h.updatePriority.mockResolvedValue({ ...order.value, priority: 'high', version: 8 })

    let actions!: ReturnType<typeof useOrderActions>
    const wrapper = mount(defineComponent({
      setup() {
        actions = useOrderActions({
          order,
          routeId: 1,
          statusAction: ref(''),
          prevPriority: ref('medium'),
          loadOrder: async () => {},
          applyOrder
        })
        return () => vh('div')
      }
    }))

    await actions.changePriority('high')
    expect(applyOrder).toHaveBeenCalledTimes(1)
    expect(order.value?.version).toBe(8)
    expect(order.value?.priority).toBe('high')
    wrapper.unmount()
  })

  it('PreviewPanel 更新订单级设置成功后 emit settings-updated', async () => {
    const wrapper = mount(PreviewPanel, {
      props: { orderId: 1 },
      global: {
        mocks: { $t: (key: string) => key },
        stubs: {
          'el-card': { template: '<div><slot name="header" /><slot /></div>' },
          'el-switch': {
            props: ['modelValue'],
            emits: ['update:modelValue', 'change'],
            template: '<input type="checkbox" class="stub-switch" @change="$emit(\'update:modelValue\', true); $emit(\'change\', true)" />'
          },
          'el-input-number': true,
          'el-image': true,
          'el-input': true,
          'el-button': BUTTON_STUB,
          'el-icon': true,
          CardHead: { template: '<div><slot name="extra" /></div>' },
          Plus: true
        },
        directives: { loading: {} }
      }
    })
    await flushPromises()

    await wrapper.get('.stub-switch').trigger('change')
    await flushPromises()

    expect(h.updateOrderPreviewSettings).toHaveBeenCalledWith(1, { previewVisibleToClient: true })
    expect(wrapper.emitted('settings-updated')).toHaveLength(1)
    wrapper.unmount()
  })
})

describe('A06-02 / A07-03: QueueCardSlideCancel pointercancel 与 PortalSplit 动态响应', () => {
  it('QueueCardSlideCancel 触发 pointercancel 时复位未达阈值的拖拽', async () => {
    const slideEnd = vi.fn()
    const wrapper = mount(QueueCardSlideCancel, {
      props: {
        progress: 0.4,
        busy: false,
        slideStart: vi.fn(),
        slideMove: vi.fn(),
        slideEnd
      },
      global: {
        mocks: { $t: (key: string) => key },
        stubs: { 'el-button': BUTTON_STUB }
      }
    })

    await wrapper.get('.slide-cancel-thumb').trigger('pointercancel')
    expect(slideEnd).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('PortalSplit 响应 matchMedia (hover: hover) 动态切换与 window resize', async () => {
    const mediaRef: { cb: ((e: MediaQueryListEvent) => void) | null } = { cb: null }
    vi.spyOn(window, 'matchMedia').mockImplementation(((q: string) => ({
      matches: false,
      media: q,
      onchange: null,
      addEventListener: (_ev: string, cb: (e: MediaQueryListEvent) => void) => { mediaRef.cb = cb },
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: () => false
    })) as unknown as typeof window.matchMedia)

    const i18n = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': zhCN, en } })
    const wrapper = mount(PortalSplit, {
      global: { plugins: [i18n] },
      slots: { artist: '<div>A</div>', client: '<div>C</div>' }
    })

    // 初始 canHover=false：mouseenter 不写 data-hover
    await wrapper.find('.pane-left').trigger('mouseenter')
    expect(wrapper.find('.portal-split').attributes('data-hover')).toBeUndefined()

    // 外接鼠标接入，matchMedia change 通知 matches=true → mouseenter 生效
    mediaRef.cb?.({ matches: true } as MediaQueryListEvent)
    await wrapper.find('.pane-left').trigger('mouseenter')
    expect(wrapper.find('.portal-split').attributes('data-hover')).toBe('artist')

    // 拔掉鼠标，matches=false → 清空残留 data-hover
    mediaRef.cb?.({ matches: false } as MediaQueryListEvent)
    await nextTick()
    expect(wrapper.find('.portal-split').attributes('data-hover')).toBeUndefined()

    // 视口变为竖屏手机尺寸并派发 resize → 挂上 is-mobile-enter
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 844 })
    window.dispatchEvent(new Event('resize'))
    await nextTick()
    expect(wrapper.find('.portal-split').classes()).toContain('is-mobile-enter')

    wrapper.unmount()
  })
})

describe('A06-03: composeWatermarked 导出后归零离屏 Canvas 宽高', () => {
  it('正常导出完成后将 canvas.width 与 canvas.height 归零释放显存', async () => {
    const fakeCtx = {
      canvas: { width: 400, height: 300 },
      drawImage: vi.fn(),
      measureText: vi.fn(() => ({ width: 80 })),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      fillText: vi.fn(),
      font: '',
      globalAlpha: 1,
      fillStyle: '',
      textAlign: 'center',
      textBaseline: 'middle'
    }
    const createdCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => fakeCtx),
      toDataURL: vi.fn(() => 'data:image/png;base64,AAAA')
    }
    const origCreate = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag === 'canvas') return createdCanvas as unknown as HTMLCanvasElement
      return origCreate(tag)
    }) as typeof document.createElement)

    class MockImage {
      naturalWidth = 400
      naturalHeight = 300
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_v: string) {
        queueMicrotask(() => this.onload?.())
      }
    }
    vi.stubGlobal('Image', MockImage)

    const out = await composeWatermarked('/uploads/demo.png', { text: 'SAMPLE', mode: 'corner' })
    expect(out).toBe('data:image/png;base64,AAAA')
    expect(createdCanvas.width).toBe(0)
    expect(createdCanvas.height).toBe(0)
  })
})
