/**
 * useOrderForm — 约稿表单业务逻辑核心（R58-1；SPEC-PRICE-2 v50 统一价格模型）
 *
 * 将约稿表单的全部业务逻辑从页面组件中剥离，使页面只保留布局与样式。
 * 分步引导布局、以及未来的下单页多模板（小票风/杂志风等）
 * 都将共享此逻辑核心——模板只负责布局壳，逻辑零重复。
 *
 * SPEC-PRICE-2 唯一计价公式（与后端 calculate-style-price 严格一致）：
 *   最终价 = (基础价 + Σ固定增项 + Σ百分比增项[只按基础价]) × 用途 × 加急 − 折扣
 * 增项三类（后端 category 真实维度）：
 *   - add 普通增项：多选共存（开关类/个数类，支持 ¥ 或 %）
 *   - usage 用途：顾客最多选一个
 *   - rush 加急：顾客最多选一个
 *
 * 封装的能力：
 * - 数据加载：画师资料 / 画风与尺寸 / 须知 / 流程 / 折扣开关与分期比例
 * - 画风 → 尺寸 → 增项三步选择 + 实时计价（300ms 防抖调后端 calculate-style-price）
 * - 表单校验规则（QQ 必填 / 须知同意必勾）
 * - 参考图上传（文件选择 + Ctrl+V 粘贴，走相同校验）
 * - 订单提交（API 调用 + 错误 toast + loading + 成功弹窗状态）
 * - 合规同意（2026-11-29 整改）：A（18+ 与服务条款/隐私政策）在第 1 步、B（出境单独同意）
 *   在第 3 步参考图上传区；提交带 agreementVersionDisplayed / termsAgreed / crossBorderAgreed / consentLocale
 * - R57 表单防丢失（sessionStorage 草稿 + beforeunload 拦截 + 恢复询问）
 *
 * 巨型文件防阀（800 行硬上限）拆分口径：R57 草稿单元（落盘节流/恢复过滤/离开拦截）
 * 本体在 ./orderFormHelpers.ts；折扣码单元在 ./orderFormDiscount.ts；
 * 参考图单元（凭证锁定/文件选择/粘贴上传）在 ./orderFormRefs.ts。
 * 本文件把自有状态的引用交过去，读写仍指向同一份数据，行为不变。
 *
 * 用法：
 *   const formRef = ref(null)          // 模板中 el-form 的 ref
 *   const of = useOrderForm(subdomain, formRef)
 *
 * @param subdomain 画师子域名（来自 route.params）
 * @param formRef 页面模板中 el-form 的 ref（提交时校验用）
 */
import { ref, reactive, computed, onMounted, onUnmounted } from 'vue'
import type { Ref } from 'vue'
import { artistPublicApi, orderApi } from '../api/index'
import type { ApiError } from '../api/index'
import { fetchArtistPublicProfile } from './useArtistPublicProfile'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useI18n } from 'vue-i18n'
import { sanitizeHtml } from '../utils/sanitize'
import { loadLegalInfo, resetLegalInfoCache } from './useLegalInfo'
import { formatYuanTrimmed } from '../utils/money'
import { getAnonToken } from '../utils/track'
import { generateId } from '../utils/id'
import { shouldRotateIdempotencyKey } from '../utils/idempotency'
import { hydrateDraftRefUrls } from './draftRefThumbs'
import { useOrderFormDraft } from './orderFormHelpers'
import { useOrderFormDiscount } from './orderFormDiscount'
import { useOrderFormRefUpload, useOrderFormRefPaste } from './orderFormRefs'
import { useStylePricing } from './useStylePricing'
import type {
  ArtistPublicProfile, LegalInfo, PublicArtStyle, PublicPricingResult,
  WorkflowStageDTO
} from '../api/types'
import type { InstallmentItem } from '../views/client/order-form/types'

/** el-form ref 最小结构（提交时只做 validate） */
interface OrderFormRefLike {
  validate: () => Promise<unknown>
}

// 和服务端创建订单的两项限制一致。月度额度仅用于展示，不能单凭 effectiveStatus 拒单。
function getOrderBlockReason(profile: ArtistPublicProfile) {
  if (profile.status !== 'open') return 'errors.ARTIST_NOT_OPEN'
  const { batchLimit, formalCount, bufferLimit, bufferCount } = profile
  if (batchLimit != null && formalCount >= batchLimit && bufferCount >= bufferLimit) {
    return 'errors.BATCH_FULL'
  }
  return null
}

export function useOrderForm(subdomain: string, formRef: Ref<OrderFormRefLike | null>, initialQuery: Record<string, unknown> = {}) {
  const { t, locale } = useI18n()

  // ─── 数据加载状态 ───
  const artist = ref<ArtistPublicProfile | null>(null)
  const orderBlockReason = computed(() => artist.value && getOrderBlockReason(artist.value))
  const rulesContent = ref('')
  const loading = ref(true)
  const workflowStages = ref<WorkflowStageDTO[]>([])
  /** 公开报价元数据（getPricing：installments 分期比例 + discountEnabled） */
  const pricingData = ref<PublicPricingResult | null>(null)
  /**
   * 公开法务信息（GET /api/legal/info：版本号 + 站方四字段）。
   * 版本号唯一事实源在服务端；模板里的 B 夹注用它填地区/接收方/邮箱。
   */
  const legalInfo = ref<LegalInfo | null>(null)

  // ─── 画风/尺寸状态（SPEC-PRICE-2 唯一下单模型） ───
  /** 公开画风列表（GET /public/styles/:subdomain，只含 is_active=1） */
  const styles = ref<PublicArtStyle[]>([])
  const {
    isStyleMode, isMultiStyle, selectedStyleId, selectedStyle, selectedSizeId, selectedSize, changeSize,
    availableStyleAddons, regularAddons, usageAddons, rushAddons, selectedUsageId, selectedRushId,
    toggleUsage, toggleRush, styleAddonSelections, initStyleAddonDefaults, buildStyleAddons,
    formatStyleAddonPrice: styleAddonPriceText, stylePricePreview, styleCalcError, quotePending,
    scheduleStyleCalc, stopStyleCalc
  } = useStylePricing(styles, {
    getSubdomain: () => subdomain,
    getDiscountCode: (): string | null => discountResult.value ? form.discountCode.trim() || null : null
  })
  const stylePricingExpanded = ref(false)
  /** issue #50-1：下单成功后服务端权威总价（分），用于校正展示与复制文案 */
  const submittedTotalCents = ref<number | null>(null)

  // ─── v0.34 任务B：URL query 预选（主页选画风+尺寸后跳转带入） ───
  /** query 预选命中记录（restoreDraft 跳过依据 + OrderForm 初始步骤依据） */
  const queryPreselect = reactive<{ styleId: number | null; sizeId: number | null }>({ styleId: null, sizeId: null })
  const preselectExpired = ref(false)
  const legalUpdatedNeedsReconsent = ref(false)

  /**
   * v0.35 F4: 预选摘要横幅文案（REQ-024 F4-3：预选择必须可见、可改）。
   * 入口 A（展示柜带 query）预选命中时显示；用户手动改选后自动隐藏（此时摘要卡已反映实选）。
   */
  const preselectBannerText = computed(() => {
    if (!isStyleMode.value) return ''
    const styleHit = queryPreselect.styleId != null && selectedStyleId.value === queryPreselect.styleId
    const sizeHit = queryPreselect.sizeId != null && selectedSizeId.value === queryPreselect.sizeId
    if (styleHit && sizeHit && selectedStyle.value && selectedSize.value) {
      return t('orderForm.preselectedBoth', { style: selectedStyle.value.name, size: selectedSize.value.name })
    }
    // 仅画风预选：多画风才提示（单画风无「选画风」概念，与退化逻辑一致）
    if (styleHit && isMultiStyle.value && selectedSizeId.value == null && selectedStyle.value) {
      return t('orderForm.preselectedStyle', { style: selectedStyle.value.name })
    }
    return ''
  })

  // ─── 表单状态 ───
  const form = reactive({
    description: '',
    clientQq: '',
    clientName: '',
    // REQ-028 过渡期：QQ 通知通道未接通，下单页该勾选项已灰置，默认不勾（避免提交发不出来的提醒承诺）
    notifyEnabled: false,
    agreed: false,
    // REQ-042: 首单须勾选「已阅读服务条款/隐私政策」（前端门禁，未勾不可提交）
    // 2026-11-29 整改：A 前移到第 1 步，文案并入 18+（legal.termsAdult）；键名保持不变
    termsAgreed: false,
    // 2026-11-29 整改：B 出境单独同意（PIPL 39 条）——必须在第 3 步参考图上传区显式勾选，
    // 未勾时上传按钮与粘贴入口禁用；服务端要求字面 true（400 CROSS_BORDER_NOT_AGREED）
    crossBorderAgreed: false,
    discountCode: '', // v0.31 F3: 折扣码（验证通过后随订单提交，后端负责真正扣减）
    // REQ-045 三轨日期：严格留空，绝不从设备时区静默预填
    buyerExpectedDate: null as string | null,
    orderTimezone: null as string | null
  })

  // ─── 校验规则 ───
  const rules = {
    clientQq: [
      { required: true, message: () => t('orderForm.fillQq'), trigger: 'blur' },
      {
        // issue #50-5：与服务端 POST /api/orders 的 clientQq 逐字同口径（5-15 位数字），
        // 提交前也 trim，等价于对最终载荷校验；空值交给上一条 required，避免双报
        validator: (_rule: unknown, value: unknown, callback: (error?: Error) => void) => {
          const raw = String(value ?? '')
          if (!raw) callback()
          else if (!/^\d{5,15}$/.test(raw.trim())) callback(new Error(t('errors.QQ_FORMAT')))
          else callback()
        },
        trigger: 'blur'
      }
    ],
    agreed: [{
      validator: (_rule: unknown, value: unknown, callback: (error?: Error) => void) => {
        // R24：错误文案走 order.validation 命名空间（弹窗与行内提示一致）
        if (rulesContent.value && !value) callback(new Error(t('order.validation.agreeRequired')))
        else callback()
      },
      trigger: 'change'
    }],
    // REQ-042: 服务条款/隐私政策同意（恒必勾，与画师须知 agreed 相互独立）
    termsAgreed: [{
      validator: (_rule: unknown, value: unknown, callback: (error?: Error) => void) => {
        if (!value) callback(new Error(t('order.validation.termsRequired')))
        else callback()
      },
      trigger: 'change'
    }],
    // 2026-11-29 整改 B：出境单独同意（未勾不可提交；上传区另有一道 UI 门禁）
    crossBorderAgreed: [{
      validator: (_rule: unknown, value: unknown, callback: (error?: Error) => void) => {
        if (value !== true) callback(new Error(t('order.validation.crossBorderRequired')))
        else callback()
      },
      trigger: 'change'
    }]
  }

  // ─── 提交 / 成功状态 ───
  const submitting = ref(false)
  const showSuccess = ref(false)
  /** 已成功下单：表单就此锁定。成功后幂等键被置空，关掉成功弹窗再点提交会以新 key 变成第二单。 */
  const orderSubmitted = ref(false)
  const resultNo = ref('')
  // F1 围剿：下单成功响应一次下发客户令牌 + 完整追踪 URL（成功态展示/扫码/复制）
  const customerToken = ref('')
  const trackUrl = ref('')
  // D-2（R-9）: 下单幂等键——同一次提交意图（失败重试）复用同 key，
  // 提交成功后置空，同时 orderSubmitted 锁定表单（M-4：本页不再提交第二单；新单须回主页重新进入，
  // 表单与幂等键一起重来）。后端按 scope+key 去重，
  // 防双标签页/慢渲染双击产生两个订单；服务端错误不缓存，重试不受影响。
  let submitIdemKey: string | null = null

  // ─── 参考图上传 ───
  // 凭证锁定 + 文件选择上传本体在 ./orderFormRefs（逐字搬迁）；refFileList 引用交回本 composable
  const {
    refFileList, refFilePaths, getRefUploadToken, lockRefUploadToken, handleRefUpload
  } = useOrderFormRefUpload()

  // ─── 计算属性 ───
  const sanitizedRules = computed(() => sanitizeHtml(rulesContent.value))

  // ─── 折扣码 ───
  // 验证/竞态序号/预估金额本体在 ./orderFormDiscount（逐字搬迁）；状态以原引用交回，对外 API 不变
  const {
    discountEnabled, discountResult, discountError, discountValidating,
    validateDiscountCode, discountPreviewCents, discountedTotalYuan, invalidatePendingValidation
  } = useOrderFormDiscount({
    subdomain, form, selectedSizeId, stylePricePreview, pricingData, scheduleStyleCalc
  })

  // ─── 画风选择 + 计价 + 提交 ───
  function selectStyle(id: number) {
    if (selectedStyleId.value === id) return
    preselectExpired.value = false
    selectedStyleId.value = id
    changeSize(null)
    stylePricingExpanded.value = false
  }

  /** 选择尺寸（步骤 2）；展示态（showcase）尺寸不可选，明确提示 */
  function selectSize(id: number) {
    if (selectedSizeId.value === id) return
    const size = (selectedStyle.value?.sizes || []).find(sz => sz.id === id)
    if (!size) return
    if (size.display_status === 'showcase') {
      ElMessage.info(t('orderForm.sizeShowcaseBlocked'))
      return
    }
    preselectExpired.value = false
    changeSize(id)
  }

  /**
   * v0.34 任务B：应用 URL query 预选（?styleId=&sizeId=）
   * 主页画风展示柜选好画风+尺寸后跳转带入，用户无需重新点选。
   * 无效/已停用/转展示态的预选给出温和明确提示，引导买家重新选择，不再静默丢弃。
   */
  function applyQueryPreselect() {
    const q = initialQuery || {}
    if (q.styleId) {
      const style = styles.value.find(s => s.id === Number(q.styleId))
      if (!style) {
        preselectExpired.value = true
        return
      }
      selectedStyleId.value = queryPreselect.styleId = style.id
    }
    if (q.sizeId) {
      const size = selectedStyle.value?.sizes?.find(sz => sz.id === Number(q.sizeId) && sz.display_status !== 'showcase')
      if (!size) {
        preselectExpired.value = true
        return
      }
      selectedSizeId.value = queryPreselect.sizeId = size.id
      initStyleAddonDefaults()
      scheduleStyleCalc()
    }
  }

  /**
   * 展示价（整数分）。issue #50-2 拍板 A：取消「未计价回退尺寸基础价」——
   * 那个数漏掉全部增项/用途/加急，是个会被截图当承诺的低价。无报价一律 null，
   * 展示层出「报价待确认」空态。口径统一为分，⛔ 不再跨层传「元」中转值。
   */
  const styleDisplayCents = computed<number | null>(() => stylePricePreview.value?.totalCents ?? null)

  /**
   * issue #50-1 拍板 A：报价非最新态（脏 / 在途 / 失败 / 尚无结果）不得提交。
   * 服务端价始终由唯一引擎推导，这里拦的是「客户看到的价 ≠ 成交的价」。
   */
  const priceBlocking = computed(() => {
    if (!isStyleMode.value || !selectedSizeId.value) return false
    return quotePending.value || !!styleCalcError.value || stylePricePreview.value == null
  })

  /** 提交按钮上的价格后缀：报价未就绪时显示状态文案而不是数字 */
  const priceStatusText = computed(() => {
    if (!isStyleMode.value || !selectedSizeId.value) return null
    if (quotePending.value) return t('orderForm.priceUpdating')
    if (styleDisplayCents.value == null) return t('orderForm.pricePending')
    return formatYuanTrimmed(styleDisplayCents.value)
  })

  /** 是否有可选增项/用途/加急（控制增项步骤内容展示） */
  const hasStylePricingExtras = computed(() => availableStyleAddons.value.length > 0)

  /**
   * 分期预估（展示用，与后端 allocateInitial 同口径：各节点 round(总价×bp/10000)，尾差归末节点）
   * 总价取当前预估（含折扣）；未计价时为空。
   */
  const installmentPreview = computed<InstallmentItem[]>(() => {
    const stages = pricingData.value?.installments || []
    const preview = stylePricePreview.value
    if (!stages.length || !preview || preview.totalCents == null) return []
    const total = preview.totalCents
    // F0242: 与后端 allocateInitial 完全同口径——比例和可能≠100%，先按 Σbp 算 ratioTotal；
    // 前 N-1 节点四舍五入后钳到剩余额度（防小总价多节点把尾款挤成负数），尾节点吸收全部余数（可为 0 但不再为负）
    const totalBp = stages.reduce((acc, s) => acc + (s.basisPoints || 0), 0)
    const ratioTotal = Math.round(total * totalBp / 10000)
    const items: InstallmentItem[] = stages.map(s => ({ label: s.label, amountCents: 0 }))
    let allocated = 0
    for (let i = 0; i < items.length; i++) {
      if (i === items.length - 1) {
        items[i].amountCents = ratioTotal - allocated
      } else {
        const rounded = Math.round(total * (stages[i].basisPoints || 0) / 10000)
        items[i].amountCents = Math.min(rounded, ratioTotal - allocated)
        allocated += items[i].amountCents
      }
    }
    return items
  })

  // ─── R57: 表单防丢失（beforeunload 拦截 + sessionStorage 草稿） ───
  // 草稿的落盘节流/恢复过滤/离开拦截本体在 orderFormHelpers（巨型文件防阀拆分），
  // 状态仍全部归本 composable 所有：这里只把引用交出去，读写指向同一份数据。
  const {
    hasDraftContent, restoreDraft, loadStoredDraft, discardDraft, onBeforeUnload, flushDraft
  } = useOrderFormDraft(subdomain, {
    // issue #82: 参考图列表也交给草稿单元（只传数组引用，落盘/恢复逻辑全在 orderFormHelpers）
    form, refFileList, loading,
    styles, selectedStyleId, selectedSizeId, isMultiStyle,
    regularAddons, usageAddons, rushAddons, styleAddonSelections,
    selectedUsageId, selectedRushId, queryPreselect,
    initStyleAddonDefaults, scheduleStyleCalc
  })

  // ─── 粘贴上传（参考图） ───
  // 粘贴链路 + 错误提示 watch 本体在 ./orderFormRefs（逐字搬迁，调用点保持原位以维持 watch 注册顺序）
  // 2026-11-29 整改 B：未勾出境同意时粘贴入口禁用（合规要求与上传按钮同一道门禁）
  const crossBorderAgreedRef = computed(() => form.crossBorderAgreed === true)
  useOrderFormRefPaste({ refFileList, lockRefUploadToken, crossBorderAgreed: crossBorderAgreedRef })

  // ─── 提交 ───
  async function submit() {
    // L-9: 上锁提前到校验之前——原「先 validate 后才上锁」留双击并发窗口（两次提交同时进入，
    // 幂等键虽兜住重复下单，仍会重复报错）。入口即锁 + 在途直接返回；各失败路径分别复位。
    if (submitting.value) return
    // 已成功下单：幂等键已置空，再提交就是全新一单（重开小票/成功弹窗被 Esc 关掉后可复现）
    if (orderSubmitted.value) return
    // issue #50-1：报价非最新态不得提交。按钮已按 priceBlocking 禁用，这里兜住
    // 程序化调用与「点击瞬间选择又变了」的竞态窗口。
    if (priceBlocking.value) {
      ElMessage.warning(t('orderForm.priceNotReady'))
      return
    }
    // issue #50-6：填了码却没验证 → 算价按无折扣报价、服务端却可能真扣，
    // 看到的价与成交价又会分叉。拦在提交前，让折扣行的行内错误态说话。
    if (form.discountCode.trim() && !discountResult.value) {
      ElMessage.warning(t('orderForm.discountNotValidated'))
      return
    }
    // #61-②：refFilePaths 的过滤会静默丢掉无 filePath 条目（在途/失败），客户以为图已随单提交。
    // 提交入口拦下并提示：等上传完成或移除该条后再提交（不再静默少图）
    if (refFileList.value.some(item => !item.filePath)) {
      ElMessage.warning(t('orderForm.refNotReady'))
      return
    }
    submitting.value = true
    submittedTotalCents.value = null
    // F0244: formRef 为空时不加非空断言——一旦为空 .validate() 抛错会跳过后续 submitting=false，锁永久卡死
    if (!formRef.value) {
      submitting.value = false
      return
    }
    const valid = await formRef.value.validate().catch(() => false)
    if (!valid) {
      submitting.value = false
      return
    }

    // 已发出的订单可能占了最后一个名额。重试交给服务端按原键返回回执或重新校验。
    if (!submitIdemKey) {
      try {
        const fresh = await fetchArtistPublicProfile(subdomain)
        const reason = getOrderBlockReason(fresh)
        if (reason) {
          artist.value = fresh
          ElMessage.error(t(reason))
          submitting.value = false
          return
        }
      } catch (err) {
        console.warn('[useOrderForm] 提交前接单状态预检失败，放行交服务端终判', err) // eslint-disable-line no-console -- #65：预检失败留痕，放行服务端终判
      }
    }

    // CONTRACT-4：上面的两个 await（validate + 接单状态预检，后者是真实网络往返）各让出
    // 一次事件循环，期间画风/尺寸/增项选择器仍可交互（只有提交按钮被 submitting 禁用）——
    // quotePending 可能刚刚变真。此处复检 #50-1 守卫，否则客户端会按旧预览价
    // 确认、以新选择下单（#50 要拦的正是这一格）。命中即释放提交锁退出。
    if (priceBlocking.value) {
      ElMessage.warning(t('orderForm.priceNotReady'))
      submitting.value = false
      return
    }

    // G-7: 有参考图时必须携带与上传同源的 x-anon-token（无参考图下单不带 token 照常）
    let anonToken: string | null = null
    if (refFilePaths.value.length > 0) {
      // 优先用上传成功时记录的凭证（即使期间埋点链路换过 token，下单仍与参考图同源）；
      // 兜底再取一次当前缓存
      anonToken = getRefUploadToken() || await getAnonToken()
      if (!anonToken) {
        ElMessage.error(t('orderForm.anonTokenRequired'))
        submitting.value = false
        return
      }
    }
    // 2026-11-29 整改：提交前拿服务端版本号（缓存命中即同步返回；读不到就传空串，
    // 由服务端 409 LEGAL_UPDATED 兜底——前端不伪造版本号）。
    legalUpdatedNeedsReconsent.value = false
    const info = await loadLegalInfo()
    legalInfo.value = info
    try {
      // SPEC-PRICE-2: 画风尺寸 + 增项（含用途/加急单选），服务端唯一引擎算价
      submitIdemKey ??= generateId()
      const order = await orderApi.create({
        subdomain,
        styleSizeId: selectedSizeId.value,
        styleAddons: buildStyleAddons(),
        description: form.description.trim(),
        clientQq: form.clientQq.trim(),
        clientName: form.clientName.trim(),
        clientNotify: form.notifyEnabled,
        agreeRules: form.agreed,
        references: refFilePaths.value,
        // v0.31 F3: 折扣码传后端，后端负责验证+扣减+incrementUsage
        discountCode: form.discountCode.trim() || null,
        // v85 合规同意三字段（服务端必填；详见 api/types/order.ts 注释）
        agreementVersionDisplayed: info?.agreementVersion ?? '',
        // 条款 + 18 岁同意（第 1 步那一个勾）：服务端严格判字面 true，缺失 → 400 TERMS_NOT_AGREED。
        // 没有它，服务端照写 agreement_version/agreed_at 等于伪造同意记录（PR #126 审计 BLOCKER-1）。
        termsAgreed: form.termsAgreed === true,
        crossBorderAgreed: form.crossBorderAgreed === true,
        consentLocale: locale.value === 'en' ? 'en' : 'zh-CN',
        ...(form.orderTimezone?.trim() ? { orderTimezone: form.orderTimezone.trim() } : {}),
        ...(form.buyerExpectedDate ? { buyerExpectedDate: form.buyerExpectedDate } : {})
      }, {
        headers: {
          'idempotency-key': submitIdemKey,
          ...(anonToken ? { 'x-anon-token': anonToken } : {})
        }
      })
      submitIdemKey = null
      orderSubmitted.value = true
      // issue #50-1：展示价以服务端权威总价收口（客户复制出去的约稿信息不再带预估价）
      submittedTotalCents.value = order.totalPriceCents ?? null
      resultNo.value = order.orderNo
      customerToken.value = order.customerToken || ''
      trackUrl.value = order.trackUrl || ''
      showSuccess.value = true
      // R57: 提交成功清除草稿 + 解除离开拦截
      discardDraft()
      window.removeEventListener('beforeunload', onBeforeUnload)
    } catch (err) {
      const apiErr = err as ApiError
      if (apiErr.code === 'LEGAL_UPDATED') {
        submitIdemKey = null
        form.termsAgreed = false
        legalUpdatedNeedsReconsent.value = true
        resetLegalInfoCache()
        legalInfo.value = await loadLegalInfo()
        ElMessage.warning(t('errors.LEGAL_UPDATED'))
      } else {
        // 只有服务端明确拒绝本次意图后才能换键，未知结果仍须复用原键。
        if (shouldRotateIdempotencyKey(apiErr.code)) submitIdemKey = null
        ElMessage.error(apiErr.message)
      }
    } finally {
      submitting.value = false
    }
  }

  // ─── 初始化 ───
  // P0 修复（前端质量战役 B 路审计）：画师信息加载失败不再只 toast 后留破页，
  // 暴露 loadError + retryLoad，页面层显示错误态+重试；草稿恢复只在首次成功初始化时跑一次。
  const loadError = ref(false)
  let draftHandled = false

  async function initForm() {
    try {
      const data = await fetchArtistPublicProfile(subdomain)
      artist.value = data
      rulesContent.value = 'rules' in data ? data.rules || '' : ''
      // 关闭店铺和后退重开的回执都不进入填单流程，也不打扰本地草稿。
      if (orderBlockReason.value || orderSubmitted.value) return

      // 只有成功返回的空数组才代表未配置。请求失败由外层统一展示重试。
      const publicStyles = await artistPublicApi.getPublicStyles(subdomain)
      if (!Array.isArray(publicStyles)) throw new Error('Invalid public styles')
      styles.value = publicStyles
      if (!publicStyles.length) return
      if (publicStyles.length === 1) selectedStyleId.value = publicStyles[0].id

      // 加载流程（静默失败不阻塞下单）
      artistPublicApi.getWorkflow(subdomain)
        .then(res => { workflowStages.value = res.stages || [] })
        .catch(err => {
          console.warn('[useOrderForm] getWorkflow 失败，流程步骤回落默认', err) // eslint-disable-line no-console -- 审计 F-4：失败留痕，回落逻辑不变
        })
      // 加载公开法务信息（版本号 + 站方四字段；失败不阻断，提交时再由服务端兜底）
      loadLegalInfo()
        .then((info) => { legalInfo.value = info })
        .catch(err => {
          console.warn('[useOrderForm] getLegalInfo 失败，版本号留空交服务端校验', err) // eslint-disable-line no-console -- 失败留痕，回落逻辑不变
        })
      // 加载报价元数据（分期比例 + 折扣开关）
      artistPublicApi.getPricing(subdomain)
        .then(res => { pricingData.value = res })
        .catch(err => {
          console.warn('[useOrderForm] getPricing 失败，分期/折扣交互回落默认', err) // eslint-disable-line no-console -- 审计 F-5：失败留痕，回落逻辑不变
        })

      // v0.34 任务B：URL query 预选（优先于草稿恢复，restoreDraft 里不覆盖已预选的项）
      applyQueryPreselect()

      // R57: 草稿恢复（styles 加载后校验有效性；仅首次成功初始化时执行）
      if (!draftHandled) {
        draftHandled = true
        const draft = loadStoredDraft()
        if (draft) {
          try {
            await ElMessageBox.confirm(
              t('orderForm.draftFound'),
              t('orderForm.draftTitle'),
              {
                confirmButtonText: t('orderForm.draftRestore'),
                cancelButtonText: t('orderForm.draftDiscard'),
                distinguishCancelAndClose: true,
                type: 'info'
              }
            )
            const restoredRefPaths = restoreDraft(draft)
            ElMessage.success(t('orderForm.draftRestored'))
            // issue #82 补：缩略图后补——不 await，别让签名往返卡住「草稿已恢复」的收尾
            void hydrateDraftRefUrls(refFileList, restoredRefPaths, (n) => {
              ElMessage.warning(t('orderForm.refRestoreExpired', { n }))
            })
          } catch (action) {
            // 关闭弹窗保留原稿，只有明确点「丢弃」才删除。
            if (action === 'cancel') discardDraft()
          }
        }
      }
      loadError.value = false
    } catch {
      loadError.value = true
    } finally {
      loading.value = false
    }
  }

  /** 页面层重试入口：错误态点「再试一次」 */
  async function retryLoad() {
    loading.value = true
    loadError.value = false
    artist.value = null
    await initForm()
  }

  onMounted(async () => {
    // R57: 表单有内容时拦截页面关闭/刷新
    window.addEventListener('beforeunload', onBeforeUnload)
    await initForm()
  })

  onUnmounted(() => {
    window.removeEventListener('beforeunload', onBeforeUnload)
    flushDraft() // issue #53-2: 清定时器前先落盘，防抖 500ms 内的最后一笔不再丢在内存里
    stopStyleCalc()
    invalidatePendingValidation() // a3: 卸载后在途验证响应作废（序号归折扣单元持有）
  })

  return {
    // 数据加载
    artist, orderBlockReason, rulesContent, loading, loadError, retryLoad, workflowStages, pricingData,
    // 公开法务信息（版本号 + 站方四字段；B 夹注 & 提交版本号用）
    legalInfo,
    // 表单 + 校验
    form, rules,
    // R57 草稿状态（导出供测试验证状态是否算"有内容"）
    hasDraftContent,
    // 提交状态
    submitting, showSuccess, orderSubmitted, resultNo, customerToken, trackUrl, submit,
    // 参考图
    refFileList, handleRefUpload,
    // 须知预览
    sanitizedRules,
    // 折扣码
    discountEnabled, discountResult, discountError, discountValidating,
    validateDiscountCode, discountPreviewCents, discountedTotalYuan,
    // 画风/尺寸/增项
    styles, isStyleMode, isMultiStyle,
    selectedStyleId, selectedStyle, selectedSizeId, selectedSize,
    availableStyleAddons, regularAddons, usageAddons, rushAddons,
    styleAddonSelections, selectedUsageId, selectedRushId,
    selectStyle, selectSize, toggleUsage, toggleRush,
    buildStyleAddons, styleAddonPriceText,
    stylePricePreview, styleCalcError, stylePricingExpanded, styleDisplayCents, hasStylePricingExtras,
    priceBlocking, priceStatusText, submittedTotalCents,
    installmentPreview,
    // v0.34 任务B：URL query 预选命中记录
    queryPreselect,
    preselectExpired, legalUpdatedNeedsReconsent,
    // v0.35 F4: 预选摘要横幅文案
    preselectBannerText
  }
}
