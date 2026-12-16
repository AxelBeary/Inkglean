// useOrderForm composable 测试（SPEC-PRICE-2 v50 统一价格模型）
// 覆盖：数据加载、画风三步走、增项三区选择（普通多选/用途单选/加急单选）、
//       计价调用、草稿保存/恢复、URL 预选、校验规则、提交流程、折扣预估、参考图上传
// R58 架构：OrderForm.vue 是纯布局壳，全部业务逻辑在此 composable——测它即覆盖下单页关键交互
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { Mock } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { effectScope, ref } from 'vue'

// ─── Mocks（vi.mock 自动提升） ───
// t 仍返回裸 key（存量断言全按 key 写），另用 i18nCalls 记下插值参数：
// 需要验证「文案真的带上了 {n}」的用例读它，不必把全局返回值改成拼接串去动存量断言。
const i18nCalls = vi.hoisted(() => ({ args: [] as unknown[][] }))
vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    // 2026-11-29 v85：提交载荷带 consentLocale（i18n locale 白名单），mock 需提供 locale
    locale: { value: 'zh-CN' },
    t: (key: string, params?: unknown) => {
      i18nCalls.args.push([key, params])
      return key
    }
  })
}))

vi.mock('element-plus', () => ({
  ElMessage: { warning: vi.fn(), error: vi.fn(), success: vi.fn(), info: vi.fn() },
  ElMessageBox: { confirm: vi.fn(), alert: vi.fn() }
}))

vi.mock('../../api/index.js', () => ({
  artistPublicApi: {
    getProfile: vi.fn(),
    getWorkflow: vi.fn(),
    getPricing: vi.fn(),
    getPublicStyles: vi.fn(),
    calculateStylePrice: vi.fn(),
    validateDiscount: vi.fn()
  },
  orderApi: { create: vi.fn() },
  // 2026-11-29 v85：法务信息（useLegalInfo 读取；本组用例只关心同意流/上传，给 null 即可）
  legalApi: { getInfo: vi.fn(), getVersion: vi.fn() },
  uploadApi: { reference: vi.fn(), signReferences: vi.fn() }
}))

// 粘贴回调捕获：usePasteUpload 内部注册 onFiles，这里抓住它才能从测试驱动粘贴链路
const pasteCapture = vi.hoisted(() => ({ onFiles: null as ((files: File[]) => void | Promise<void>) | null }))

vi.mock('../usePasteUpload.js', async () => {
  const { ref } = await import('vue')
  return {
    usePasteUpload: (opts: { onFiles: (files: File[]) => void | Promise<void> }) => {
      pasteCapture.onFiles = opts.onFiles
      return { isPasteUploading: ref(false), pasteError: ref('') }
    }
  }
})

// sanitize 已在 sanitize.test.js 中充分测试，此处用透传 mock 隔离
vi.mock('../../utils/sanitize.js', () => ({
  sanitizeHtml: (html: string) => html || ''
}))

// G-7: useOrderForm 依赖匿名凭证链路，测试统一走固定 token
vi.mock('../../utils/track.js', () => ({
  getAnonToken: () => Promise.resolve('anon-token-test'),
  getFreshAnonToken: () => Promise.resolve('anon-token-fresh-test')
}))

import { useOrderForm } from '../useOrderForm'
import { useManualOrderPricing } from '../useManualOrderPricing'
import { artistPublicApi, orderApi, uploadApi, legalApi } from '../../api/index'
import { resetLegalInfoCache } from '../useLegalInfo'
import { MAX_IMAGE_COUNT } from '../../constants/upload'
import { ElMessage, ElMessageBox } from 'element-plus'

// ─── 被 vi.mock 替换的 API 方法（断言为 Mock 以便读取调用记录） ───
const getProfileMock = artistPublicApi.getProfile as unknown as Mock
const getWorkflowMock = artistPublicApi.getWorkflow as unknown as Mock
const getPricingMock = artistPublicApi.getPricing as unknown as Mock
const getPublicStylesMock = artistPublicApi.getPublicStyles as unknown as Mock
const calcPriceMock = artistPublicApi.calculateStylePrice as unknown as Mock
const orderCreateMock = orderApi.create as unknown as Mock
const legalInfoMock = legalApi.getInfo as unknown as Mock
const refUploadMock = uploadApi.reference as unknown as Mock
const refSignMock = uploadApi.signReferences as unknown as Mock
const confirmMock = ElMessageBox.confirm as unknown as Mock

// ─── 测试数据（SPEC-PRICE-2 公开结构：category 真实维度） ───
const MOCK_PROFILE = {
  name: 'Alice',
  subdomain: 'alice',
  rules: '<p>约稿须知</p>',
  notifyEnabled: true,
  // #65：提交时二次校验接单状态——公开画像契约恒带 status（HiddenArtistProfile/VisibleArtistProfile 均有），
  // mock 补齐后与真实响应形状一致，否则提交预检会把 undefined 误判为非 open
  status: 'open' as const
}

const FULL_BATCH = {
  ...MOCK_PROFILE, batchLimit: 1, formalCount: 1,
  bufferLimit: 1, bufferCount: 1, effectiveStatus: 'full'
}

const MOCK_PRICING = {
  styles: [],
  installments: [
    { label: '定金', basisPoints: 3000 },
    { label: '尾款', basisPoints: 7000 }
  ],
  discountEnabled: true
}

// 增项 fixture（后端 getPublicStyles 返回结构：含 category/price_mode）
const ADDON_BG = { id: 1111, addon_template_id: 91, name: '背景', control_type: 'switch', price_mode: 'fixed', price: 30, unit_label: null, category: 'add', max_quantity: null, is_enabled: true }
const ADDON_PERSON = { id: 1112, addon_template_id: 92, name: '加人', control_type: 'quantity', price_mode: 'fixed', price: 15, unit_label: '位', category: 'add', max_quantity: 5, is_enabled: true }
const ADDON_DETAIL = { id: 1113, addon_template_id: 93, name: '精细刻画', control_type: 'switch', price_mode: 'percent', price: 20, unit_label: null, category: 'add', max_quantity: null, is_enabled: true }
const ADDON_COMM = { id: 1114, addon_template_id: 94, name: '商用', control_type: 'switch', price_mode: 'percent', price: 50, unit_label: null, category: 'usage', max_quantity: null, is_enabled: true }
const ADDON_BUYOUT = { id: 1115, addon_template_id: 95, name: '买断', control_type: 'switch', price_mode: 'percent', price: 100, unit_label: null, category: 'usage', max_quantity: null, is_enabled: true }
const ADDON_RUSH = { id: 1116, addon_template_id: 96, name: '加急', control_type: 'switch', price_mode: 'percent', price: 100, unit_label: null, category: 'rush', max_quantity: null, is_enabled: true }
const ADDON_SRUSH = { id: 1117, addon_template_id: 97, name: '超级加急', control_type: 'switch', price_mode: 'percent', price: 200, unit_label: null, category: 'rush', max_quantity: null, is_enabled: true }

const HEAD_ADDONS = [ADDON_BG, ADDON_PERSON, ADDON_DETAIL, ADDON_COMM, ADDON_BUYOUT, ADDON_RUSH, ADDON_SRUSH]

const MOCK_STYLES = [
  {
    id: 11, name: '厚涂', description: '厚涂风格', cover_image: null, sort_order: 1,
    sizes: [
      { id: 111, name: '头像', base_price: 80, sort_order: 1, display_status: 'available', addons: HEAD_ADDONS },
      { id: 112, name: '全身', base_price: 200, sort_order: 2, display_status: 'available', addons: [ADDON_BG] },
      { id: 113, name: '展示尺寸', base_price: 300, sort_order: 3, display_status: 'showcase', addons: [] }
    ]
  },
  {
    id: 12, name: '线稿', description: null, cover_image: null, sort_order: 2,
    sizes: [
      { id: 121, name: '头像', base_price: 50, sort_order: 1, display_status: 'available', addons: [] }
    ]
  }
]

// calculate-style-price 响应（SPEC-PRICE-2 整数分口径）
// 场景：基础 80 + 背景 30 + 加人×2 30 + 精细刻画 20%×80=16 = 156；商用 +50% → 234；加急 +100% → 468
const MOCK_STYLE_CALC_RESULT = {
  styleName: '厚涂', sizeName: '头像', baseCents: 8000,
  fixedAddonItems: [
    { name: '背景', quantity: 1, unitCents: 3000, amountCents: 3000 },
    { name: '加人', quantity: 2, unitCents: 1500, amountCents: 3000 }
  ],
  percentAddonItems: [{ name: '精细刻画', percent: 20, amountCents: 1600 }],
  subtotalCents: 15600,
  usage: { name: '商用', percent: 50, incrementCents: 7800 },
  rush: { name: '加急', percent: 100, incrementCents: 23400 },
  afterMultipliersCents: 46800,
  discount: null,
  totalCents: 46800
}

// ─── 工具函数 ───

/**
 * 用例期间挂载过的组件实例（issue #125）。
 * 背景：useOrderForm 内任一表单/选择变化都会 setTimeout(saveDraft, 500)，
 * 只在 onUnmounted 里 clearDraftTimers。此前绝大多数用例不 unmount，
 * 500ms 后这些「旧实例」把空表单 + 11/111 + 默认增项写回同一个 sessionStorage 键
 * （orderForm_draft_alice），落在后续「草稿必须为 null」的断言上 → CI 偶发假红。
 * 现在 createForm 统一登记、afterEach 统一 unmount（触发 clearDraftTimers）。
 */
const mountedWrappers: Array<{ unmount: () => void }> = []

interface SetupMocksOpts {
  profile?: unknown
  pricing?: unknown
  workflow?: unknown
  styles?: unknown[]
}

function setupMocks({ profile = MOCK_PROFILE, pricing = MOCK_PRICING, workflow = { stages: [] }, styles = [] }: SetupMocksOpts = {}) {
  getProfileMock.mockResolvedValue(profile)
  getWorkflowMock.mockResolvedValue(workflow)
  getPricingMock.mockResolvedValue(pricing)
  getPublicStylesMock.mockResolvedValue(styles)
  calcPriceMock.mockResolvedValue(MOCK_STYLE_CALC_RESULT)
  orderCreateMock.mockResolvedValue({ orderNo: 'ALICE-001' })
  legalInfoMock.mockResolvedValue(null)
  // 路径按文件名派生（reference 上传接口的真实形状：filePath + url）
  refUploadMock.mockImplementation((file: File) => Promise.resolve({
    filePath: `references/${file.name}`,
    url: `/uploads/references/${file.name}`
  }))
  confirmMock.mockResolvedValue('confirm')
  // issue #82 补：草稿参考图现签——默认回声（生产口径：签得出来才回，签不出的缺席）
  refSignMock.mockImplementation((paths: string[]) => Promise.resolve({
    items: paths.map(p => ({ filePath: p, url: `/uploads/${p}?sig=test` }))
  }))
}

interface CreateFormOpts {
  styles?: unknown[]
  profile?: unknown
  pricing?: unknown
  workflow?: unknown
  draft?: Record<string, unknown>
  confirmRejects?: boolean
  query?: Record<string, string>
}

interface AddonSelection {
  toggled: boolean
  quantity: number
}
type AddonSelections = Record<number, AddonSelection>

/** 执行 clientQq 的格式校验规则，返回错误文案（通过返回 null） */
function runQqFormat(
  rules: ReturnType<typeof useOrderForm>['rules'],
  qq: string
): string | null {
  const rule = rules.clientQq.find(r => 'validator' in r) as
    | { validator: (rule: unknown, value: unknown, cb: (error?: Error) => void) => void }
  let message: string | null = null
  rule.validator(null, qq, (error?: Error) => { message = error ? error.message : null })
  return message
}

interface DraftState {
  styleState: {
    styleId: number
    sizeId: number
    usageId: number
    rushId: number
    addonSelections: Record<number, Partial<AddonSelection>>
  }
}

/**
 * 创建 useOrderForm 实例并等待 onMounted 完成
 * @param {object} opts - 配置项
 * @param {Array} opts.styles - 画风列表（默认双画风 MOCK_STYLES）
 * @param {object} opts.draft - 预置 sessionStorage 草稿
 * @param {boolean} opts.confirmRejects - 草稿恢复弹窗点"丢弃"
 * @param {object} opts.query - URL query 预选参数（styleId/sizeId）
 */
async function createForm(opts: CreateFormOpts = {}) {
  setupMocks({ styles: MOCK_STYLES, ...opts })
  if (opts.confirmRejects) confirmMock.mockRejectedValueOnce('cancel')
  if (opts.draft) sessionStorage.setItem('orderForm_draft_alice', JSON.stringify(opts.draft))

  const formRef = ref({
    validate: vi.fn().mockResolvedValue(true),
    scrollToField: vi.fn()
  })
  let composable!: ReturnType<typeof useOrderForm>
  const wrapper = mount({
    setup() {
      composable = useOrderForm('alice', formRef, opts.query || {})
      return { of: composable }
    },
    template: '<div />'
  })
  mountedWrappers.push(wrapper)
  await flushPromises()
  return { wrapper, formRef, of: composable }
}

/**
 * 等 300ms 防抖计价落地。issue #50-1 之后报价未就绪不得提交，
 * 凡是选了尺寸的提交用例都必须先让报价就位，否则会被 priceBlocking 正当拦下。
 */
async function settlePrice() {
  await new Promise(r => setTimeout(r, 350))
  await flushPromises()
}

beforeEach(() => {
  vi.clearAllMocks()
  i18nCalls.args.length = 0
  sessionStorage.clear()
  // v85：法务信息模块级缓存跨用例共享，不清会让「版本号」用例污染后续断言
  resetLegalInfoCache()
})

afterEach(() => {
  vi.useRealTimers()
  // issue #125：逐个卸载，触发 onUnmounted → clearDraftTimers，别让旧实例的 500ms
  // 草稿落盘定时器跨用例存活、把别的实例的草稿写回同一个 sessionStorage 键。
  // 先 unmount（会跑 flushDraft，故必须早于 clear），再清键。
  while (mountedWrappers.length > 0) mountedWrappers.pop()!.unmount()
  sessionStorage.clear()
})

// ─── 数据加载 ───

describe('数据加载', () => {
  it('加载成功：artist/rulesContent/styles 正确设置，loading 变 false', async () => {
    const { of } = await createForm()
    expect(of.loading.value).toBe(false)
    expect(of.artist.value!.name).toBe('Alice')
    expect(of.rulesContent.value).toBe('<p>约稿须知</p>')
    expect(of.styles.value).toHaveLength(2)
    expect(of.isStyleMode.value).toBe(true)
    expect(of.isMultiStyle.value).toBe(true)
  })

  it('加载失败：loading 变 false，loadError=true，不再 toast（页面层错误态接管，P0 修复）', async () => {
    getProfileMock.mockRejectedValueOnce(new Error('网络错误'))
    setupMocks({ styles: MOCK_STYLES })
    getProfileMock.mockRejectedValue(new Error('网络错误'))
    const formRef = ref({ validate: vi.fn() })
    let composable!: ReturnType<typeof useOrderForm>
    mount({
      setup() {
        composable = useOrderForm('alice', formRef)
        return {}
      },
      template: '<div />'
    })
    await flushPromises()
    expect(composable.loading.value).toBe(false)
    expect(composable.loadError.value).toBe(true)
    expect(ElMessage.error).not.toHaveBeenCalled()
  })

  it('retryLoad：失败后重试成功 → loadError 清零，artist 到位', async () => {
    setupMocks({ styles: MOCK_STYLES })
    getProfileMock.mockRejectedValueOnce(new Error('网络错误'))
    const formRef = ref({ validate: vi.fn() })
    let composable!: ReturnType<typeof useOrderForm>
    mount({
      setup() {
        composable = useOrderForm('alice', formRef)
        return {}
      },
      template: '<div />'
    })
    await flushPromises()
    expect(composable.loadError.value).toBe(true)
    // 重试时 getProfile 恢复正常（mockRejectedValueOnce 只生效一次）
    await composable.retryLoad()
    await flushPromises()
    expect(composable.loadError.value).toBe(false)
    expect(composable.loading.value).toBe(false)
    expect(composable.artist.value!.name).toBe('Alice')
  })

  it('画风加载失败保留草稿，重试成功后恢复一次并保留入口预选', async () => {
    getPublicStylesMock.mockRejectedValueOnce(new Error('网络错误'))
    const draft = { form: { description: '画一只猫' }, styleState: { styleId: 12 } }
    const { of } = await createForm({ draft, query: { styleId: '11', sizeId: '111' } })
    expect(of.loadError.value).toBe(true)
    expect(of.loading.value).toBe(false)
    expect(confirmMock).not.toHaveBeenCalled()
    expect(sessionStorage.getItem('orderForm_draft_alice')).toBe(JSON.stringify(draft))

    await of.retryLoad()
    expect(of.loadError.value).toBe(false)
    expect(confirmMock).toHaveBeenCalledTimes(1)
    expect(of.form.description).toBe('画一只猫')
    expect(of.selectedStyleId.value).toBe(11)
    expect(of.selectedSizeId.value).toBe(111)
  })

  it('正式位和候补位均满时，直达表单也不加载画风、不弹草稿', async () => {
    const { of } = await createForm({
      profile: FULL_BATCH,
      draft: { form: { description: '保留草稿' } }
    })
    expect(getPublicStylesMock).not.toHaveBeenCalled()
    expect(confirmMock).not.toHaveBeenCalled()
    expect(of.orderBlockReason.value).toBe('errors.BATCH_FULL')
  })

  it.each([
    ['仍可候补', { ...FULL_BATCH, bufferCount: 0, effectiveStatus: 'open' }],
    ['仅月度展示额度耗尽', { ...FULL_BATCH, batchLimit: null, monthlyQuota: 0 }]
  ])('%s 仍可填写和提交', async (_, profile) => {
    const { of } = await createForm({ profile })
    expect(of.isStyleMode.value).toBe(true)
    of.form.clientQq = '12345678'
    of.form.agreed = true
    await of.submit()
    expect(orderApi.create).toHaveBeenCalledTimes(1)
  })

  it('暂停接单不请求画风、不触碰草稿', async () => {
    const { of } = await createForm({
      profile: { ...MOCK_PROFILE, status: 'break' },
      draft: { form: { description: '画一只猫' } }
    })
    expect(of.loadError.value).toBe(false)
    expect(getPublicStylesMock).not.toHaveBeenCalled()
    expect(confirmMock).not.toHaveBeenCalled()
  })

  it('无画风配置显示空态，不触碰草稿', async () => {
    const { of } = await createForm({ styles: [], draft: { form: { description: '画一只猫' } } })
    expect(of.loadError.value).toBe(false)
    expect(of.isStyleMode.value).toBe(false)
    expect(confirmMock).not.toHaveBeenCalled()
  })

  it('单画风：自动选中唯一画风，isMultiStyle=false', async () => {
    const { of } = await createForm({ styles: [MOCK_STYLES[0]] })
    expect(of.isMultiStyle.value).toBe(false)
    expect(of.selectedStyleId.value).toBe(11)
  })

  it('workflow 与 pricing 异步加载不阻塞主流程', async () => {
    getWorkflowMock.mockResolvedValueOnce({ stages: [{ id: 1, name: '定金' }] })
    const { of } = await createForm()
    await flushPromises()
    expect(of.loading.value).toBe(false)
  })
})

// ─── 画风三步走选择 ───

describe('画风/尺寸选择', () => {
  it('selectStyle：切换画风重置尺寸/增项/用途加急/预览', async () => {
    const { of } = await createForm()
    of.selectStyle(11)
    of.selectSize(111)
    ;(of.styleAddonSelections as AddonSelections)[1111] = { toggled: true, quantity: 0 }
    of.toggleUsage(1114)
    of.selectStyle(12)
    expect(of.selectedSizeId.value).toBeNull()
    expect((of.styleAddonSelections as AddonSelections)[1111]).toBeUndefined()
    expect(of.selectedUsageId.value).toBeNull()
    expect(of.stylePricePreview.value).toBeNull()
  })

  it('selectSize：初始化普通增项默认选择结构', async () => {
    const { of } = await createForm()
    of.selectStyle(11)
    of.selectSize(111)
    expect((of.styleAddonSelections as AddonSelections)[1111]).toEqual({ toggled: false, quantity: 0 })
    expect((of.styleAddonSelections as AddonSelections)[1112]).toEqual({ toggled: false, quantity: 0 })
  })

  it('selectSize：展示态（showcase）尺寸不可选并提示', async () => {
    const { of } = await createForm()
    of.selectStyle(11)
    of.selectSize(113)
    expect(of.selectedSizeId.value).toBeNull()
    expect(ElMessage.info).toHaveBeenCalledWith('orderForm.sizeShowcaseBlocked')
  })

  it('selectSize：切换尺寸重置增项与用途/加急', async () => {
    const { of } = await createForm()
    of.selectStyle(11)
    of.selectSize(111)
    of.toggleRush(1116)
    of.selectSize(112)
    expect(of.selectedRushId.value).toBeNull()
    expect(Object.keys(of.styleAddonSelections)).toHaveLength(1) // 只剩全身尺寸的 ADDON_BG
  })
})

// ─── 增项三区分类与单选 ───

describe('增项分类与选择', () => {
  it('regularAddons/usageAddons/rushAddons 按真实 category 分类', async () => {
    const { of } = await createForm()
    of.selectStyle(11)
    of.selectSize(111)
    expect(of.regularAddons.value.map((a: { id: number }) => a.id)).toEqual([1111, 1112, 1113])
    expect(of.usageAddons.value.map((a: { id: number }) => a.id)).toEqual([1114, 1115])
    expect(of.rushAddons.value.map((a: { id: number }) => a.id)).toEqual([1116, 1117])
  })

  it('toggleUsage：单选切换，再点取消', async () => {
    const { of } = await createForm()
    of.selectStyle(11)
    of.selectSize(111)
    of.toggleUsage(1114)
    expect(of.selectedUsageId.value).toBe(1114)
    of.toggleUsage(1115)
    expect(of.selectedUsageId.value).toBe(1115) // 换选
    of.toggleUsage(1115)
    expect(of.selectedUsageId.value).toBeNull() // 再点取消
  })

  it('toggleRush：单选切换', async () => {
    const { of } = await createForm()
    of.selectStyle(11)
    of.selectSize(111)
    of.toggleRush(1116)
    expect(of.selectedRushId.value).toBe(1116)
    of.toggleRush(1117)
    expect(of.selectedRushId.value).toBe(1117)
  })

  it('客户与画师选相同增项得到相同报价载荷，手输价和重复点画风各按入口处理', async () => {
    const { of } = await createForm()
    const scope = effectScope()
    const manual = scope.run(() => useManualOrderPricing({ styles: of.styles, getSubdomain: () => 'alice' }))!
    vi.useFakeTimers()
    try {
      for (const pricing of [of, manual]) {
        pricing.selectStyle(11)
        pricing.selectSize(111)
        pricing.styleAddonSelections[1112].quantity = 2
        pricing.toggleUsage(1114)
        pricing.toggleRush(1116)
      }
      manual.priceInput.value = 99
      await vi.advanceTimersByTimeAsync(300)
      const selection = { subdomain: 'alice', styleSizeId: 111, addons: [
        { styleAddonId: 1112, quantity: 2 }, { styleAddonId: 1114 }, { styleAddonId: 1116 }
      ] }
      expect(calcPriceMock.mock.calls.map(([request]) => request)).toEqual(expect.arrayContaining([
        { ...selection, discountCode: null }, selection
      ]))
      expect(calcPriceMock).toHaveBeenCalledTimes(2)
      expect(of.stylePricePreview.value).toEqual(MOCK_STYLE_CALC_RESULT)
      expect(manual.stylePricePreview.value).toEqual(MOCK_STYLE_CALC_RESULT)
      expect(manual.finalPriceYuan.value).toBe(99)
      of.selectStyle(11)
      manual.selectStyle(11)
      expect(of.selectedSizeId.value).toBe(111)
      expect(manual.selectedStyleId.value).toBeNull()
      expect(manual.finalPriceYuan.value).toBeNull()
    } finally {
      scope.stop()
      manual.stopStyleCalc()
      vi.useRealTimers()
    }
  })

  it('buildStyleAddons：普通增项（开关/数量）+ 用途 + 加急', async () => {
    const { of } = await createForm()
    of.selectStyle(11)
    of.selectSize(111)
    ;(of.styleAddonSelections as AddonSelections)[1111].toggled = true
    ;(of.styleAddonSelections as AddonSelections)[1112].quantity = 2
    of.toggleUsage(1114)
    of.toggleRush(1116)
    expect(of.buildStyleAddons()).toEqual([
      { styleAddonId: 1111 },
      { styleAddonId: 1112, quantity: 2 },
      { styleAddonId: 1114 },
      { styleAddonId: 1116 }
    ])
  })

  it('styleAddonPriceText：¥/单价单位/+百分比 三种形态', async () => {
    const { of } = await createForm()
    of.selectStyle(11)
    of.selectSize(111)
    expect(of.styleAddonPriceText(ADDON_BG)).toBe('¥30')
    expect(of.styleAddonPriceText(ADDON_PERSON)).toBe('¥15/位')
    expect(of.styleAddonPriceText(ADDON_DETAIL)).toBe('+20%')
  })
})

// ─── 计价调用 ───

describe('计价', () => {
  it('选尺寸后防抖调 calculate-style-price（新契约：无倍率 ID 参数）', async () => {
    vi.useFakeTimers()
    const { of } = await createForm()
    of.selectStyle(11)
    of.selectSize(111)
    await vi.advanceTimersByTimeAsync(800)
    expect(artistPublicApi.calculateStylePrice).toHaveBeenCalled()
    const arg = calcPriceMock.mock.calls.at(-1)![0]
    expect(arg.styleSizeId).toBe(111)
    expect(arg).not.toHaveProperty('usageMultiplierId')
    expect(arg).not.toHaveProperty('rushMultiplierId')
    expect((of.stylePricePreview.value as unknown as { totalCents: number }).totalCents).toBe(46800)
  })

  it('calculate-style-price 失败 → 预览置 null 不抛错', async () => {
    vi.useFakeTimers()
    const { of } = await createForm()
    calcPriceMock.mockRejectedValue(new Error('boom'))
    of.selectStyle(11)
    of.selectSize(111)
    await vi.advanceTimersByTimeAsync(800)
    expect(of.stylePricePreview.value).toBeNull()
  })

  it('styleDisplayCents：无报价一律 null（⛔ 回退基础价）；计价后=总价整数分', async () => {
    const { of } = await createForm()
    of.selectStyle(11)
    expect(of.styleDisplayCents.value).toBeNull() // 未选尺寸
    of.selectSize(111)
    // issue #50-2 拍板 A：未计价不再回退基础价（旧行为显示 ¥80，漏掉全部增项）
    expect(of.styleDisplayCents.value).toBeNull()
    expect(of.priceBlocking.value).toBe(true)
    await settlePrice()
    expect(of.styleDisplayCents.value).toBe(46800)
    expect(of.priceBlocking.value).toBe(false)
  })

  it('issue #50-6：折扣码未验证通过时不随算价请求下发（逐字输入不再打断计价）', async () => {
    vi.useFakeTimers()
    const { of } = await createForm()
    of.selectStyle(11)
    of.selectSize(111)
    of.form.discountCode = 'SAVE10'
    await vi.advanceTimersByTimeAsync(800)
    expect(calcPriceMock.mock.calls.at(-1)![0].discountCode).toBeNull()
    vi.useRealTimers()
  })

  it('installmentPreview：定金30%/尾款70% 分摊（尾差归末节点）', async () => {
    const { of } = await createForm()
    of.selectStyle(11)
    of.selectSize(111)
    await new Promise(r => setTimeout(r, 350))
    await flushPromises()
    const inst = of.installmentPreview.value
    expect(inst).toHaveLength(2)
    expect(inst[0].label).toBe('定金')
    expect(inst[0].amountCents + inst[1].amountCents).toBe(46800)
    expect(inst[0].amountCents).toBe(Math.round(46800 * 3000 / 10000))
  })
})

// ─── 折扣预估 ───

describe('折扣预估', () => {
  it('percent 折扣：floor(倍率后总价 × value/100)（与后端口径一致）', async () => {
    const { of } = await createForm()
    of.selectStyle(11)
    of.selectSize(111)
    await new Promise(r => setTimeout(r, 350))
    await flushPromises()
    ;(of.discountResult as { value: unknown }).value = { discountType: 'percent', discountValue: 10 }
    // afterMultipliersCents=46800 → floor(4680)=4680 分
    expect(of.discountPreviewCents.value).toBe(4680)
    expect(of.discountedTotalYuan.value).toBe(421.2)
  })

  it('fixed 折扣：不超过倍率后总价', async () => {
    const { of } = await createForm()
    of.selectStyle(11)
    of.selectSize(111)
    await new Promise(r => setTimeout(r, 350))
    await flushPromises()
    ;(of.discountResult as { value: unknown }).value = { discountType: 'fixed', discountValue: 9999 }
    expect(of.discountPreviewCents.value).toBe(46800) // 封顶
    expect(of.discountedTotalYuan.value).toBe(0)
  })
})

// ─── 草稿保存 / 恢复 ───

describe('草稿保存 / 恢复', () => {
  it('表单无内容 → 不落草稿键', async () => {
    const { of } = await createForm()
    expect(of.hasDraftContent.value).toBe(false)
  })

  it('多画风主动选了画风 → 算有内容', async () => {
    const { of } = await createForm()
    of.selectStyle(11)
    expect(of.hasDraftContent.value).toBe(true)
  })

  it('选了用途/加急 → 算有内容', async () => {
    const { of } = await createForm()
    of.selectStyle(11)
    of.selectSize(111)
    of.toggleUsage(1114)
    expect(of.hasDraftContent.value).toBe(true)
  })

  it('saveDraft：styleState 含 styleId/sizeId/普通增项/用途/加急', async () => {
    vi.useFakeTimers()
    const { of } = await createForm()
    of.selectStyle(11)
    of.selectSize(111)
    ;(of.styleAddonSelections as AddonSelections)[1111].toggled = true
    of.toggleUsage(1114)
    of.toggleRush(1116)
    await vi.advanceTimersByTimeAsync(800)
    const draft = JSON.parse(sessionStorage.getItem('orderForm_draft_alice')!) as DraftState
    expect(draft.styleState.styleId).toBe(11)
    expect(draft.styleState.sizeId).toBe(111)
    expect(draft.styleState.usageId).toBe(1114)
    expect(draft.styleState.rushId).toBe(1116)
    expect(draft.styleState.addonSelections[1111]).toMatchObject({ toggled: true })
  })

  // GHSA Wave2 issue #53-2：防抖窗口内离开页面，最后一笔草稿随卸载落盘（旧实现只清定时器 → 丢）
  it('卸载 flush：防抖窗口内的最后一笔仍写进 sessionStorage', async () => {
    vi.useFakeTimers()
    const { of, wrapper } = await createForm()
    of.selectStyle(11)
    of.selectSize(111)
    // 刻意不推进 500ms 定时器：模拟「刚选完就走」
    wrapper.unmount()

    const draft = JSON.parse(sessionStorage.getItem('orderForm_draft_alice')!) as DraftState
    expect(draft.styleState.sizeId).toBe(111)
  })

  // 同一条 flush 的反面：saveDraft 的既有语义是「无内容即删键」，卸载路径不能拿它去抹掉上一轮存着的草稿
  it('卸载 flush：无内容时不写也不删已存草稿', async () => {
    const { wrapper } = await createForm()
    sessionStorage.setItem('orderForm_draft_alice', JSON.stringify({ form: { clientQq: '999888777' }, styleState: {} }))

    wrapper.unmount()

    expect(sessionStorage.getItem('orderForm_draft_alice')).toContain('999888777')
  })

  it('restoreDraft：画风+尺寸+增项+用途加急+文本全量恢复', async () => {
    const { of } = await createForm({
      draft: {
        form: { clientQq: '12345678', clientName: '小王', description: '要一只猫', notifyEnabled: true },
        styleState: {
          styleId: 11, sizeId: 111,
          addonSelections: { 1111: { toggled: true, quantity: 0 } },
          usageId: 1114, rushId: 1116
        }
      }
    })
    expect(of.form.clientQq).toBe('12345678')
    expect(of.form.description).toBe('要一只猫')
    expect(of.selectedStyleId.value).toBe(11)
    expect(of.selectedSizeId.value).toBe(111)
    expect((of.styleAddonSelections as AddonSelections)[1111]).toMatchObject({ toggled: true })
    expect(of.selectedUsageId.value).toBe(1114)
    expect(of.selectedRushId.value).toBe(1116)
  })

  it('restoreDraft：增项已不在当前尺寸可用列表 → 丢弃该勾选项', async () => {
    const { of } = await createForm({
      draft: {
        form: {},
        styleState: { styleId: 11, sizeId: 112, addonSelections: { 1112: { toggled: false, quantity: 3 } }, usageId: 1114, rushId: null }
      }
    })
    // 全身尺寸只有 ADDON_BG（1111）；1112 与 usage 1114 都不可用
    expect((of.styleAddonSelections as AddonSelections)[1112]).toBeUndefined()
    expect(of.selectedUsageId.value).toBeNull()
  })

  it('restoreDraft：旧版草稿（含 tierId/倍率字段）→ 过时字段静默忽略', async () => {
    const { of } = await createForm({
      draft: {
        form: { clientQq: '87654321', tierId: 5, usageMultiplierId: 201, rushMultiplierId: 202 },
        styleState: {}
      }
    })
    expect(of.form.clientQq).toBe('87654321')
    expect(of.form).not.toHaveProperty('tierId')
    expect(of.selectedUsageId.value).toBeNull()
    expect(of.selectedRushId.value).toBeNull()
  })

  it('预选后停留在恢复弹窗再关闭，自动保存和卸载均保留原稿', async () => {
    vi.useFakeTimers()
    const draft = { form: { description: '未完成的委托' } }
    let close!: () => void
    confirmMock.mockImplementationOnce(() => new Promise((_, reject) => { close = () => reject('close') }))
    const { wrapper } = await createForm({ draft, query: { styleId: '11', sizeId: '111' } })
    await vi.advanceTimersByTimeAsync(600)
    expect(sessionStorage.getItem('orderForm_draft_alice')).toBe(JSON.stringify(draft))
    close()
    await flushPromises()
    wrapper.unmount()
    expect(sessionStorage.getItem('orderForm_draft_alice')).toBe(JSON.stringify(draft))
  })

  it('用户点"丢弃" → 草稿键被清除且不恢复', async () => {
    const { of } = await createForm({
      confirmRejects: true,
      draft: { form: { clientQq: '11112222' }, styleState: {} }
    })
    expect(of.form.clientQq).toBe('')
    expect(sessionStorage.getItem('orderForm_draft_alice')).toBeNull()
  })

  it('损坏的草稿 JSON → 静默丢弃不弹错', async () => {
    sessionStorage.setItem('orderForm_draft_alice', '{broken')
    const { of } = await createForm()
    expect(of.form.clientQq).toBe('')
  })
})

// ─── issue #82：参考图入草稿 ───
// #82 里「草稿完全缺失」不成立（R57 早就有 sessionStorage 草稿），成立的是这半条：
// 草稿只存了文本/画风尺寸，没存参考图列表 refFileList，刷新后图没了（文件其实还在服务端 references/ 下）。

describe('issue #82 参考图入草稿', () => {
  it('只传了参考图、一个字没写 → 也算有内容，图片落进草稿（且不存 url）', async () => {
    vi.useFakeTimers()
    const { of } = await createForm()
    await pickRefItem(of, 'mood.png', 'u-mood')
    expect(of.hasDraftContent.value).toBe(true)
    await vi.advanceTimersByTimeAsync(800)
    const draft = JSON.parse(sessionStorage.getItem('orderForm_draft_alice')!) as { refFiles?: unknown }
    // toEqual 是严格深比较：多存一个 url 字段就会红（签名 URL 仅 5 分钟有效，落盘即裂图）
    expect(draft.refFiles).toEqual([{ name: 'mood.png', filePath: 'references/mood.png' }])
  })

  it('在途/失败条目（还没有 filePath）不算内容、不进草稿', async () => {
    vi.useFakeTimers()
    const { of } = await createForm()
    of.refFileList.value.push({ name: 'inflight.png', uid: 'u-inflight', status: 'uploading' })
    expect(of.hasDraftContent.value).toBe(false)
    await vi.advanceTimersByTimeAsync(800)
    expect(sessionStorage.getItem('orderForm_draft_alice')).toBeNull()
  })

  it('restoreDraft：重建 el-upload 条目（name + success + 稳定唯一 uid），并自动现签缩略图', async () => {
    // 统一用假定时器：恢复动作会触发 500ms 草稿落盘，用例结束后不能让这枚定时器漏进下一个用例
    vi.useFakeTimers()
    const { of } = await createForm({
      draft: {
        form: {},
        styleState: {},
        refFiles: [
          { name: 'first.png', filePath: 'references/first.png' },
          { name: 'second.png', filePath: 'references/second.png' }
        ]
      }
    })
    await flushPromises()
    expect(of.refFileList.value.map(f => f.filePath)).toEqual(['references/first.png', 'references/second.png'])
    expect(of.refFileList.value.map(f => f.uid)).toEqual(['draft-0', 'draft-1'])
    expect(of.refFileList.value.map(f => f.status)).toEqual(['success', 'success'])
    // issue #82 补：恢复后按路径现签 5 分钟预览 URL（落盘仍不存 url，见上一条用例）
    expect(of.refFileList.value.map(f => f.url)).toEqual([
      '/uploads/references/first.png?sig=test',
      '/uploads/references/second.png?sig=test'
    ])
    expect(refSignMock).toHaveBeenCalledWith(
      ['references/first.png', 'references/second.png'],
      { headers: { 'x-anon-token': 'anon-token-test' } }
    )
    // 不往条目里塞额外字段：上限判定读数组长度、凭证换新按 filePath 清旧批，都别被新字段带偏
    expect(Object.keys(of.refFileList.value[0]).sort()).toEqual(['filePath', 'name', 'status', 'uid', 'url'])
  })

  it('现签请求失败：条目原样保留（filePath 仍可提交），不误删、不弹失效提示', async () => {
    vi.useFakeTimers()
    // 现签失败会 console.warn 留痕（审计口径），这里静音，免得 CI 日志被堆栈刷屏
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    refSignMock.mockRejectedValueOnce(new Error('network down'))
    const { of } = await createForm({
      draft: { form: {}, styleState: {}, refFiles: [{ name: 'a.png', filePath: 'references/a.png' }] }
    })
    await flushPromises()
    expect(of.refFileList.value.map(f => f.filePath)).toEqual(['references/a.png'])
    expect(of.refFileList.value[0].url).toBeNull()
    expect(ElMessage.warning).not.toHaveBeenCalled()
    warnSpy.mockRestore()
  })

  it('签不出来的参考图：摘掉该条并提示一次（不让它在提交时才炸 ILLEGAL_PATH）', async () => {
    vi.useFakeTimers()
    refSignMock.mockResolvedValueOnce({
      items: [{ filePath: 'references/ok.png', url: '/uploads/references/ok.png?sig=test' }]
    })
    const { of } = await createForm({
      draft: {
        form: {},
        styleState: {},
        refFiles: [
          { name: 'ok.png', filePath: 'references/ok.png' },
          { name: 'gone.png', filePath: 'references/gone.png' }
        ]
      }
    })
    await flushPromises()
    expect(of.refFileList.value.map(f => f.filePath)).toEqual(['references/ok.png'])
    expect(of.refFileList.value[0].url).toBe('/uploads/references/ok.png?sig=test')
    expect(ElMessage.warning).toHaveBeenCalledWith('orderForm.refRestoreExpired')
    // 失效张数必须真的带进文案参数（i18n mock 返回裸 key，靠调用日志核对插值）
    expect(i18nCalls.args).toContainEqual(['orderForm.refRestoreExpired', { n: 1 }])
  })

  it('现签只补恢复出来的条目，不动恢复弹窗期间新贴的图', async () => {
    vi.useFakeTimers()
    const { of } = await createForm({
      draft: { form: {}, styleState: {}, refFiles: [{ name: 'old.png', filePath: 'references/old.png' }] }
    })
    await flushPromises()
    // 模拟恢复后又贴了一张（真实顺序：现签在恢复后立即发起，新条目可能先到）
    of.refFileList.value.push({ name: 'new.png', uid: 'u-new', status: 'success', url: '/uploads/references/new.png', filePath: 'references/new.png' })
    expect(of.refFileList.value.map(f => f.url)).toEqual([
      '/uploads/references/old.png?sig=test',
      '/uploads/references/new.png'
    ])
  })

  it('restoreDraft：恢复后提交 references 与草稿顺序一致', async () => {
    vi.useFakeTimers()
    const { of } = await createForm({
      draft: {
        form: {},
        styleState: {},
        refFiles: [
          { name: 'b.png', filePath: 'references/b.png' },
          { name: 'a.png', filePath: 'references/a.png' }
        ]
      }
    })
    of.form.clientQq = '12345678'
    await of.submit()
    expect(orderCreateMock.mock.calls[0][0].references).toEqual(['references/b.png', 'references/a.png'])
  })

  it('restoreDraft：脏条目（缺 name / 前缀不符 / 非字符串 / 非对象）静默丢弃', async () => {
    vi.useFakeTimers()
    const { of } = await createForm({
      draft: {
        form: { clientQq: '12345678' },
        styleState: {},
        refFiles: [
          { name: 'ok.png', filePath: 'references/ok.png' },
          { filePath: 'references/no-name.png' },
          { name: '   ', filePath: 'references/blank-name.png' },
          { name: 'wrong-prefix.png', filePath: 'images/wrong.png' },
          { name: 'no-path.png' },
          { name: 'num-path.png', filePath: 42 },
          'garbage',
          null
        ]
      }
    })
    expect(of.refFileList.value.map(f => f.filePath)).toEqual(['references/ok.png'])
    expect(of.refFileList.value[0].uid).toBe('draft-0')
  })

  it('提交成功仍清草稿键（只恢复出参考图也算内容）', async () => {
    vi.useFakeTimers()
    const { of } = await createForm({
      draft: { form: {}, styleState: {}, refFiles: [{ name: 'a.png', filePath: 'references/a.png' }] }
    })
    expect(of.refFileList.value).toHaveLength(1)
    of.form.clientQq = '12345678'
    await of.submit()
    expect(orderApi.create).toHaveBeenCalledTimes(1)
    expect(sessionStorage.getItem('orderForm_draft_alice')).toBeNull()
  })
})

// ─── URL query 预选 ───

describe('URL query 预选', () => {
  it('多画风：styleId+sizeId 有效 → 直接选中画风和尺寸', async () => {
    const { of } = await createForm({ query: { styleId: '11', sizeId: '111' } })
    expect(of.selectedStyleId.value).toBe(11)
    expect(of.selectedSizeId.value).toBe(111)
    expect(of.queryPreselect.sizeId).toBe(111)
  })

  it('仅 styleId 有效 → 只选画风，尺寸不选', async () => {
    const { of } = await createForm({ query: { styleId: '11' } })
    expect(of.selectedStyleId.value).toBe(11)
    expect(of.selectedSizeId.value).toBeNull()
  })

  it('sizeId 属于展示态 → 不预选', async () => {
    const { of } = await createForm({ query: { styleId: '11', sizeId: '113' } })
    expect(of.selectedSizeId.value).toBeNull()
  })

  it('sizeId 不属于 query 选中的画风 → 忽略尺寸预选', async () => {
    const { of } = await createForm({ query: { styleId: '12', sizeId: '111' } })
    expect(of.selectedSizeId.value).toBeNull()
  })

  it('F4：画风+尺寸都预选 → 横幅显示两者', async () => {
    const { of } = await createForm({ query: { styleId: '11', sizeId: '111' } })
    expect(of.preselectBannerText.value).toBe('orderForm.preselectedBoth')
  })

  it('F4：用户改选尺寸 → 横幅自动消失', async () => {
    const { of } = await createForm({ query: { styleId: '11', sizeId: '111' } })
    of.selectSize(112)
    expect(of.preselectBannerText.value).toBe('')
  })

  it('F4：无 query → 无横幅', async () => {
    const { of } = await createForm()
    expect(of.preselectBannerText.value).toBe('')
  })
})

// ─── 校验规则 ───

describe('校验规则', () => {
  it('agreed 校验：有须知 + 未勾选 → 报错', async () => {
    const { of } = await createForm()
    await expect(new Promise<void>((resolve, reject) => {
      of.rules.agreed[0].validator(null, false, (err: unknown) => (err ? reject(err) : resolve()))
    })).rejects.toMatchObject({ message: 'order.validation.agreeRequired' })
  })

  it('agreed 校验：有须知 + 已勾选 → 通过', async () => {
    const { of } = await createForm()
    await expect(new Promise<void>((resolve, reject) => {
      of.rules.agreed[0].validator(null, true, (err: unknown) => (err ? reject(err) : resolve()))
    })).resolves.toBeUndefined()
  })

  it('crossBorderAgreed 校验（v85）：未勾 → 报错；勾上 → 通过', async () => {
    const { of } = await createForm()
    const rule = of.rules.crossBorderAgreed[0] as
      { validator: (rule: unknown, value: unknown, cb: (error?: Error) => void) => void }

    let message: string | null = null
    rule.validator(null, false, (error?: Error) => { message = error ? error.message : null })
    expect(message).toBe('order.validation.crossBorderRequired')

    let passed: string | null = 'unset'
    rule.validator(null, true, (error?: Error) => { passed = error ? error.message : null })
    expect(passed).toBeNull()
  })

  it('agreed 校验：无须知内容 → 不要求勾选', async () => {
    const { of } = await createForm({ profile: { ...MOCK_PROFILE, rules: '' } })
    await expect(new Promise<void>((resolve, reject) => {
      of.rules.agreed[0].validator(null, false, (err: unknown) => (err ? reject(err) : resolve()))
    })).resolves.toBeUndefined()
  })

  it('clientQq 为必填', async () => {
    const { of } = await createForm()
    expect(of.rules.clientQq[0].required).toBe(true)
  })

  // issue #50-5：QQ 格式与服务端 POST /api/orders 同口径（5-15 位数字，提交前 trim）
  describe('clientQq 格式（#50-5）', () => {
    it('5 位数字 → 通过', async () => {
      const { of } = await createForm()
      expect(runQqFormat(of.rules, '12345')).toBeNull()
    })

    it('4 位数字 → 拒（低于 minLength 5）', async () => {
      const { of } = await createForm()
      expect(runQqFormat(of.rules, '1234')).toBe('errors.QQ_FORMAT')
    })

    it('16 位数字 → 拒（超过 maxLength 15）', async () => {
      const { of } = await createForm()
      expect(runQqFormat(of.rules, '1234567890123456')).toBe('errors.QQ_FORMAT')
    })

    it('含字母/空格 → 拒（服务端 pattern ^[0-9]+$）', async () => {
      const { of } = await createForm()
      expect(runQqFormat(of.rules, '1234a')).toBe('errors.QQ_FORMAT')
      expect(runQqFormat(of.rules, '123 456')).toBe('errors.QQ_FORMAT')
    })

    it('首尾空格 trim 后合法 → 通过', async () => {
      const { of } = await createForm()
      expect(runQqFormat(of.rules, '  12345  ')).toBeNull()
    })

    it('空值不报格式错（交给 required 规则，避免双报）', async () => {
      const { of } = await createForm()
      expect(runQqFormat(of.rules, '')).toBeNull()
    })
  })
})

// ─── 提交 ───

describe('提交', () => {
  it('校验失败 → 不调用 API，submitting 保持 false', async () => {
    const { of, formRef } = await createForm()
    formRef.value.validate.mockResolvedValueOnce(false)
    await of.submit()
    expect(orderApi.create).not.toHaveBeenCalled()
    expect(of.submitting.value).toBe(false)
  })

  it('提交成功 → payload 为 SPEC-PRICE-2 契约（styleSizeId + styleAddons，无旧字段）', async () => {
    const { of } = await createForm()
    of.selectStyle(11)
    of.selectSize(111)
    ;(of.styleAddonSelections as AddonSelections)[1111].toggled = true
    ;(of.styleAddonSelections as AddonSelections)[1112].quantity = 2
    of.toggleUsage(1114)
    of.toggleRush(1116)
    await settlePrice()
    of.form.clientQq = '12345678'
    of.form.agreed = true
    of.form.crossBorderAgreed = true
    await of.submit()
    expect(orderApi.create).toHaveBeenCalledTimes(1)
    const payload = orderCreateMock.mock.calls[0][0]
    expect(payload.styleSizeId).toBe(111)
    expect(payload.styleAddons).toEqual([
      { styleAddonId: 1111 },
      { styleAddonId: 1112, quantity: 2 },
      { styleAddonId: 1114 },
      { styleAddonId: 1116 }
    ])
    expect(payload).not.toHaveProperty('tierId')
    expect(payload).not.toHaveProperty('usageMultiplierId')
    expect(payload).not.toHaveProperty('rushMultiplierId')
    // 2026-11-29 v85：服务端必填的同意三字段（版本号/出境同意/语种白名单）
    expect(payload.crossBorderAgreed).toBe(true)
    expect(payload.consentLocale).toBe('zh-CN')
    expect(payload.agreementVersionDisplayed).toBe('')
    // D-2（R-9）: 提交带 idempotency-key header（UUID）
    const options = orderCreateMock.mock.calls[0][1]
    expect(options.headers['idempotency-key']).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect(of.showSuccess.value).toBe(true)
    expect(of.resultNo.value).toBe('ALICE-001')
    // 提交成功清草稿键
    expect(sessionStorage.getItem('orderForm_draft_alice')).toBeNull()
  })

  it('成功下单后表单锁定：再次提交不得以新幂等键变成第二单', async () => {
    // 回归（2026-12-08 深调 M-4）：成功后 submitIdemKey 被置空，而成功弹窗可被 Esc 关掉，
    // 表单仍可再次提交 → 生成新 key → 重复下单。
    const { of } = await createForm()
    of.selectStyle(11)
    of.selectSize(111)
    await settlePrice()
    of.form.clientQq = '12345678'
    of.form.agreed = true
    of.form.crossBorderAgreed = true

    await of.submit()
    expect(orderApi.create).toHaveBeenCalledTimes(1)
    expect(of.orderSubmitted.value).toBe(true)

    await of.submit()
    expect(orderApi.create).toHaveBeenCalledTimes(1)
  })

  it('存储被禁用时下单成功：清草稿删键抛 SecurityError 不得把成功单变成错误提示（深调 m-10 / PR146 审计 m4）', async () => {
    const { of } = await createForm()
    of.selectStyle(11)
    of.selectSize(111)
    await settlePrice()
    of.form.clientQq = '12345678'
    of.form.agreed = true
    of.form.crossBorderAgreed = true

    // 只在提交这一刻让删键失败（实例级 spy：happy-dom Storage 方法在实例上，原型 spy 依赖读取时序）
    const spy = vi.spyOn(sessionStorage, 'removeItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    try {
      await of.submit()
      expect(spy).toHaveBeenCalledWith('orderForm_draft_alice')
    } finally {
      spy.mockRestore()
    }
    expect(orderApi.create).toHaveBeenCalledTimes(1)
    expect(of.showSuccess.value).toBe(true)
    expect(of.orderSubmitted.value).toBe(true)
    expect(ElMessage.error).not.toHaveBeenCalled()
  })

  it('v85：提交带服务端版本号（读 /api/legal/info）+ consentLocale 白名单', async () => {
    const { of } = await createForm()
    // 挂载期取到的是 null（setupMocks 默认），这里换成真实形状并清缓存，模拟「服务端版本号已下发」
    legalInfoMock.mockResolvedValue({
      agreementVersion: '2026-11-29', effectiveAt: '2026-11-29',
      operatorName: '拾绘', contactEmail: 'hi@example.com', serverRegion: '美国', cloudProvider: 'Hetzner'
    })
    resetLegalInfoCache()
    of.selectStyle(11)
    of.selectSize(111)
    await settlePrice()
    of.form.clientQq = '12345678'
    of.form.agreed = true
    of.form.crossBorderAgreed = true
    await of.submit()
    const payload = orderCreateMock.mock.calls[0][0]
    expect(payload.agreementVersionDisplayed).toBe('2026-11-29')
    expect(payload.crossBorderAgreed).toBe(true)
    expect(payload.consentLocale).toBe('zh-CN')
  })

  it('条款更新后撤销旧勾选，重新确认再提交使用新版', async () => {
    const { of } = await createForm({ query: { styleId: '11', sizeId: '111' } })
    await settlePrice()
    legalInfoMock.mockResolvedValueOnce({ agreementVersion: 'old' }).mockResolvedValueOnce({ agreementVersion: 'new' })
    orderCreateMock.mockRejectedValueOnce({ code: 'LEGAL_UPDATED' })
    of.form.termsAgreed = true
    await of.submit()
    expect(of.form.termsAgreed).toBe(false)
    expect(of.legalInfo.value?.agreementVersion).toBe('new')
    of.form.termsAgreed = true
    await of.submit()
    expect(orderCreateMock.mock.calls.map(([payload]) => payload.agreementVersionDisplayed)).toEqual(['old', 'new'])
  })

  it('提交失败 → 错误消息提示，showSuccess 保持 false', async () => {
    orderCreateMock.mockRejectedValueOnce(new Error('服务器错误'))
    const { of } = await createForm()
    of.selectStyle(11)
    of.selectSize(111)
    await settlePrice()
    of.form.clientQq = '12345678'
    await of.submit()
    expect(ElMessage.error).toHaveBeenCalledWith('服务器错误')
    expect(of.showSuccess.value).toBe(false)
  })

  it('D-2: 同一次提交失败重试复用同 key；成功后表单锁定，不再换 key 重提', async () => {
    const { of } = await createForm()
    of.selectStyle(11)
    of.selectSize(111)
    await settlePrice()
    of.form.clientQq = '12345678'
    orderCreateMock.mockRejectedValueOnce(new Error('服务器错误'))
    await of.submit()
    await of.submit()
    const key1 = orderCreateMock.mock.calls[0][1].headers['idempotency-key']
    const key2 = orderCreateMock.mock.calls[1][1].headers['idempotency-key']
    expect(key1).toBe(key2)
    // M-4（2026-12-08）：成功即锁定表单。旧契约「成功后换新 key」在 Esc 关掉成功弹窗后可再下一单，
    // 同一份表单数据变成第二张订单；新单请回主页重新进入（表单与幂等键一起重来）。
    of.form.clientQq = '87654321'
    await of.submit()
    expect(orderCreateMock).toHaveBeenCalledTimes(2)
  })

  it('TASK2-01: 信封解密失败 409 → 保留原 key、展示不可重试提示、不自动重提（防重复下单/扣款）', async () => {
    const message = '该提交可能已受理，请勿重复提交；如未确认请联系客服'
    orderCreateMock.mockRejectedValueOnce(Object.assign(new Error(message), { code: 'IDEMPOTENCY_ENVELOPE_INVALID' }))
    orderCreateMock.mockResolvedValueOnce({ orderNo: 'ALICE-002' })
    const { of } = await createForm()
    of.selectStyle(11)
    of.selectSize(111)
    await settlePrice()
    of.form.clientQq = '12345678'

    await of.submit()
    expect(ElMessage.error).toHaveBeenCalledWith(message)
    expect(of.showSuccess.value).toBe(false)
    // 用户再次点提交：必须沿用同一个 key（清 key 会以新意图再落一单）
    await of.submit()
    const key1 = orderCreateMock.mock.calls[0][1].headers['idempotency-key']
    const key2 = orderCreateMock.mock.calls[1][1].headers['idempotency-key']
    expect(key2).toBe(key1)
  })

  it('issue #50-1：报价未就绪 → 拦下提交并提示；报价就位后放行', async () => {
    const { of } = await createForm()
    of.selectStyle(11)
    of.selectSize(111)
    of.form.clientQq = '12345678'
    of.form.agreed = true
    expect(of.priceBlocking.value).toBe(true)
    await of.submit()
    expect(orderApi.create).not.toHaveBeenCalled()
    expect(ElMessage.warning).toHaveBeenCalledWith('orderForm.priceNotReady')
    expect(of.submitting.value).toBe(false)

    await settlePrice()
    expect(of.priceBlocking.value).toBe(false)
    await of.submit()
    expect(orderApi.create).toHaveBeenCalledTimes(1)
  })

  it('issue #50-2：计价失败 → 报价态出「待确认」而非基础价，且提交被拦', async () => {
    const { of } = await createForm()
    calcPriceMock.mockRejectedValue(new Error('boom'))
    of.selectStyle(11)
    of.selectSize(111)
    await settlePrice()
    expect(of.styleDisplayCents.value).toBeNull()
    expect(of.priceStatusText.value).toBe('orderForm.pricePending')
    expect(of.priceBlocking.value).toBe(true)
  })

  it('issue #50-6：填了折扣码但未验证 → 拦下提交；验证通过后带码放行', async () => {
    const { of } = await createForm()
    of.selectStyle(11)
    of.selectSize(111)
    of.form.discountCode = 'SAVE10'
    await settlePrice()
    of.form.clientQq = '12345678'
    of.form.agreed = true

    await of.submit()
    expect(orderApi.create).not.toHaveBeenCalled()
    expect(ElMessage.warning).toHaveBeenCalledWith('orderForm.discountNotValidated')
    expect(of.submitting.value).toBe(false)

    ;(of.discountResult as { value: unknown }).value = { discountType: 'percent', discountValue: 10 }
    await of.submit()
    expect(orderApi.create).toHaveBeenCalledTimes(1)
    expect(orderCreateMock.mock.calls[0][0].discountCode).toBe('SAVE10')
  })

  it('#61-②：列表里有无 filePath 条目（在途/失败）→ 提交拦下并提示，不再静默丢图', async () => {
    const { of } = await createForm()
    of.selectStyle(11)
    of.selectSize(111)
    await settlePrice()
    of.form.clientQq = '12345678'
    of.form.agreed = true
    // 模拟 EP 已落条目但上传未完成/失败（无 filePath）
    landRefItem(of, 'inflight.png', 'u-inflight')
    await of.submit()
    expect(orderApi.create).not.toHaveBeenCalled()
    expect(ElMessage.warning).toHaveBeenCalledWith('orderForm.refNotReady')
    expect(of.submitting.value).toBe(false)
    // 移除该条后放行（提交载荷与列表同源，不再静默少图）
    of.refFileList.value.splice(0, 1)
    await of.submit()
    expect(orderApi.create).toHaveBeenCalledTimes(1)
    expect(orderCreateMock.mock.calls[0][0].references).toEqual([])
  })
})

// ─── #65 尾巴清收：提交时二次校验接单状态 ───
// 入口门禁（OrderForm 的 orderBlockReason 空态）只看挂载时快照；客户填表期间画师切 full/break/hidden
// 时，提交前现拉画像复核：非 open 回写 artist（空态横幅立即生效）并拦下，不发注定 400 的请求。
describe('#65 提交时二次校验接单状态', () => {
  it('最后一个名额已被本单占用，丢失回执后用原键重试仍能取回订单', async () => {
    const { of } = await createForm()
    orderCreateMock.mockRejectedValueOnce(new Error('响应丢失'))
    await of.submit()
    expect(of.showSuccess.value).toBe(false)

    getProfileMock.mockResolvedValue(FULL_BATCH)
    await of.submit()
    expect(orderCreateMock).toHaveBeenCalledTimes(2)
    const [first, retry] = orderCreateMock.mock.calls
    expect(retry[1].headers['idempotency-key']).toBe(first[1].headers['idempotency-key'])
    expect(of.resultNo.value).toBe('ALICE-001')
    expect(of.showSuccess.value).toBe(true)
  })

  it('填写期间最后一个候补位被占用，停止提交并显示已满', async () => {
    const { of } = await createForm()
    of.form.clientQq = '12345678'
    of.form.agreed = true
    getProfileMock.mockResolvedValueOnce(FULL_BATCH)
    await of.submit()
    expect(orderApi.create).not.toHaveBeenCalled()
    expect(of.submitting.value).toBe(false)
    expect(ElMessage.error).toHaveBeenCalledWith('errors.BATCH_FULL')
    expect(of.orderBlockReason.value).toBe('errors.BATCH_FULL')
  })

  it('挂载时 open、提交瞬间画师已切 full → 拦下：回写 artist、提示、不发 create', async () => {
    const { of } = await createForm()
    of.form.clientQq = '12345678'
    of.form.agreed = true
    // 提交时的现拉画像返回 full（mockResolvedValueOnce 优先于 setupMocks 的默认值）
    getProfileMock.mockResolvedValueOnce({ ...MOCK_PROFILE, status: 'full' })

    await of.submit()

    expect(orderApi.create).not.toHaveBeenCalled()
    expect(of.artist.value!.status).toBe('full')
    expect(ElMessage.error).toHaveBeenCalledWith('errors.ARTIST_NOT_OPEN')
    expect(of.submitting.value).toBe(false)
  })

  it('hidden 最小画像同样拦下（回写后 OrderForm 空态分支即接管）', async () => {
    const { of } = await createForm()
    of.form.clientQq = '12345678'
    of.form.agreed = true
    getProfileMock.mockResolvedValueOnce({ id: 1, name: 'Alice', subdomain: 'alice', status: 'hidden' })

    await of.submit()

    expect(orderApi.create).not.toHaveBeenCalled()
    expect(of.artist.value!.status).toBe('hidden')
    expect(ElMessage.error).toHaveBeenCalledWith('errors.ARTIST_NOT_OPEN')
  })

  it('现拉画像仍 open → 正常放行（幂等键照常携带）', async () => {
    const { of } = await createForm()
    of.form.clientQq = '12345678'
    of.form.agreed = true

    await of.submit()

    expect(orderApi.create).toHaveBeenCalledTimes(1)
    expect(orderCreateMock.mock.calls[0][1].headers['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('预检请求失败 → 不拦提交（权威判定在服务端 POST /api/orders，网络抖动不误杀）', async () => {
    const { of } = await createForm()
    of.form.clientQq = '12345678'
    of.form.agreed = true
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    getProfileMock.mockRejectedValueOnce(new Error('网络抖动'))

    await of.submit()

    expect(orderApi.create).toHaveBeenCalledTimes(1)
    expect(of.showSuccess.value).toBe(true)
    warnSpy.mockRestore()
  })
})

// ─── #50-1 守卫复检（CONTRACT-4） ───
// #65 在 submit() 里插了一次真实网络往返（现拉公开画像）；它排在 priceBlocking 预检之后，
// 期间客户仍可改尺寸/增项 → 报价转脏。缺复检时就会「按旧预览价确认、以新选择下单」。
describe('#50-1 提交前报价守卫复检（CONTRACT-4）', () => {
  it('预检 await 期间报价转脏 → 复检拦截：不发 create、复位 submitting、提示报价未就绪', async () => {
    const { of } = await createForm()
    of.selectStyle(11)
    of.selectSize(111)
    await settlePrice() // 报价就位，priceBlocking=false，预检入口能过
    of.form.clientQq = '12345678'
    of.form.agreed = true

    // 把提交预检的现拉画像挂起，模拟公网 RTT 窗口（mockImplementationOnce 只吃这一枪）
    let resolveProfile: (p: unknown) => void = () => {}
    getProfileMock.mockImplementationOnce(() => new Promise(resolve => { resolveProfile = resolve }))

    const pending = of.submit()
    await flushPromises() // 走到 await fetchArtistPublicProfile，submit 停在预检
    expect(of.submitting.value).toBe(true)
    expect(orderApi.create).not.toHaveBeenCalled()

    // 窗口内换尺寸 → scheduleStyleCalc 立即置 priceStale → priceBlocking 变真
    of.selectSize(112)
    expect(of.priceBlocking.value).toBe(true)

    resolveProfile({ ...MOCK_PROFILE })
    await pending

    expect(orderApi.create).not.toHaveBeenCalled() // 复检命中，绝不按旧预览价下单
    expect(ElMessage.warning).toHaveBeenCalledWith('orderForm.priceNotReady')
    expect(of.submitting.value).toBe(false) // 提交锁已复位，客户可等报价就绪后重试
  })
})

// ─── 参考图上传 ───
// issue #50-3：点选与粘贴必须共用 useOrderForm.refFileList 一个数组（EP 走 v-model:file-list）。
// 这里的 landRefItem 模拟 EP 的 onStart（选文件即把条目落进同一数组），随后调 http-request，
// 与真实时序一致——回退到「两个数组」时，点选条目不会带 filePath，用例即转红。

/** 模拟 EP onStart：选文件先把条目落进共享数组（真实由 v-model:file-list 回写） */
function landRefItem(of: ReturnType<typeof useOrderForm>, name: string, uid: string) {
  of.refFileList.value.push({ name, uid, status: 'ready' })
}

/** 模拟 EP 点选一张：落条目 → http-request（见 DetailStep.vue 的 v-model:file-list） */
async function pickRefItem(of: ReturnType<typeof useOrderForm>, name: string, uid: string) {
  landRefItem(of, name, uid)
  const file = { size: 1024, name, uid } as unknown as File & { uid: string | number }
  await of.handleRefUpload({ file })
  return file
}

function makeRefFile(name: string): File {
  return new File([new Uint8Array(8)], name, { type: 'image/png' })
}

describe('参考图上传', () => {
  it('文件超过 10MB → 警告 + throw（EP 标记失败，不误标成功）', async () => {
    const { of } = await createForm()
    const bigFile = new File([new ArrayBuffer(11 * 1024 * 1024)], 'big.png', { type: 'image/png' })
    // #61-①：照 ManualOrderLeft a1 先例改 throw——裸 return 会让 EP 把超限文件标成已上传
    await expect(of.handleRefUpload({ file: bigFile as File & { uid: string | number } })).rejects.toThrow('orderForm.fileTooBig')
    expect(uploadApi.reference).not.toHaveBeenCalled()
    expect(ElMessage.warning).toHaveBeenCalledWith('orderForm.fileTooBig')
  })

  it('非图片扩展名 → 提示仍可上传', async () => {
    const { of } = await createForm()
    const file = new File(['x'], 'a.txt', { type: 'text/plain' })
    await of.handleRefUpload({ file: file as File & { uid: string | number } })
    expect(ElMessage.info).toHaveBeenCalledWith('orderForm.typeWarning')
    expect(uploadApi.reference).toHaveBeenCalled()
  })

  it('上传成功 → 按 uid 回填同一数组的条目（不新增），提交 references 取自该数组', async () => {
    const { of } = await createForm()
    await pickRefItem(of, 'a.png', 'u-a')
    expect(of.refFileList.value).toHaveLength(1)
    expect(of.refFileList.value[0].filePath).toBe('references/a.png')
    of.form.clientQq = '12345678'
    await of.submit()
    expect(orderCreateMock.mock.calls[0][0].references).toEqual(['references/a.png'])
  })

  it('从同一数组移除条目（EP on-remove 即过滤数组）→ 提交不再带该路径', async () => {
    const { of } = await createForm()
    await pickRefItem(of, 'a.png', 'u-a')
    of.refFileList.value.splice(0, 1)
    of.form.clientQq = '12345678'
    await of.submit()
    expect(orderCreateMock.mock.calls[0][0].references).toEqual([])
  })

  it('上传失败 → 错误消息提示', async () => {
    refUploadMock.mockRejectedValueOnce(new Error('上传失败'))
    const { of } = await createForm()
    const file = new File(['x'], 'a.png', { type: 'image/png' })
    await expect(of.handleRefUpload({ file: file as File & { uid: string | number } })).rejects.toThrow('上传失败')
    expect(ElMessage.error).toHaveBeenCalledWith('上传失败')
  })

  it('点选 3 张 + 粘贴 3 张 → 合并后共 5 张，第 6 张被拒（上限只在同一数组判一次）', async () => {
    const { of } = await createForm()
    for (let i = 0; i < 3; i++) await pickRefItem(of, `pick${i}.png`, `u-pick-${i}`)
    // 点选链路必须写进同一数组（旧实现只 push uploadedRefs，这里就是空的）
    expect(of.refFileList.value).toHaveLength(3)
    expect(of.refFileList.value.every(f => !!f.filePath)).toBe(true)

    refUploadMock.mockClear()
    await pasteCapture.onFiles!([makeRefFile('p0.png'), makeRefFile('p1.png'), makeRefFile('p2.png')])

    // 3 张粘贴只剩 2 个名额：第 3 张在循环入口被上限拦下（break + 一次提示）
    expect(refUploadMock).toHaveBeenCalledTimes(2)
    expect(of.refFileList.value).toHaveLength(MAX_IMAGE_COUNT)
    expect(ElMessage.warning).toHaveBeenCalledWith('orderForm.refExceed')
  })

  it('提交 payload 的 references 与 refFileList 同源（同一数组取 filePath，顺序一致）', async () => {
    const { of } = await createForm()
    await pickRefItem(of, 'a.png', 'u-a')
    await pasteCapture.onFiles!([makeRefFile('b.png')])
    of.form.clientQq = '12345678'
    await of.submit()
    const payload = orderCreateMock.mock.calls[0][0]
    expect(payload.references).toEqual(['references/a.png', 'references/b.png'])
    expect(payload.references).toEqual(of.refFileList.value.map(f => f.filePath))
  })

  it('#61-③：回填覆写 blob: 预览 URL 前先 revokeObjectURL（不再泄漏 blob 句柄）', async () => {
    const { of } = await createForm()
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL')
    // 模拟 EP onStart 落条目时写入的 blob: 本地预览（真实链路里 handleStart 会 createObjectURL）
    landRefItem(of, 'a.png', 'u-a')
    of.refFileList.value[0].url = 'blob:mock-preview-a'
    await of.handleRefUpload({ file: { size: 1024, name: 'a.png', uid: 'u-a' } as unknown as File & { uid: string | number } })
    expect(revokeSpy).toHaveBeenCalledWith('blob:mock-preview-a')
    // 服务端 URL 已覆写进同一条目
    expect(of.refFileList.value[0].url).toBe('/uploads/references/a.png')
    revokeSpy.mockRestore()
  })
})
// ─── issue #125：用例间清场 ───
describe('issue #125 用例间清场', () => {
  it('TC-125-01: 前序用例不留 500ms 草稿落盘定时器（否则跨用例写回同一个草稿键）', async () => {
    // 本用例故意什么都不做，只等一个「草稿防抖周期 + 余量」。
    // 若前面任何一个用例的实例没被卸载，它的 setTimeout(saveDraft, 500) 会在这 600ms 内触发，
    // 把那个实例的空表单 + 11/111 + 默认增项写回 orderForm_draft_alice —— 正是 CI 失败载荷的形状。
    // 断言必须为 null：这里没有任何本用例自己产生的草稿内容。
    sessionStorage.clear()
    await new Promise(r => setTimeout(r, 600))
    expect(sessionStorage.getItem('orderForm_draft_alice')).toBeNull()
  })
})
