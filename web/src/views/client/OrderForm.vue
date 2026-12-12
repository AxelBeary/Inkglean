<template>
  <div class="order-form-page" :class="{ 'order-form-page--mobile-cta': artist && isStyleMode }">
    <ClientFloatingActions raised />
    <div class="form-container" v-loading="loading">
      <el-page-header @back="$router.push(`/artist/${subdomain}`)" :title="$t('orderForm.backHome')" :content="$t('orderForm.title')">
        <!-- 打磨批 E：title 文本 aria-hidden——EP page-header icon 自带 aria-label=title，叠加读两遍；视觉不变 -->
        <template #title><span aria-hidden="true">{{ $t('orderForm.backHome') }}</span></template>
      </el-page-header>

      <!-- P0 修复（前端质量战役 B 路审计）：画师信息加载失败明示错误态+重试，不再留破页 -->
      <div v-if="loadError && !loading" class="load-error-banner">
        <p>{{ $t('orderForm.loadFailed') }}</p>
        <el-button type="primary" size="small" @click="retryLoad">{{ $t('common.loadRetry') }}</el-button>
      </div>

      <!-- 后退只恢复已完成的回执，关闭后可以重开，不展示一份空白但已锁定的表单。 -->
      <el-result v-if="returnedReceipt" icon="success" :title="$t('orderForm.successTitle')" :sub-title="resultNo">
        <template #extra>
          <el-button type="primary" @click="showSuccess = true">{{ $t('common.detail') }}</el-button>
          <el-button @click="$router.push(`/artist/${subdomain}`)">{{ $t('orderForm.backHome') }}</el-button>
        </template>
      </el-result>

      <!-- issue #50-7：画师非 open（full/break/hidden）→ POST /api/orders 必 400 ARTIST_NOT_OPEN，
           提前出空态，别让客户填完整张表才被拒。判据只认服务端回显的 status，
           不用 effectiveStatus——那是额度展示口径，服务端下单不据此拦单 -->
      <div v-else-if="artistNotOpen" class="closed-banner">
        <el-empty :description="$t('errors.ARTIST_NOT_OPEN')" :image-size="60" />
        <div class="step-nav step-nav--end">
          <el-button @click="$router.push(`/artist/${subdomain}`)">{{ $t('orderForm.backHome') }}</el-button>
        </div>
      </div>

      <template v-else-if="artist">
        <!-- R58-2: 步骤指示器 + v0.35 F4 预选摘要横幅（拆分子组件） -->
        <StepIndicator
          :step-defs="stepDefs"
          :step="step"
          :banner-text="preselectBannerText"
          @edit-preselect="onEditPreselect"
        />

        <div class="step-layout">
          <el-card class="step-main">
            <el-form :model="form" :rules="rules" ref="formRef" label-position="top" size="large" :class="stepFadeClass">
              <!-- P0-2: 当前步眉题（第 X / Y 步） -->
              <p class="step-eyebrow">{{ $t('orderForm.stepProgress', { cur: step, total: stepDefs.length }) }}</p>

              <!-- ── 无计价配置空态（画师未设画风） ── -->
              <div v-if="!loading && !isStyleMode" v-show="step === 1">
                <el-empty :description="$t('orderForm.noStylesHint')" :image-size="60" />
                <div class="step-nav step-nav--end">
                  <el-button @click="$router.push(`/artist/${subdomain}`)">{{ $t('orderForm.backHome') }}</el-button>
                </div>
              </div>

              <!-- ── 选画风（多画风步骤 1，单画风跳过） ── -->
              <StylePickStep
                v-if="isStyleMode && isMultiStyle" v-show="step === 1"
                :styles="styles"
                :selected-style-id="selectedStyleId"
                @select="selectStyle"
                @next="step = sizeStep"
              >
                <!-- 合规整改 A：18+ 与《服务条款》《隐私政策》同意（第 1 步底部，「下一步」之上） -->
                <template #consent>
                  <StepOneConsent v-model:terms-agreed="form.termsAgreed" />
                </template>
              </StylePickStep>

              <!-- ── v0.32: 选尺寸（画风模式步骤 2 / 单画风步骤 1） ── -->
              <SizePickStep
                v-if="isStyleMode" v-show="step === sizeStep"
                :sizes="selectedStyle?.sizes || []"
                :selected-size-id="selectedSizeId"
                :is-multi-style="isMultiStyle"
                @select="selectSize"
                @prev="step = 1"
                @next="step = addonStep"
                @skip="step = addonStep"
              >
                <!-- 单画风时第 1 步就是选尺寸：A 放在「下一步」之上（多画风时该面板已渲染在隐藏态，避免第二个勾） -->
                <template #consent>
                  <StepOneConsent v-if="!isMultiStyle" v-model:terms-agreed="form.termsAgreed" />
                </template>
              </SizePickStep>

              <!-- ── SPEC-PRICE-2: 选增项（普通多选 + 用途单选 + 加急单选）+ 实时价格明细 ── -->
              <AddonStep
                v-if="isStyleMode" v-show="step === addonStep"
                :regular-addons="regularAddons"
                :usage-addons="usageAddons"
                :rush-addons="rushAddons"
                :has-addons="availableStyleAddons.length > 0"
                :addon-selections="styleAddonSelections"
                :selected-usage-id="selectedUsageId"
                :selected-rush-id="selectedRushId"
                :price-text="styleAddonPriceText"
                :preview="stylePricePreview"
                :style-calc-error="styleCalcError"
                :installments="installmentPreview"
                :discount-enabled="discountEnabled"
                :discount-validating="discountValidating"
                :discount-result="discountResult"
                :discount-error="discountError"
                v-model:discount-code="form.discountCode"
                @addon-toggle="onAddonToggle"
                @addon-quantity="onAddonQuantity"
                @toggle-usage="toggleUsage"
                @toggle-rush="toggleRush"
                @validate-discount="validateDiscountCode"
                @prev="step = sizeStep"
                @next="step = detailStep"
              />

              <!-- ── 写需求 + 上传（v0.32: 动态步骤号） ── -->
              <DetailStep
                v-show="step === detailStep"
                v-model:description="form.description"
                v-model:ref-file-list="refFileList"
                v-model:cross-border-agreed="form.crossBorderAgreed"
                :inspire-tags="inspireTags"
                :workflow-stages="workflowStages"
                :revision-note="artist?.revisionNote || ''"
                :upload-request="handleRefUpload"
                :legal-info="legalInfo"
                @prev="step = isStyleMode ? addonStep : 1"
                @next="goNextFromDetail"
              />

              <!-- ── 联系方式（v0.32: 动态步骤号） ── -->
              <ContactStep
                v-show="step === contactStep"
                v-model:client-qq="form.clientQq"
                v-model:client-name="form.clientName"
                v-model:notify-enabled="form.notifyEnabled"
                v-model:agreed="form.agreed"
                :notify-visible="!!artist?.notifyEnabled"
                :has-rules="!!rulesContent"
                :sanitized-rules="sanitizedRules"
                :submit-price-text="priceStatusText"
                :submit-disabled="priceBlocking"
                @prev="step = detailStep"
                @submit="openReceipt"
              />
            </el-form>
          </el-card>

          <!-- R58-2: 粘性摘要卡（宽屏右侧 / 移动端底部） -->
          <OrderSummaryCard
            :client-name="form.clientName"
            :description="form.description"
            :is-style-mode="isStyleMode"
            :selected-style="selectedStyle"
            :selected-size="selectedSize"
            :preview="stylePricePreview"
            :installments="installmentPreview"
            :display-cents="styleDisplayCents"
          />
        </div>

        <!-- P0-1: 移动端底部粘性操作条（桌面隐藏；与原按钮并存） -->
        <!-- a2 猎杀修复：无画风配置（!isStyleMode）时只渲染「返回主页」空态，
             移动端 CTA 若仍显示会陷入「下一步→selectSizeFirst 警告」死循环，故一并隐藏 -->
        <div class="mobile-cta-bar" v-if="artist && isStyleMode">
          <div class="mobile-cta-price">
            <span class="mobile-cta-label">{{ $t('orderForm.receiptTotal') }}</span>
            <span class="mobile-cta-amt">{{ priceStatusText || '—' }}</span>
          </div>
          <el-button type="primary" class="mobile-cta-btn" @click="onMobileNext">
            {{ mobileCtaLabel }}
          </el-button>
        </div>
      </template>
    </div>

    <!-- R58-3: 小票风格二次确认弹窗（锯齿边 CSS，样式在 templates.css 全局定义） -->
    <el-dialog
      v-model="receiptVisible" width="340px"
      :show-close="false" :close-on-click-modal="false"
      class="receipt-dialog" align-center
    >
      <div class="receipt">
        <div class="receipt-head">{{ artist?.name }}</div>
        <div class="receipt-sub">{{ $t('orderForm.receiptSub') }}</div>
        <div class="receipt-dashed"></div>
        <!-- SPEC-PRICE-2 小票：画风/尺寸 + 增项/用途/加急明细 -->
        <div class="receipt-row">
          <span>{{ $t('orderForm.styleStep') }}</span>
          <span>{{ selectedStyle?.name }}</span>
        </div>
        <div class="receipt-row">
          <span>{{ $t('orderForm.sizeStep') }}</span>
          <span>{{ selectedSize?.name }}</span>
        </div>
        <template v-if="stylePricePreview">
          <div v-for="(item, idx) in stylePricePreview.fixedAddonItems" :key="'f' + idx" class="receipt-row">
            <span>{{ item.name }}{{ item.quantity > 1 ? ` ×${item.quantity}` : '' }}</span>
            <span>+{{ formatYuan(item.amountCents) }}</span>
          </div>
          <div v-for="(item, idx) in stylePricePreview.percentAddonItems" :key="'p' + idx" class="receipt-row">
            <span>{{ item.name }} +{{ item.percent }}%</span>
            <span>+{{ formatYuan(item.amountCents) }}</span>
          </div>
          <div v-if="stylePricePreview.usage" class="receipt-row">
            <span>{{ stylePricePreview.usage.name }} +{{ stylePricePreview.usage.percent }}%</span>
            <span>+{{ formatYuan(stylePricePreview.usage.incrementCents) }}</span>
          </div>
          <div v-if="stylePricePreview.rush" class="receipt-row">
            <span>{{ stylePricePreview.rush.name }} +{{ stylePricePreview.rush.percent }}%</span>
            <span>+{{ formatYuan(stylePricePreview.rush.incrementCents) }}</span>
          </div>
          <div v-if="stylePricePreview.discount" class="receipt-row">
            <span>{{ $t('orderForm.discountEstimateWithCode', { code: stylePricePreview.discount.code }) }}</span>
            <span>-{{ formatYuan(stylePricePreview.discount.amountCents) }}</span>
          </div>
        </template>
        <div class="receipt-dashed"></div>
        <div class="receipt-total">
          <span>{{ $t('orderForm.receiptTotal') }}</span>
          <span>{{ priceStatusText || '—' }}</span>
        </div>
        <div v-if="installmentPreview.length > 1" class="receipt-installments">
          <span v-for="inst in installmentPreview" :key="inst.label" class="receipt-inst">
            {{ inst.label }} {{ formatYuan(inst.amountCents) }}
          </span>
        </div>
        <!-- 2026-11-29 整改 U4：C 陈述（无勾）——「拾绘面向 18 岁以上用户」-->
        <p class="receipt-adults">{{ $t('legal.adultStatement') }}</p>
        <div class="receipt-barcode" aria-hidden="true"></div>
        <div class="receipt-actions">
          <button type="button" class="receipt-btn" @click="receiptVisible = false">{{ $t('common.cancel') }}</button>
          <button type="button" class="receipt-btn receipt-btn--primary" :disabled="submitting || priceBlocking" @click="confirmSubmit">
            {{ submitting ? $t('orderForm.submitting') : $t('orderForm.receiptConfirm') }}
          </button>
        </div>
      </div>
    </el-dialog>

    <!-- 成功弹窗 -->
    <el-dialog
      v-model="showSuccess"
      :title="$t('orderForm.successTitle')"
      width="min(460px, calc(100vw - 24px))"
      :show-close="false"
      :close-on-click-modal="false"
      class="receipt-dialog receipt-dialog--ticket"
      align-center
    >
      <div class="receipt receipt--success" role="region" :aria-label="$t('orderForm.successTitle')">
        <div class="receipt-head receipt-head--client">
          <span class="receipt-artist">{{ artist?.name }}</span>
          <ClientBrandStamp />
          <button type="button" class="receipt-close" :aria-label="$t('common.close')" @click="showSuccess = false">×</button>
        </div>
        <div class="receipt-sub">{{ $t('orderForm.successTitle') }}</div>
        <div class="receipt-dashed"></div>
        <div class="receipt-row">
          <span>{{ $t('orderForm.summaryOrderNo') }}</span>
          <strong>{{ resultNo }}</strong>
        </div>
        <div v-if="receiptStyle" class="receipt-row">
          <span>{{ $t('orderForm.styleStep') }}</span>
          <strong>{{ receiptStyle }}</strong>
        </div>
        <div v-if="submittedTotalCents != null" class="receipt-row receipt-total receipt-success-total">
          <span>{{ $t('orderForm.receiptTotal') }}</span>
          <strong>{{ formatYuan(submittedTotalCents) }}</strong>
        </div>
        <div class="receipt-dashed"></div>

        <div v-if="fullTrackUrl" class="receipt-track-private">
          <p class="receipt-track-hint">{{ $t('orderForm.saveTrackHint') }}</p>
          <div class="receipt-actions receipt-actions--success">
            <button type="button" class="receipt-btn receipt-btn--primary" @click="copyTrackLink">
              <span aria-live="polite">{{ trackLinkCopied ? $t('orderForm.trackLinkCopied') : $t('orderForm.copyTrackLink') }}</span>
            </button>
            <button type="button" class="receipt-btn" @click="goTrack">{{ $t('orderForm.viewProgress') }}</button>
          </div>
          <button
            v-if="trackQrDataUrl"
            type="button"
            class="receipt-link-button"
            :aria-expanded="showSuccessQr"
            aria-controls="success-track-qr"
            @click="showSuccessQr = !showSuccessQr"
          >
            {{ showSuccessQr ? $t('orderForm.trackQrHide') : $t('orderForm.trackQrShow') }}
          </button>
          <img
            v-if="showSuccessQr && trackQrDataUrl"
            id="success-track-qr"
            :src="trackQrDataUrl"
            class="success-track-qr"
            :alt="$t('orderForm.trackQrAlt')"
            width="160" height="160"
          />
        </div>
        <div v-else class="receipt-actions receipt-actions--success">
          <button type="button" class="receipt-btn receipt-btn--primary" @click="goTrack">{{ $t('orderForm.viewProgress') }}</button>
        </div>

        <div v-if="artist?.contactQq" class="receipt-contact">
          <div class="receipt-row">
            <span>{{ $t('orderForm.artistQqLabel') }}</span>
            <strong>{{ artist.contactQq }}</strong>
          </div>
          <div class="receipt-actions receipt-actions--success">
            <button type="button" class="receipt-btn receipt-btn--primary" @click="jumpToQq(artist.contactQq)">{{ $t('orderForm.jumpQq') }}</button>
            <button type="button" class="receipt-btn" @click="copyQq(artist.contactQq)">{{ $t('orderForm.copyQq') }}</button>
          </div>
        </div>
        <div class="receipt-actions receipt-actions--summary">
          <button type="button" class="receipt-link-button" @click="copyOrderSummary">{{ $t('orderForm.copySummary') }}</button>
        </div>
      </div>
    </el-dialog>
  </div>
</template>

<script lang="ts">
import type { Router } from 'vue-router'

interface ReceiptReturn {
  orderPath: string
  position: number
  trackUrl: string
  orderNo: string
  total: number | null
  style: string
  summary: string
}

// 只保留当前下单页与相邻查单页之间的往返，不把票面或私密链接写入历史记录。
let currentReceipt: ReceiptReturn | undefined
function rememberReceipt(router: Router, progressPath: string, receipt: ReceiptReturn) {
  currentReceipt = receipt
  const stop = router.afterEach((to, _from, failure) => {
    if (failure) return
    const position = window.history.state?.position
    if (position === receipt.position && to.fullPath === receipt.orderPath) return
    if (position === receipt.position + 1 && to.fullPath === progressPath) return
    currentReceipt = undefined
    stop()
  })
}
</script>

<script setup lang="ts">
import { ref, computed, watch, onUnmounted, h, nextTick } from 'vue'
import { useRoute, useRouter, onBeforeRouteLeave } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useI18n } from 'vue-i18n'
import QRCode from 'qrcode'
import type { VisibleArtistProfile, PublicStyleAddon } from '../../api/types'
import ClientFloatingActions from '../../components/client/ClientFloatingActions.vue'
import ClientBrandStamp from '../../components/client/ClientBrandStamp.vue'
import StepOneConsent from './order-form/StepOneConsent.vue'
import StepIndicator from './order-form/StepIndicator.vue'
import StylePickStep from './order-form/StylePickStep.vue'
import SizePickStep from './order-form/SizePickStep.vue'
import AddonStep from './order-form/AddonStep.vue'
import DetailStep from './order-form/DetailStep.vue'
import ContactStep from './order-form/ContactStep.vue'
import OrderSummaryCard from './order-form/OrderSummaryCard.vue'
import { hasAvailableSize } from './order-form/sizeAvailability'
import { useOrderForm } from '../../composables/useOrderForm'
import type { StyleAddon } from './order-form/types'
import { usePalette } from '../../composables/usePalette'
import { useArtistAccent } from '../../composables/useArtistAccent'
import { formatYuan, formatYuanTrimmed } from '../../utils/money'
import { trackEvent, flushNow } from '../../utils/track'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const subdomain = route.params.subdomain as string

/** el-form ref 最小形状（提交时 validate + 校验失败滚动定位字段） */
interface FormRefLike {
  validate: () => Promise<unknown>
  scrollToField: (field: string) => void
}
const formRef = ref<FormRefLike | null>(null)

// R58-1: 表单业务逻辑全部由共享 composable 提供，页面只保留布局与样式
const {
  artist: artistRaw, rulesContent, loading, loadError, retryLoad, workflowStages,
  legalInfo,
  form, rules,
  submitting, showSuccess, orderSubmitted, resultNo, trackUrl, submit,
  refFileList, handleRefUpload: rawHandleRefUpload,
  sanitizedRules,
  // 折扣码
  discountEnabled, discountResult, discountError, discountValidating,
  validateDiscountCode,
  // SPEC-PRICE-2: 画风/尺寸/增项（含用途/加急单选）
  styles, isStyleMode, isMultiStyle,
  selectedStyleId, selectedStyle, selectedSizeId, selectedSize,
  availableStyleAddons, regularAddons, usageAddons, rushAddons,
  styleAddonSelections, selectedUsageId, selectedRushId,
  selectStyle, selectSize, toggleUsage, toggleRush, styleAddonPriceText: rawStyleAddonPriceText,
  stylePricePreview, styleCalcError, styleDisplayCents, installmentPreview,
  priceBlocking, priceStatusText, submittedTotalCents,
  // v0.34 任务B：URL query 预选命中记录
  queryPreselect,
  // v0.35 F4: 预选摘要横幅文案（入口 A 预选可见，可回上一步改）
  preselectBannerText
} = useOrderForm(subdomain, formRef as unknown as Parameters<typeof useOrderForm>[1], route.query)

const returnedReceipt = currentReceipt
const receiptStyle = computed(() => returnedReceipt?.style ?? [selectedStyle.value?.name, selectedSize.value?.name].filter(Boolean).join(' · '))

// 模板读取的 artist 字段（revisionNote/notifyEnabled/contactQq/paletteId/inspirationTags）均属完整公开形状；
// hidden 最小形状（HiddenArtistProfile）不会进入本页渲染链路，此处联合类型收敛为完整形状
const artist = computed(() => artistRaw.value as VisibleArtistProfile | null)

// issue #50-7：接单状态门禁——服务端只认 artists.status，非 open 一律 400
const artistNotOpen = computed(() => !!artist.value && artist.value.status !== 'open')

// AddonStep 的 priceText prop 参数为本地宽松形状 StyleAddon，useOrderForm 实现按 PublicStyleAddon 口径——
// 运行时是同一批对象（断言成立），包一层适配参数逆变
const styleAddonPriceText = (addon: StyleAddon) => rawStyleAddonPriceText(addon as PublicStyleAddon)
// DetailStep 的 uploadRequest prop 参数为 { file: File }，el-upload 实际调用时 file 总带 uid（断言成立）
const handleRefUpload = (options: { file: File }) => rawHandleRefUpload(options as { file: File & { uid: string | number } })

// M2: 流程页跟随画师 palette 配色（画师数据加载后生效，卸载时自动清理）
const paletteId = computed(() => artist.value?.paletteId || 'paper')
usePalette(paletteId)
useArtistAccent(computed(() => artist.value?.accentColor))

// ─── 拆分批：普通增项开关/个数变更（子组件 emit 上报，语义与原内联 handler 一致） ───
function onAddonToggle(id: number, toggled: boolean) {
  if (!styleAddonSelections[id]) styleAddonSelections[id] = { toggled: false, quantity: 0 }
  styleAddonSelections[id].toggled = toggled
}
function onAddonQuantity(id: number, quantity: number) {
  if (!styleAddonSelections[id]) styleAddonSelections[id] = { toggled: false, quantity: 0 }
  styleAddonSelections[id].quantity = quantity
}

// ─── v0.35 F4: 预选横幅「修改」——多画风回选画风步；单画风回选尺寸步 ───
function onEditPreselect() {
  step.value = isMultiStyle.value ? 1 : sizeStep.value
}

// ─── D 软提示（用户拍板：需求描述可空过，仅留空时弹一次确认，不拦截） ───
function goNextFromDetail() {
  if (!form.description.trim()) {
    ElMessageBox.confirm(
      t('orderForm.descSoftMsg'),
      t('orderForm.descSoftTitle'),
      {
        confirmButtonText: t('orderForm.descSoftContinue'),
        cancelButtonText: t('common.cancel'),
        type: 'info'
      }
    )
      .then(() => { step.value = contactStep.value })
      .catch(() => { /* 用户取消：留在本步 */ })
    return
  }
  step.value = contactStep.value
}

// 卡内与吸底按钮共用同一套可约尺寸判定。
const hasAvailableSizeInStyle = computed(() => hasAvailableSize(selectedStyle.value?.sizes))

function onMobileNext() {
  if (step.value === contactStep.value) return openReceipt()
  if (step.value === detailStep.value) return goNextFromDetail()
  if (step.value === 1 && isMultiStyle.value) {
    if (!selectedStyle.value) { ElMessage.warning(t('orderForm.selectSizeFirst')); return }
    step.value = sizeStep.value
    return
  }
  if (step.value === sizeStep.value) {
    if (!selectedStyle.value || (hasAvailableSizeInStyle.value && !selectedSize.value)) {
      ElMessage.warning(t('orderForm.selectSizeFirst'))
      return
    }
    step.value = addonStep.value
    return
  }
  if (step.value === addonStep.value) step.value = detailStep.value
}

const mobileCtaLabel = computed(() => {
  if (step.value === contactStep.value) return t('orderForm.submit')
  if (step.value === sizeStep.value && selectedStyle.value && !hasAvailableSizeInStyle.value) return t('orderForm.noSizeContinue')
  return t('orderForm.nextStep')
})

// ─── R58-2: 分步引导（v0.32: 动态步骤号） ───
const step = ref(1)
const receiptVisible = ref(false)

/**
 * 动态步骤定义（SPEC-PRICE-2：画风模型唯一）：
 * 单画风：选尺寸(1) → 选增项(2) → 写需求(3) → 联系方式(4)
 * 多画风：选画风(1) → 选尺寸(2) → 选增项(3) → 写需求(4) → 联系方式(5)
 */
const stepDefs = computed(() => {
  const defs = []
  if (isMultiStyle.value) defs.push({ key: 'style', label: t('orderForm.styleStep') })
  defs.push({ key: 'size', label: t('orderForm.sizeStep') })
  defs.push({ key: 'addon', label: t('orderForm.addonStep') })
  defs.push({ key: 'detail', label: t('orderForm.step2') })
  defs.push({ key: 'contact', label: t('orderForm.step3') })
  return defs
})

/** 各步骤的动态编号 */
const sizeStep = computed(() => stepDefs.value.findIndex(s => s.key === 'size') + 1)
const addonStep = computed(() => stepDefs.value.findIndex(s => s.key === 'addon') + 1)
const detailStep = computed(() => stepDefs.value.findIndex(s => s.key === 'detail') + 1)
const contactStep = computed(() => stepDefs.value.findIndex(s => s.key === 'contact') + 1)

// ─── 埋点：下单漏斗（REQ-033 §3.5 / 施工图《01-to-02-埋点前端批》§3.2） ───
// 事件名严格用后端白名单；埋点失败静默，绝不打断用户、不影响业务
const trackingStartTs = Date.now()
let trackingLastStep: number | null = null

function trackingPricingModel() {
  return 'style'
}
function trackingStepKey(stepNo: number): string | null {
  return stepDefs.value[stepNo - 1]?.key || null
}
function trackingEmitStep(stepNo: number, prevStepNo: number | null) {
  const pricing_model = trackingPricingModel()
  const total_steps = stepDefs.value.length
  const stepKey = trackingStepKey(stepNo)
  if (prevStepNo != null && prevStepNo !== stepNo) {
    const leaveKey = trackingStepKey(prevStepNo)
    if (leaveKey) trackEvent('order_form_step_leave', { step_key: leaveKey, step_index: prevStepNo, total_steps, pricing_model })
  }
  if (stepKey) trackEvent('order_form_step_view', { step_key: stepKey, step_index: stepNo, total_steps, pricing_model })
  if (prevStepNo != null && stepNo < prevStepNo) {
    trackEvent('order_form_step_back', { from_step: prevStepNo, to_step: stepNo, pricing_model })
  }
  trackingLastStep = stepNo
}
// artist 数据加载完成 → 漏斗起点：start + 初始步骤 view（含入口 A 预选跳步场景）
watch(loading, (v) => {
  if (v || returnedReceipt) return
  trackEvent('order_form_start', { pricing_model: trackingPricingModel(), total_steps: stepDefs.value.length })
  trackingEmitStep(step.value, null)
}, { once: true })
// 战役波 M 修正：步骤切换淡入——v-show 面板包 Transition 不触发且破测试，改 class 重触发（动画只走 opacity，克制）
const stepFadeClass = ref('')
// 步骤变化统一收口（覆盖模板各处 @click="step = N" 与预选横幅跳步）
watch(step, (v, old) => {
  stepFadeClass.value = ''
  requestAnimationFrame(() => { stepFadeClass.value = 'step-fade-run' })
  if (trackingLastStep == null) trackingLastStep = old ?? null
  if (v === trackingLastStep) return
  trackingEmitStep(v, trackingLastStep)
})
// 提交成功（showSuccess 变 true）：漏斗成功 + 转化基线双事件（REQ-033 §3.2 拍板 A 沿用第三方原名）
// 成功事件只报一次：锁定后点提交会重新打开成功弹窗（见 openReceipt），不得重复计成交（PR146 审计 m1）
let successTracked = !!returnedReceipt
watch(showSuccess, (v) => {
  if (!v || successTracked) return
  successTracked = true
  const payload = {
    pricing_model: trackingPricingModel(),
    total_steps: stepDefs.value.length,
    elapsed_ms: Math.max(0, Date.now() - trackingStartTs)
  }
  trackEvent('order_form_submit_success', payload)
  trackEvent('order_submit_success', payload)
})
watch(trackUrl, () => {
  // F1 围剿：成功态生成追踪链接二维码（绝对 URL，供扫码直达）
  if (fullTrackUrl.value) {
    QRCode.toDataURL(fullTrackUrl.value, { width: 160, margin: 1, errorCorrectionLevel: 'M' })
      .then((dataUrl) => { trackQrDataUrl.value = dataUrl })
      .catch(() => { trackQrDataUrl.value = '' })
  }
})
function trackingEmitAbandon() {
  if (showSuccess.value || trackingLastStep == null) return
  trackEvent('order_form_abandon', {
    last_step: trackingLastStep,
    dwell_ms: Math.max(0, Date.now() - trackingStartTs)
  })
}
// SPA 路由离开（未提交）：入队 + 立即发送；关标签页/刷新：入队后由 track.js pagehide sendBeacon 带走
onBeforeRouteLeave(() => {
  if (showSuccess.value) return
  trackingEmitAbandon()
  flushNow()
})
window.addEventListener('beforeunload', trackingEmitAbandon)
onUnmounted(() => window.removeEventListener('beforeunload', trackingEmitAbandon))

// v0.34 任务B：主页带 query 预选进来时，初始步骤跳过已预选部分
// （画风+尺寸都选中 → 直接进增项步骤；仅画风选中 → 进选尺寸步骤）
watch(loading, (v) => {
  if (v) return
  if (returnedReceipt || !isStyleMode.value) return
  if (queryPreselect.sizeId) {
    step.value = addonStep.value
  } else if (queryPreselect.styleId && isMultiStyle.value) {
    step.value = sizeStep.value
  }
}, { once: true })

// ─── R58-4: 灵感标签快捷注入（R58-8: 从 API 读取画师自定义标签，未设置时不显示，不 fallback 硬编码） ───
const inspireTags = computed(() => artist.value?.inspirationTags || [])

// ─── R58-3: 小票二次确认（校验通过才弹小票，确认后走 composable 提交流程） ───
// R24: 校验失败时弹窗列出所有未通过项，关闭后滚动到第一个未通过字段
async function openReceipt() {
  // 已成功下单：不再打开小票（否则确认后会用新幂等键再下一单）；成功弹窗可被 Esc 关掉，
  // 而订单号/追踪链接只在弹窗里展示——改为重新打开它，让访客找回查单凭据（PR146 审计 m1）
  if (orderSubmitted.value) {
    showSuccess.value = true
    return
  }
  trackEvent('order_form_submit_attempt', { pricing_model: trackingPricingModel(), total_steps: stepDefs.value.length })
  try {
    await formRef.value!.validate()
  } catch (invalidFields) {
    if (invalidFields && typeof invalidFields === 'object') {
      const items = Object.values(invalidFields)
        .flat()
        .map(err => err.message)
        .filter(Boolean)
      if (items.length) {
        // c1 猎杀修复：校验消息全部来自 i18n 翻译文案（无用户输入），但仍去掉
        // dangerouslyUseHTMLString 危险模式——改 VNode 逐条渲染（视觉与旧 HTML 段落一致，零注入面）
        const message = h('div', items.map(msg => h('p', { style: 'margin:4px 0' }, `• ${msg}`)))
        await ElMessageBox.alert(message, t('order.validation.title'), {
          confirmButtonText: t('order.validation.confirm'),
        }).catch(() => {})
      }
      // 弹窗关闭后滚动到第一个未通过字段
      const firstField = Object.keys(invalidFields)[0]
      if (firstField === 'termsAgreed' && step.value !== 1) {
        step.value = 1
        await nextTick()
      }
      if (firstField) formRef.value?.scrollToField(firstField)
    }
    trackEvent('order_form_submit_fail', { reason: 'validation', pricing_model: trackingPricingModel(), total_steps: stepDefs.value.length })
    return
  }
  receiptVisible.value = true
}
async function confirmSubmit() {
  await submit()
  if (showSuccess.value) receiptVisible.value = false
  else trackEvent('order_form_submit_fail', { reason: 'submit', pricing_model: trackingPricingModel(), total_steps: stepDefs.value.length })
}

// ─── R58-5: 复制约稿信息（订单号 + 画风/尺寸 + 明细 + 总价） ───
function buildOrderSummary() {
  const lines = [
    `${t('orderForm.summaryOrderNo')}${resultNo.value}`,
    `${t('orderForm.styleStep')}: ${selectedStyle.value?.name || ''}${selectedSize.value?.name ? ` · ${selectedSize.value.name}` : ''}`
  ]
  const p = stylePricePreview.value
  if (p) {
    lines.push(...p.fixedAddonItems.map(it => `- ${it.name}${it.quantity > 1 ? ` ×${it.quantity}` : ''}: +${formatYuan(it.amountCents)}`))
    lines.push(...p.percentAddonItems.map(it => `- ${it.name} +${it.percent}%: +${formatYuan(it.amountCents)}`))
    if (p.usage) lines.push(`- ${p.usage.name} +${p.usage.percent}%: +${formatYuan(p.usage.incrementCents)}`)
    if (p.rush) lines.push(`- ${p.rush.name} +${p.rush.percent}%: +${formatYuan(p.rush.incrementCents)}`)
    if (p.discount) lines.push(`- ${t('orderForm.discountEstimate')}: -${formatYuan(p.discount.amountCents)}`)
  }
  // issue #50-1：复制出去的总价以服务端回执为准，预估价只作兜底
  const totalCents = submittedTotalCents.value ?? styleDisplayCents.value
  lines.push(`${t('orderForm.receiptTotal')}: ${totalCents == null ? t('orderForm.pricePending') : formatYuanTrimmed(totalCents)}`)
  return lines.join('\n')
}

async function copyOrderSummary() {
  const text = returnedReceipt?.summary ?? buildOrderSummary()
  try {
    await navigator.clipboard.writeText(text)
    ElMessage.success(t('orderForm.summaryCopied'))
  } catch {
    ElMessage.warning(t('common.copyFailed')) // 波 M：统一 i18n 文案，不再泄漏原始内容
  }
}

// ─── R58-6: QQ 跳转 + 复制（提交成功后联系画师） ───
function jumpToQq(qq: string | null) {
  // a2 猎杀修复：协议唤起改新窗口——无 QQ 客户端/协议处理器时原页保留不被劫持（此前 _self 会把当前页带走成死页），复制按钮兜底
  window.open(`tencent://message/?uin=${encodeURIComponent(String(qq))}`, '_blank', 'noopener')
  ElMessage.info(t('orderForm.qqJumpHint'))
}
async function copyQq(qq: string | null) {
  try {
    await navigator.clipboard.writeText(String(qq))
    ElMessage.success(t('orderForm.qqCopied'))
  } catch {
    ElMessage.warning(t('common.copyFailed')) // 波 M：统一 i18n 文案
  }
}

// ─── F1 围剿：追踪链接（全文 + 复制 + 二维码 + 直达） ───
const fullTrackUrl = computed(() =>
  trackUrl.value ? new URL(trackUrl.value, window.location.origin).href : ''
)
const trackQrDataUrl = ref('')
const showSuccessQr = ref(false)
const trackLinkCopied = ref(false)
watch(showSuccess, (visible) => {
  if (!visible) {
    showSuccessQr.value = false
    trackLinkCopied.value = false
  }
})

async function copyTrackLink() {
  if (!fullTrackUrl.value) return
  try {
    await navigator.clipboard.writeText(fullTrackUrl.value)
    trackLinkCopied.value = true
    ElMessage.success(t('orderForm.trackLinkCopied'))
  } catch {
    ElMessage.warning(t('common.copyFailed'))
  }
}

if (returnedReceipt) {
  orderSubmitted.value = true
  resultNo.value = returnedReceipt.orderNo
  trackUrl.value = returnedReceipt.trackUrl
  submittedTotalCents.value = returnedReceipt.total
  showSuccess.value = true
}

function goTrack() {
  const progressPath = trackUrl.value || `/artist/${subdomain}/track?no=${resultNo.value}`
  const position = window.history.state?.position
  if (!currentReceipt && typeof position === 'number') {
    rememberReceipt(router, progressPath, {
      orderPath: route.fullPath, position, trackUrl: trackUrl.value,
      orderNo: resultNo.value, total: submittedTotalCents.value,
      style: receiptStyle.value, summary: buildOrderSummary()
    })
  }
  router.push(progressPath)
}
</script>

<style scoped>
.order-form-page {
  min-height: 100vh;
  background: var(--pal-bg, var(--bg-page));
  padding: 16px;
  /* K1（波2，灰沼教训）：换肤即时切换，页面根不挂主题变量过渡 */
  position: relative;
}
/* R58-2: 加宽容器容纳 主区 + 摘要卡 双栏 */
.form-container { max-width: 920px; margin: 0 auto; }

/* ─── R58-2: 双栏布局（主区 + 粘性摘要卡） ─── */
.step-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 280px;
  gap: 20px;
  align-items: start;
}
/* 小票底部 C 陈述：同一行小字，无容器 */
.receipt-adults {
  margin: 8px 0 0;
  font-size: 12px;
  color: var(--ink3, #6A6455);
  text-align: center;
}
.step-eyebrow {
  font-size: 11px; letter-spacing: .14em;
  color: var(--text-secondary, #888); margin-bottom: 8px;
}
.step-nav { display: flex; justify-content: space-between; gap: 12px; margin-top: 24px; }
.step-nav--end { justify-content: flex-end; }
/* 波 M：步骤切换淡入淡出（--dur-mid，禁位移，保持 v-show 现状） */

/* ─── R58-2: 移动端——单栏 ─── */
@media (max-width: 860px) {
  .step-layout { grid-template-columns: 1fr; }
}

/* ─── P0-1: 移动端底部粘性操作条（sticky 底部；主操作只留这一处，步骤内同名主按钮隐藏） ─── */
.mobile-cta-bar { display: none; }
@media (max-width: 860px) {
  /* issue #70：sticky 需要更高的包含块，否则短步骤下吸底条悬在内容末尾（390×844 实测留白 123px）。
     页面/容器撑满视口高度后，条底边贴合屏幕底部。 */
  .order-form-page { display: flex; flex-direction: column; }
  .form-container { flex: 1; display: flex; flex-direction: column; }
  .mobile-cta-bar {
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    position: sticky; bottom: 0; z-index: 100;
    margin: 0 -16px -16px;
    margin-top: auto;
    padding: 12px 16px calc(12px + env(safe-area-inset-bottom));
    background: color-mix(in srgb, var(--bg-card, #fff) 92%, transparent);
    backdrop-filter: blur(10px);
    border-top: 1px solid var(--border-color, #e5e5e5);
  }
  /* 吸底条已提供主操作时，步骤内的同名主按钮会与其状态打架（一个禁用、一个可用），隐藏之 */
  .order-form-page--mobile-cta :deep(.step-nav .el-button--primary) { display: none; }
  .mobile-cta-amt { font-size: 20px; font-weight: 700; color: var(--color-primary, var(--el-color-primary)); font-variant-numeric: tabular-nums; }
  .mobile-cta-btn { min-width: 128px; min-height: 44px; }
}
@media (max-width: 860px) {
  .step-nav { padding-bottom: 64px; }
}

/* P0 修复：加载失败错误横幅（克制居中，淡边框+主色重试） */
.load-error-banner {
  margin: 24px auto; max-width: 420px; padding: 28px 20px; text-align: center;
  background: var(--bg-card); border: 1px solid var(--border-color); border-radius: var(--r-l);
}
.load-error-banner p { margin: 0 0 14px; color: var(--text-secondary); font-size: 14px; }
/* issue #50-7：非接单状态空态（与加载失败横幅同壳，只换内文，不新造视觉） */
.closed-banner {
  margin: 24px auto; max-width: 420px; padding: 20px; text-align: center;
  background: var(--bg-card); border: 1px solid var(--border-color); border-radius: var(--r-l);
}
/* 战役波 M：步骤切换淡入（class 重触发；v-show 隐藏面板 display:none 不参与，仅当前步可见） */
.step-fade-run > *:not(.step-eyebrow) { animation: step-fade-in var(--dur-mid) var(--ease-out); }
@keyframes step-fade-in { from { opacity: 0; } to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
  .step-fade-run > * { animation: none; }
}
</style>
