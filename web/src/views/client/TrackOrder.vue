<template>
  <div class="track-page">
    <ClientFloatingActions />
    <div class="track-container">
      <el-page-header @back="$router.push(`/artist/${subdomain}`)" :title="$t('track.backHome')" :content="$t('track.title')">
        <!-- 打磨批 E：title 文本 aria-hidden——EP page-header icon 自带 aria-label=title，叠加读两遍；视觉不变 -->
        <template #title><span aria-hidden="true">{{ $t('track.backHome') }}</span></template>
      </el-page-header>

      <TrackLegalNotice v-if="legalNoticeVisible" :region="legalRegion" :email="legalEmail" />

      <!-- F1 围剿：查询入口改为粘贴完整追踪链接（令牌承载身份，不再用 QQ+订单号表单） -->
      <el-card style="margin-top: 16px" v-if="!order">
        <el-form @submit.prevent="searchFromInput" label-position="top">
          <el-form-item :label="$t('track.linkLabel')">
            <el-input
              v-model="linkInput" :placeholder="$t('track.linkPlaceholder')" clearable
              @keydown.enter="onTrackInputEnter"
            />
          </el-form-item>
          <p class="link-hint">{{ $t('track.pasteHint') }}</p>
          <el-form-item>
            <el-button type="primary" native-type="submit" :loading="searching" style="width: 100%">
              {{ $t('track.search') }}
            </el-button>
          </el-form-item>
        </el-form>
      </el-card>

      <!-- 失效链接需更换，网络错误可重试。 -->
      <div v-if="searchErrorKind === 'not_found'" class="search-error search-error--not-found" role="alert" data-testid="track-not-found">
        <p>{{ $t('track.notFoundGuide') }}</p>
        <div class="search-error-actions">
          <el-button type="primary" size="small" @click="resetSearch">{{ $t('track.otherOrder') }}</el-button>
          <el-button
            v-if="hasNotFoundSavedLink"
            size="small"
            type="danger"
            plain
            data-testid="remove-not-found-link"
            @click="removeNotFoundSavedLink"
          >
            {{ $t('track.removeFromHistory') }}
          </el-button>
        </div>
      </div>
      <div v-else-if="searchErrorKind === 'error'" class="search-error" role="alert">
        <p>{{ $t('track.searchFailed') }}</p>
        <el-button type="primary" size="small" :disabled="searching" @click="retryLastSearch">{{ $t('common.loadRetry') }}</el-button>
      </div>

      <!-- F1 围剿：已保存的追踪链接清单（多单可存多条，每行一键查询） -->
      <!-- WEB-13: 补删除入口（单条删除 + 全部清空），防止明文令牌永久驻留 -->
      <Transition name="my-orders-fade">
        <el-card v-if="savedLinks.length && (!order || showSavedLinks)" class="my-orders-card" style="margin-top: 16px">
          <template #header>
            <div class="saved-header">
              <span>{{ $t('track.savedTitle') }}</span>
              <el-button text size="small" type="danger" @click="clearAllSavedLinks">
                {{ $t('track.clearAll') }}
              </el-button>
            </div>
          </template>
          <div>
            <div v-for="item in savedLinks" :key="item.orderNo" class="my-order-row">
              <button
                type="button" class="my-order-item"
                :disabled="searching || item.invalid"
                @click="search(item.orderNo, item.token)"
              >
                <div class="my-order-no">{{ item.orderNo }}</div>
                <span v-if="item.invalid" class="link-expired">{{ $t('track.linkExpired') }}</span>
                <span v-else class="my-order-meta">{{ $t('track.savedQuery') }}</span>
              </button>
              <button
                type="button" class="link-delete-btn"
                :aria-label="$t('common.delete')"
                :title="$t('common.delete')"
                @click="removeSavedLink(item.orderNo)"
              >
                ✕
              </button>
            </div>
          </div>
        </el-card>
      </Transition>

      <!-- 查询结果 -->
      <el-card style="margin-top: 16px" v-if="order">
        <template #header>
          <div class="result-header">
            <span class="result-order-number">{{ $t('track.orderNo') }}: {{ order.orderNo }}</span>
            <span class="result-header-actions">
              <el-tag :type="statusType(order.status)">{{ $t(`common.orderStatus.${order.status}`) }}</el-tag>
              <button
                v-if="savedLinks.length > 1"
                type="button"
                class="saved-order-switch"
                :aria-expanded="showSavedLinks"
                @click="showSavedLinks = !showSavedLinks"
              >{{ $t('track.switchOrder') }}</button>
            </span>
          </div>
        </template>

        <!-- 交付控件靠前保留其状态分支：待处理、确认重试、已锁定和下载都仍走原逻辑 -->
        <div class="deliverables" v-if="order.deliverables?.length">
          <h4>{{ $t('track.deliverables') }}</h4>
          <div v-for="d in order.deliverables" :key="d.id" class="file-item" :class="{ 'file-item--pickup-pending': pendingAdminDownloadIds.has(d.id) }">
            <span>{{ d.fileName }}</span>
            <template v-if="pendingAdminDownloadIds.has(d.id)">
              <span class="pickup-pending-label" role="status">{{ $t('delivery.deliveryPending') }}</span>
              <p class="pickup-pending-hint">{{ $t('delivery.deliveryPendingHint') }}</p>
            </template>
            <!-- 一次性下载仍必须经过现有确认流程，不把重试变成重新下载 -->
            <span v-else-if="d.downloadLocked || confirmedIds.has(d.id)" class="download-locked-label">{{ $t('delivery.downloadLocked') }}</span>
            <el-button v-else-if="pendingConfirmationTokens.has(d.id)" size="small" type="warning" :loading="downloadingId === d.id" @click="retryDeliverableConfirm(d.id)">{{ $t('delivery.retryConfirm') }}</el-button>
            <el-button v-else size="small" type="primary" :loading="downloadingId === d.id" @click="downloadDeliverable(d.id, d.fileName)">{{ $t('common.download') }}</el-button>
          </div>
        </div>

        <!-- 排队状态靠近结果标题；仍使用服务端公开的排位字段 -->
        <div class="position-info" v-if="order.queueStatus === 'queued' || order.position">
          <el-alert v-if="order.queueStatus === 'queued'" type="warning" :closable="false" show-icon>
            <template v-if="order.queuePosition">{{ $t('track.queuedPosition', { pos: order.queuePosition }) }}</template>
            <template v-else>{{ $t('track.queued') }}</template>
          </el-alert>
          <el-alert v-else type="info" :closable="false" show-icon>
            {{ $t('track.positionText', { pos: order.position, total: order.total }) }}
          </el-alert>
        </div>

        <!-- 默认流程与画师自定义流程共用纸签时间线；进度只报阶段名和序号，不暗示工作量百分比 -->
        <div class="timeline-block">
          <h4 class="timeline-title">{{ $t('track.timeline.title') }}</h4>
          <div class="stage-progress" v-if="stageProgress">
            <span class="stage-progress-label">
              {{ $t('track.timeline.progress', { name: stageProgress.name, current: stageProgress.current, total: stageProgress.total }) }}
            </span>
          </div>
          <OrderTimeline class="order-status-timeline" :stages="timelineStages" :current-stage-id="timelineCurrentStageId ?? undefined" />
          <p class="timeline-hint timeline-revision" v-if="hasCustomWorkflow && order.status === 'revision'">
            ↩ {{ $t('track.timeline.revisionAt', { name: stageProgress?.name || order.currentStageName || '' }) }}
          </p>
          <p class="timeline-hint" v-if="hasCustomWorkflow && order.currentStageId == null">{{ $t('track.timeline.notStarted') }}</p>
        </div>

        <el-descriptions class="order-meta" :column="1" border>
          <el-descriptions-item :label="$t('track.artist')">{{ order.artistName }}</el-descriptions-item>
          <el-descriptions-item :label="$t('track.type')">{{ order.tierName || $t('common.custom') }}</el-descriptions-item>
          <el-descriptions-item :label="$t('track.orderTime')">
            <div class="time-cell">
              <div>{{ formatBeijing(order.createdAt) }}<span class="tz-tag">{{ $t('track.tzBeijing') }}</span></div>
              <div v-if="localTz !== 'Asia/Shanghai'" class="tz-local">{{ formatDateTime(order.createdAt) }}<span class="tz-tag tz-tag--local">{{ $t('track.tzLocal') }}</span></div>
            </div>
          </el-descriptions-item>
        </el-descriptions>

        <!-- REQ-045 W7B：三轨日期/变更时间线/终态提示/单次 .ics 整卡独立（本页仅接线） -->
        <OrderDateFactsCard :order="order" />

        <!-- 迁移 v81：免费修改次数（limit=0 = 不限 → 整块不渲染，存量订单零变化；
             剩余为 0 时只用中性灰提示，不做红色告警——客户没有发起修改的入口，警告无意义且吓人） -->
        <div v-if="revisionQuota && revisionQuota.limit > 0" class="revision-quota">
          <span class="revision-quota-text">{{ $t('revision.quotaUsed', { used: revisionQuota.used, limit: revisionQuota.limit }) }}</span>
          <span v-if="revisionQuota.remaining === 0" class="revision-quota-note">{{ $t('revision.quotaExhausted') }}</span>
        </div>

        <!-- 迁移 v81：过程稿（时间倒序平铺、不按阶段分组——用户已定；服务端只下发客户可见的图，空则整块不渲染）
             D2 拆卡：模板/样式/排序口径整块迁至 components/client/TrackPreviewsCard.vue（本页只留接线）；
             图裂仍回 onTrackImgError，换签机制不变 -->
        <TrackPreviewsCard :previews="order.previews || []" @image-error="onTrackImgError" />

        <!-- U1: 需求回顾（后端补字段前不显示，v-if 守卫） -->
        <div v-if="order.description || order.references?.length" class="brief-block">
          <h4 class="brief-title">{{ $t('track.briefTitle') }}</h4>
          <p v-if="order.description" class="brief-desc">{{ order.description }}</p>
          <div v-if="order.references?.length" class="brief-refs">
            <img
              v-for="(r, i) in order.references"
              :key="i"
              :src="refSrc(r)"
              class="brief-ref-img"
              :alt="$t('track.briefRefAlt')"
              @error="onTrackImgError"
            />
          </div>
        </div>

        <!-- SPEC-003 §5.5: 价格与付款（客户视角：附加项仅 name+金额，不显示 description/id/created_at） -->
        <!-- #188-9: 价格区恒渲染——有价显示金额，0 元显示 0 元徽标，null 价显示「无偿订单」徽标（不再是整块空白） -->
        <div class="price-block">
          <h4 class="price-title">{{ $t('track.priceTitle') }}</h4>
          <!-- 附加项明细 -->
          <div v-if="order.extraItems?.length" class="extra-lines">
            <div v-for="(item, index) in order.extraItems" :key="index" class="extra-line">
              <span class="extra-line-name">+ {{ item.name }}</span>
              <span class="extra-line-price">{{ formatYuan(item.priceCents) }}</span>
            </div>
          </div>
          <!-- 最终价格 -->
          <div v-if="order.finalPriceCents != null" class="final-price-row">
            <span>{{ $t('track.finalPrice') }}</span>
            <strong>{{ formatYuan(order.finalPriceCents) }}</strong>
          </div>
          <!-- D-3（R-11）: 零元订单显式化——0 元单无分期无收款，徽标代替待收文案，避免误以为漏收款 -->
          <div v-if="order.finalPriceCents === 0" class="zero-order-row">
            <el-tag type="info">{{ $t('track.zeroOrder') }}</el-tag>
            <span class="zero-order-hint">{{ $t('track.zeroOrderHint') }}</span>
          </div>
          <!-- #188-9: 无偿订单显式化——null 价 = 无偿（不收款）。不显示 ¥0、也不用「—」占位 -->
          <div v-if="order.finalPriceCents == null" class="zero-order-row">
            <el-tag type="info">{{ $t('track.freeOrder') }}</el-tag>
            <span class="zero-order-hint">{{ $t('track.freeOrderHint') }}</span>
          </div>
          <!-- B7: 付款进度（额度池模型：进度条 + 四项数据，不显示画师内部节点名） -->
          <div v-if="order.finalPriceCents != null && order.finalPriceCents > 0" class="pay-progress">
            <div class="pay-progress-nums">
              <span>{{ $t('track.payPaid') }} <strong>{{ formatYuan(order.paidTotalCents || 0) }}</strong></span>
              <span>{{ $t('track.payNext') }} <strong>{{ formatYuan(trackNextDueCents) }}</strong></span>
              <span>{{ $t('track.payRemaining') }} <strong>{{ formatYuan(trackRemainingCents) }}</strong></span>
              <span>{{ $t('track.payTotal') }} <strong>{{ formatYuan(order.finalPriceCents) }}</strong></span>
            </div>
            <el-progress :percentage="trackPayPercent" :stroke-width="10" :color="trackPayPercent >= 100 ? 'var(--el-color-success)' : 'var(--el-color-primary)'" style="margin-top: 8px" />
            <!-- 815-P2 金额#2：收款后降价/多收场景，客户端显式提示多付差额（对齐画师端 PaymentPanel「多收」口径） -->
            <p v-if="trackOverpaidCents > 0" class="overpaid-hint">{{ $t('track.overpaid', { amount: formatCents(trackOverpaidCents) }) }}</p>
          </div>
        </div>

        <div class="receipt-actions">
          <el-button size="small" plain :loading="summaryLoading" @click="openSummaryDialog">{{ $t('orderDetail.exportSummaryBtn') }}</el-button>
          <el-button v-if="order.status === 'delivered'" size="small" type="primary" plain @click="showReceipt = true">{{ $t('track.receiptBtn') }}</el-button>
          <el-button style="margin-top: 16px" @click="resetSearch">{{ $t('track.otherOrder') }}</el-button>
        </div>
      </el-card>

      <!-- REQ-031 A2: 收据（delivered 只读凭证，只呈现事实流水） -->
      <el-dialog
        v-model="showReceipt"
        :title="$t('track.receiptTitle')"
        width="min(440px, calc(100vw - 24px))"
        :show-close="false"
        class="receipt-dialog receipt-dialog--ticket"
        align-center
      >
        <div class="track-receipt receipt" v-if="order" role="region" :aria-label="$t('track.receiptTitle')">
          <div class="receipt-head receipt-head--client">
            <ClientBrandStamp />
            <span class="receipt-sub">{{ $t('track.receiptSub') }}</span>
            <button type="button" class="receipt-close" :aria-label="$t('common.close')" @click="showReceipt = false">×</button>
          </div>
          <div class="receipt-row"><span>{{ $t('track.receiptOrderNo') }}</span><strong>{{ order.orderNo }}</strong></div>
          <div class="receipt-row"><span>{{ $t('track.receiptArtist') }}</span><strong>{{ order.artistName }}</strong></div>
          <div v-if="order.installments?.length" class="receipt-section">
            <div class="receipt-section-title">{{ $t('track.receiptItems') }}</div>
            <div v-for="inst in order.installments" :key="inst.id" class="receipt-item">
              <span class="receipt-item-name">{{ inst.name }}</span>
              <!-- 金额事实沿用服务端流水，负数展示口径仍钳到 0 -->
              <span class="receipt-item-amount">{{ formatYuan(Math.max(0, inst.amountCents || 0)) }}</span>
            </div>
          </div>
          <div class="receipt-divider"></div>
          <div v-if="order.finalPriceCents != null" class="receipt-row receipt-total">
            <span>{{ $t('track.receiptTotal') }}</span><strong>{{ formatYuan(order.finalPriceCents) }}</strong>
          </div>
          <div v-else class="receipt-row receipt-total">
            <span>{{ $t('track.receiptTotal') }}</span><strong>{{ $t('track.freeOrder') }}</strong>
          </div>
          <template v-if="order.finalPriceCents != null">
            <div class="receipt-row"><span>{{ $t('track.receiptPaid') }}</span><strong>{{ formatYuan(order.paidTotalCents || 0) }}</strong></div>
            <div class="receipt-row"><span>{{ $t('track.receiptRemaining') }}</span><strong>{{ formatYuan(trackRemainingCents) }}</strong></div>
          </template>
          <p class="receipt-note">{{ $t('track.receiptNote') }}</p>
        </div>
      </el-dialog>
      <OrderSummaryExportDialog v-model:visible="summaryDialogVisible" :summary="orderSummary" />
      <InAppBrowserDialog v-model="inAppBrowserBlocked" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import { orderApi } from '../../api/index'
import type { ArtistPublicProfile, VisibleArtistProfile, OrderTrackResult, DesensitizedOrderSummaryV1 } from '../../api/types'
import { fetchArtistPublicProfile } from '../../composables/useArtistPublicProfile'
import { ElMessage } from 'element-plus'
import { useI18n } from 'vue-i18n'
import { formatDateTime } from '../../utils/datetime'
import { formatCents, formatYuan } from '../../utils/money'
import { safeGetItem, safeSetItem } from '../../utils/storage'
import {
  formatBeijingTime as formatBeijing,
  loadStoredTrackLinks,
  markStoredTrackLinkInvalid,
  parseTrackLink,
  persistStoredTrackLinks,
  removeStoredTrackLink,
  resolveTrackRefSrc as refSrc,
  upsertStoredTrackLink,
  type SavedLink
} from '../../utils/trackLinkHelper'
import { loadLegalInfo } from '../../composables/useLegalInfo'
import TrackLegalNotice from '../../components/client/TrackLegalNotice.vue'
// D2 拆卡：过程稿块独立成卡（模板/样式/排序口径随之搬走），本页只保留接线
import TrackPreviewsCard from '../../components/client/TrackPreviewsCard.vue'
import OrderDateFactsCard from '../../components/client/OrderDateFactsCard.vue'
import OrderSummaryExportDialog from '../../components/artist/order/OrderSummaryExportDialog.vue'
import { ORDER_STATUS_TYPE } from '../../constants/order'
import { useTrackDownloads } from '../../composables/useTrackDownloads'
import { useNextDueCents } from '../../composables/useNextDueCents'
import { useTrackSignatureRefresh } from '../../composables/useTrackSignatureRefresh'
import { uploadedPathFromUrl } from '../../composables/useSignatureRefresh'
import ClientFloatingActions from '../../components/client/ClientFloatingActions.vue'
import ClientBrandStamp from '../../components/client/ClientBrandStamp.vue'
import InAppBrowserDialog from '../../components/client/InAppBrowserDialog.vue'
import OrderTimeline from '../../components/shared/OrderTimeline.vue'
import { usePalette } from '../../composables/usePalette'
import { useArtistAccent } from '../../composables/useArtistAccent'

const { t, locale } = useI18n()
const route = useRoute()
const router = useRouter()
const subdomain = route.params.subdomain as string

// M2: 流程页跟随画师 palette 配色（轻量拉画师信息；加载失败回落 paper，不影响查单主流程）
const artist = ref<ArtistPublicProfile | null>(null)
const paletteId = computed(() => (artist.value as VisibleArtistProfile | null)?.paletteId || 'paper')
usePalette(paletteId)
useArtistAccent(computed(() => (artist.value as VisibleArtistProfile | null)?.accentColor))

/** 参考图：类型口径为对象行，模板另容忍旧版字符串行 */
type TrackReference = { url: string; originalName?: string | null } & string

/** 查单数据：OrderTrackResult（排队字段已收进正式类型，不再本地重复声明）；
 * currentStageId 规范化为 undefined（OrderTimeline prop 不收 null，各处均为 == null 宽松比较，行为不变） */
type TrackOrderData = Omit<OrderTrackResult, 'currentStageId' | 'references'> & {
  currentStageId?: number | undefined
  references?: TrackReference[]
}

const orderNo = ref('')
const token = ref('')
const linkInput = ref('')
const order = ref<TrackOrderData | null>(null)
const searching = ref(false)
const searchErrorKind = ref<'not_found' | 'error' | null>(null)
const notFoundOrderNo = ref<string | null>(null)
/** 最近一次查询使用的凭证：身份只在成功后提交，重试要重放这次尝试而不是旧单。 */
let lastAttempt: { no: string; tok: string } | null = null

const savedLinks = ref<SavedLink[]>([])
const showSavedLinks = ref(false)
const summaryDialogVisible = ref(false)
const orderSummary = ref<DesensitizedOrderSummaryV1 | null>(null)
const summaryLoading = ref(false)
let summarySeq = 0
let unmounted = false
watch(order, () => {
  showSavedLinks.value = false
  summaryDialogVisible.value = false
  orderSummary.value = null
  summarySeq++
  summaryLoading.value = false
})
onBeforeUnmount(() => { unmounted = true; summarySeq++ })
async function openSummaryDialog() {
  if (summaryLoading.value || !order.value || !token.value) return
  const seq = ++summarySeq
  const targetNo = order.value.orderNo
  summaryLoading.value = true
  try {
    const summary = await orderApi.getTrackSummary(targetNo, token.value, locale.value)
    if (unmounted || seq !== summarySeq || order.value?.orderNo !== targetNo) return
    orderSummary.value = summary
    summaryDialogVisible.value = true
  } catch (err) {
    if (unmounted || seq !== summarySeq) return
    ElMessage.error((err as { message?: string }).message || t('common.networkError'))
  } finally {
    if (seq === summarySeq) summaryLoading.value = false
  }
}
const hasNotFoundSavedLink = computed(() =>
  savedLinks.value.some(item => item.orderNo === notFoundOrderNo.value && item.invalid)
)

// REQ-031 A2: 收据弹窗开关（delivered 只读凭证）
const showReceipt = ref(false)

// 2026-11-29 整改 U6：首访告知（每浏览器一次；地区/邮箱来自公开法务信息，未填全不显示）
const LEGAL_NOTICE_SEEN_KEY = 'huiyue_track_legal_notice_seen'
const legalNoticeVisible = ref(false)
const legalRegion = ref('')
const legalEmail = ref('')

// 2026-11-29 整改 U4：收据副标题改「由画师登记，平台不经手款项」
// （fe-text 直接改 track.receiptSub 的值，不新增键；本页沿用原键，模板改读计算属性只为留注释锚点）

/** 首访告知：仅在站方四字段里的地区/邮箱都填了时显示，并记一次已读 */
async function maybeShowLegalNotice() {
  if (safeGetItem(LEGAL_NOTICE_SEEN_KEY) === '1') return
  const info = await loadLegalInfo()
  if (!info?.serverRegion || !info?.contactEmail) return
  legalRegion.value = info.serverRegion
  legalEmail.value = info.contactEmail
  legalNoticeVisible.value = true
  safeSetItem(LEGAL_NOTICE_SEEN_KEY, '1')
}

// REQ-031 C4: 客户端时区（Intl 天然处理夏令时）
const localTz = (Intl.DateTimeFormat().resolvedOptions().timeZone) || ''

const statusType = (s: string) => ORDER_STATUS_TYPE[s] || 'info'

const stepActive = computed(() => {
  const map: Record<string, number> = { pending: 0, confirmed: 1, wip: 2, revision: 2, done: 3, delivered: 4, cancelled: -1 }
  return map[order.value?.status ?? ''] ?? 0
})

const hasCustomWorkflow = computed(() => !!order.value?.workflowStages?.length)
const defaultTimelineStages = computed(() => [
  t('track.stepSubmitted'),
  t('track.stepConfirmed'),
  t('track.stepWip'),
  t('track.stepDone'),
  t('track.stepDelivered')
].map((name, index) => ({ id: index + 1, name, sortOrder: index })))
const timelineStages = computed(() =>
  hasCustomWorkflow.value ? order.value?.workflowStages || [] : defaultTimelineStages.value
)
const timelineCurrentStageId = computed<number | null>(() => {
  if (hasCustomWorkflow.value) return order.value?.currentStageId ?? null
  return stepActive.value < 0 ? null : stepActive.value + 1
})

// 默认流程与画师自定义流程统一使用「阶段名 + 序号」，不把阶段数冒充完成百分比。
const stageProgress = computed(() => {
  const sorted = [...timelineStages.value].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
  const currentId = timelineCurrentStageId.value
  if (!sorted.length || currentId == null) return null
  const idx = sorted.findIndex(s => s.id === currentId)
  if (idx === -1) return null
  return { name: sorted[idx].name || '', current: idx + 1, total: sorted.length }
})

// 迁移 v81: 免费修改配额（后端派生自修改记录，前端只展示，不自数）
const revisionQuota = computed(() => order.value?.revisionQuota || null)
// 迁移 v81: 过程稿排序口径（时间倒序、同刻按 id 倒序）随实现搬进 components/order/previewModel.ts，
// 由 TrackPreviewsCard / PreviewCompare 共用；本页不再持有该计算属性。

// B7: 额度池——客户端付款进度（四项数据 + 进度条）
const trackRemainingCents = computed(() =>
  Math.max(0, (order.value?.finalPriceCents || 0) - (order.value?.paidTotalCents || 0))
)
// 815-P2 金额#2：多付差额（收款后降价/客户多付时 > 0；与画师端 poolOverpaidCents 同口径）
const trackOverpaidCents = computed(() =>
  Math.max(0, (order.value?.paidTotalCents || 0) - (order.value?.finalPriceCents || 0))
)
const trackPayPercent = computed(() => {
  const total = order.value?.finalPriceCents || 0
  if (total <= 0) return 0
  return Math.min(100, Math.round((order.value?.paidTotalCents || 0) / total * 100))
})
// M-3 拆分：下期应付口径迁至 composables/useNextDueCents，模板与行为不变
const { trackNextDueCents } = useNextDueCents(order, trackRemainingCents)

const {
  downloadingId, inAppBrowserBlocked, pendingConfirmationTokens, pendingAdminDownloadIds, confirmedIds,
  showDownloadOrder, downloadDeliverable, retryDeliverableConfirm
} = useTrackDownloads()

// ─── F1 围剿：令牌链接解析 / 查询 / 本地清单 ───

function onTrackInputEnter(e: Event | KeyboardEvent) {
  if ('isComposing' in e && (e.isComposing || e.keyCode === 229)) {
    e.preventDefault()
  }
}

function parseLink(text: string) {
  const raw = (text || '').trim()
  if (!raw) return null
  const parsed = parseTrackLink(raw)
  if (!parsed) {
    ElMessage.warning(t('track.linkInvalid'))
    return null
  }
  return parsed
}

function loadSavedLinks() {
  savedLinks.value = loadStoredTrackLinks()
}

function saveLink(orderNoToSave: string, tokenToSave: string) {
  savedLinks.value = upsertStoredTrackLink(savedLinks.value, orderNoToSave, tokenToSave)
}

/** 核心查询：凭订单号 + 令牌；成功自动入本地清单 */
// K1-1：查询竞态守卫（同款 seq 模式，对齐 OrderDetail.loadOrderSeq/useOrderForm.doStyleCalc）
let searchSeq = 0
function invalidateSearchForNavigation() {
  searchSeq++
  searching.value = false
  searchErrorKind.value = null
  notFoundOrderNo.value = null
}
onBeforeRouteLeave(invalidateSearchForNavigation)
onBeforeRouteUpdate(invalidateSearchForNavigation)
async function search(no: string, tok: string) {
  if (!(no || '').trim() || !(tok || '').trim()) {
    ElMessage.warning(t('track.enterLink'))
    return
  }
  const trimmedNo = no.trim()
  const trimmedTok = tok.trim()
  lastAttempt = { no: trimmedNo, tok: trimmedTok }
  const mySeq = ++searchSeq
  searching.value = true
  searchErrorKind.value = null
  notFoundOrderNo.value = null
  try {
    const data = await orderApi.track(trimmedNo, trimmedTok)
    if (mySeq !== searchSeq) return // 晚到旧响应：丢弃，不覆盖新查询结果
    if ('deliveryOnly' in data) {
      saveLink(data.orderNo, trimmedTok)
      await router.replace({
        name: 'ClientDelivery',
        params: { subdomain, orderNo: data.orderNo },
        query: { token: trimmedTok }
      })
      return
    }
    order.value = {
      ...data,
      currentStageId: data.currentStageId ?? undefined,
      references: data.references as TrackReference[]
    }
    showDownloadOrder({ orderNo: data.orderNo, token: trimmedTok })
    orderNo.value = trimmedNo
    token.value = trimmedTok
    saveLink(trimmedNo, trimmedTok)
  } catch (err) {
    if (mySeq !== searchSeq) return
    const isNotFound = (err as { status?: number })?.status === 404
    if (isNotFound) {
      searchErrorKind.value = 'not_found'
      notFoundOrderNo.value = trimmedNo
      savedLinks.value = markStoredTrackLinkInvalid(savedLinks.value, trimmedNo, trimmedTok)
      return
    }
    ElMessage.error((err as Error).message)
    searchErrorKind.value = 'error'
  } finally {
    if (mySeq === searchSeq) searching.value = false
  }
}

/** 重试最近一次查询（凭证可能来自粘贴，不依赖已提交的 orderNo/token） */
function retryLastSearch() {
  if (lastAttempt) search(lastAttempt.no, lastAttempt.tok)
}

/** 粘贴完整链接 → 解析 → 查询 */
function searchFromInput() {
  const parsed = parseLink(linkInput.value)
  if (!parsed) return
  // 身份只在查询成功后提交：失败时若已改写 orderNo/token，页面仍展示旧单却用新凭证续签，
  // 会让旧单的过程稿被整体判 skipped 而消失（续签 request 读的就是这两个 ref）。
  search(parsed.orderNo, parsed.token)
}

/** WEB-13: 手动删除单条已保存链接 */
function removeSavedLink(orderNoToRemove: string) {
  savedLinks.value = removeStoredTrackLink(savedLinks.value, orderNoToRemove)
  if (notFoundOrderNo.value === orderNoToRemove) {
    searchErrorKind.value = null
    notFoundOrderNo.value = null
  }
}

function removeNotFoundSavedLink() {
  if (!notFoundOrderNo.value) return
  removeSavedLink(notFoundOrderNo.value)
  ElMessage.info(t('common.removed'))
}

/** WEB-13: 清空全部已保存链接 */
function clearAllSavedLinks() {
  savedLinks.value = []
  persistStoredTrackLinks([])
  if (searchErrorKind.value === 'not_found') {
    searchErrorKind.value = null
    notFoundOrderNo.value = null
  }
}

function resetSearch() {
  invalidateSearchForNavigation()
  showDownloadOrder()
  order.value = null
  linkInput.value = ''
}

// ─── 停留续签 ───
// 签名 TTL 5 分钟，而本页只在 onMounted 取一次数据 → 客户停留超 5 分钟后参考图/过程稿全部 403。
// 接线收在 useTrackSignatureRefresh（定时/回前台/防重入/分片复用画师端同一套 composable，
// 仅换签端点换成客户侧——身份是订单令牌，画师端点要登录态用不了）。
// F0253: 取回 refreshNow，供下方参考图/过程稿 @error 单图兜底（裂图立即换签，不必等下一轮定时刷新）
const { refreshNow: refreshTrackImage } = useTrackSignatureRefresh({
  order,
  orderNo,
  token,
  request: (no, tk, paths) => orderApi.refreshTrackSignatures(no, tk, paths)
})
// F0253: 单图裂图兜底——从 <img src> 反解存储路径，交给 refreshNow 立即换签该图（带重试上限，不会无限打请求）
// D2: 灯箱/对比组件只拿得到失败图的 src 字符串，故入参兼容 Event | string 两态（同一套换签，不另造一套）
function onTrackImgError(source: Event | string) {
  const src = typeof source === 'string' ? source : (source.target as HTMLImageElement)?.getAttribute('src') || ''
  // getAttribute 拿到模板原值（相对 /uploads/...），img.src 会被浏览器补成绝对 URL，uploadedPathFromUrl 只认相对形态
  const path = uploadedPathFromUrl(src)
  if (path) refreshTrackImage(path)
}
// 支持从下单成功页跳转过来（?no=&token=）自动查询并保存
onMounted(() => {
  loadSavedLinks()
  void maybeShowLegalNotice()
  const { no, token: routeToken } = route.query
  if (typeof no === 'string' && no && typeof routeToken === 'string' && routeToken) {
    orderNo.value = no
    token.value = routeToken
    search(no, routeToken)
  }
  // M2: 轻量拉画师信息取 paletteId（失败静默回落 paper）；战役留账：in-flight 去重共享请求
  fetchArtistPublicProfile(subdomain).then((a) => { artist.value = a }).catch(err => {
    console.warn('[TrackOrder] getArtistPublicProfile 失败，配色回落默认', err) // eslint-disable-line no-console -- 审计 F-2：失败留痕，回落逻辑不变
  })
})
</script>

<style scoped>
.track-page {
  min-height: 100vh;
  background: var(--pal-bg, var(--bg-page));
  padding: 16px;
  /* K1（波2，灰沼教训）：换肤即时切换，页面根不挂主题变量过渡 */
  position: relative;
}
/* 打磨批 C：调深输入框 placeholder——EP 默认 #a8abb2 白底约 2.5:1，
   #6c6e72 ≈ 5.1:1 达 WCAG AA。仅亮色生效，暗色模式不动 */
html:not(.dark) .track-page { --el-input-placeholder-color: #6c6e72; }
.track-container { max-width: 600px; margin: 0 auto; }
/* 波 M：查询失败页内错误态（克制居中，淡边框+主色重试） */
.search-error {
  margin-top: 16px; padding: 16px 20px; text-align: center;
  background: var(--bg-card); border: 1px solid var(--border-color);
  border-radius: var(--r-m, var(--el-border-radius-base));
}
.search-error p { margin: 0 0 12px; color: var(--text-secondary); font-size: 13px; line-height: 1.6; }
.search-error-actions { display: flex; justify-content: center; align-items: center; gap: 8px; flex-wrap: wrap; }
.result-header { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
.result-order-number { flex: 1 1 160px; min-width: 0; overflow-wrap: anywhere; }
.result-header-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex-wrap: wrap; max-width: 100%; }
.saved-order-switch {
  min-height: 44px; padding: 12px 8px; border: 0; border-radius: var(--el-border-radius-small);
  background: transparent; color: var(--color-primary, var(--el-color-primary)); font: inherit; font-size: 12px; cursor: pointer;
}
.saved-order-switch:hover { background: var(--el-fill-color-light); }
.saved-order-switch:focus-visible { outline: 2px solid var(--color-primary, var(--el-color-primary)); outline-offset: 2px; }
.position-info { margin-top: 16px; }
.timeline-block { margin-top: 20px; padding-top: 16px; border-top: 1px solid var(--border-color); }
/* 首块紧跟在卡片头下面时不重复画分隔线：否则卡片头横线 + 16px 后第二条横线中间夹一段空 */
:deep(.el-card__body > .timeline-block:first-child) { margin-top: 0; padding-top: 0; border-top: 0; }
.timeline-title { margin-bottom: 12px; color: var(--text-primary); font-size: 14px; }
/* S2: 进度条（节点名 X/Y） */
.stage-progress { margin-bottom: 16px; }
.stage-progress-label { display: block; font-size: 13px; font-weight: 600; color: var(--el-color-primary); margin-bottom: 6px; }
.timeline-hint { font-size: 12px; color: var(--text-secondary); margin-top: 8px; }
/* R30d: 打回提示（↩ 警示色） */
.timeline-revision { color: var(--el-color-warning); font-weight: 600; }
.deliverables { margin-top: 20px; }
.deliverables h4 { margin-bottom: 8px; color: var(--text-primary); }
.file-item { display: flex; justify-content: space-between; align-items: center; padding: 8px 0; border-bottom: 1px solid var(--border-color); }
.file-item--pickup-pending { flex-wrap: wrap; }
.pickup-pending-label { color: var(--text-primary); font-size: 0.875rem; }
/* 已下载（一次性下载已锁定）：与管理员待补发的等待态区分，不提供注定失败的下载按钮 */
.download-locked-label { color: var(--text-secondary); font-size: 0.875rem; }
.pickup-pending-hint { flex-basis: 100%; margin: 8px 0 0; color: var(--text-secondary); font-size: 0.875rem; line-height: 1.5; overflow-wrap: anywhere; }
/* F1 围剿：粘贴链接入口 + 失效提示 */
.link-hint { margin: calc(var(--sp-1, 4px) * -1) 0 var(--sp-4, 16px); font-size: 12px; color: var(--text-secondary); }
.link-expired { font-size: 12px; color: var(--el-color-danger); }

/* ─── SPEC-003: 价格与付款 ─── */
.price-block { margin-top: 20px; padding-top: 16px; border-top: 1px solid var(--border-color); }
.price-title { margin-bottom: 12px; color: var(--text-primary); font-size: 14px; }
.extra-lines { display: flex; flex-direction: column; gap: var(--sp-2, 8px); margin-bottom: var(--sp-3, 12px); }
.extra-line { display: flex; justify-content: space-between; align-items: center; font-size: 13px; }
.extra-line-name { color: var(--text-secondary); }
.extra-line-price { color: var(--text-primary); }
.final-price-row {
  display: flex; justify-content: space-between; align-items: center;
  padding: var(--sp-2, 8px) 0; border-top: 1px dashed var(--border-color);
  font-size: 14px; color: var(--text-primary);
}
.final-price-row strong { font-size: 18px; }
/* D-3: 零元订单徽标行（type=info 灰标 + 说明文字） */
.zero-order-row { display: flex; align-items: center; gap: var(--sp-3, 12px); margin-top: var(--sp-3, 12px); }
.zero-order-hint { font-size: 13px; color: var(--text-secondary); }
/* B7: 付款进度（额度池） */
.pay-progress { margin-top: 16px; }
.pay-progress-nums {
  display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px;
  font-size: 13px; color: var(--text-secondary);
}
.pay-progress-nums strong { color: var(--text-primary); font-size: 15px; }
/* 815-P2 金额#2：多付提示（警示色，区别于正常进度文案） */
.overpaid-hint { margin: 8px 0 0; font-size: 13px; color: var(--el-color-warning); }

/* ─── F1 围剿：已保存追踪链接清单 ─── */
/* T 波：列表 v-if 切换淡入淡出（--dur-mid） */
.my-orders-fade-enter-active,
.my-orders-fade-leave-active { transition: opacity var(--dur-mid); }
.my-orders-fade-enter-from,
.my-orders-fade-leave-to { opacity: 0; }
.my-order-item {
  display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;
  padding: var(--sp-3, 12px); border-radius: var(--r-m, var(--el-border-radius-base)); cursor: pointer;
  width: 100%; border: none; background: none; font: inherit; color: inherit; text-align: inherit;
  transition: background var(--dur-fast);
}
.my-order-item:hover { background: var(--el-fill-color-light); }
.my-order-no { font-weight: 600; color: var(--text-primary); min-width: 0; overflow-wrap: anywhere; }
.my-order-meta { font-size: 12px; color: var(--text-secondary); flex-shrink: 0; }
/* WEB-13: 已保存链接行（查询按钮 + 删除按钮并排） */
.saved-header { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
.my-order-row { display: flex; align-items: center; gap: 4px; }
.my-order-row .my-order-item { flex: 1; min-width: 0; }
.link-delete-btn {
  flex-shrink: 0; width: 28px; height: 28px; padding: 0;
  border: none; border-radius: var(--el-border-radius-small);
  background: none; color: var(--text-secondary); font-size: 13px; line-height: 1;
  cursor: pointer; transition: color var(--dur-fast), background var(--dur-fast);
}
.link-delete-btn:hover { color: var(--el-color-danger); background: var(--el-fill-color-light); }

/* ─── 迁移 v81: 免费修改次数（中性灰，不用警示色） ─── */
.revision-quota {
  display: flex; align-items: center; flex-wrap: wrap; gap: 8px;
  margin-top: var(--sp-4, 16px); padding-top: var(--sp-4, 16px); border-top: 1px solid var(--border-color);
}
.revision-quota-text { font-size: 13px; color: var(--text-primary); }
.revision-quota-note { font-size: 12px; color: var(--text-secondary); }

/* 参考图缩略：上传上限 10MB，无尺寸约束会按原图铺满容器（1c661a24 误删，此处恢复） */
.brief-ref-img {
  width: 80px; height: 80px; object-fit: cover; border-radius: var(--el-border-radius-base);
  border: 1px solid var(--border-color); background: var(--bg-page);
}

/* ─── 迁移 v81: 过程稿样式随 D2 拆卡搬至 components/client/TrackPreviewsCard.vue ─── */

/* ─── U1: 需求回顾 ─── */
.brief-block {
  margin-top: var(--sp-5, 24px); padding: var(--sp-3, 12px) var(--sp-4, 16px); border-radius: var(--el-card-border-radius, var(--el-border-radius-base));
  background: var(--el-fill-color-light);
}
.brief-title { margin-bottom: 8px; color: var(--text-primary); font-size: 14px; }
.brief-desc {
  margin: 0 0 var(--sp-3, 12px); font-size: 13px; line-height: 1.7;
  color: var(--text-primary); white-space: pre-wrap; word-break: break-word;
}
.brief-refs { display: flex; flex-wrap: wrap; gap: 8px; }
/* ─── REQ-031 C4: 时区双行 ─── */
.time-cell { display: flex; flex-direction: column; gap: var(--sp-1, 4px); }
.tz-tag {
  margin-left: var(--sp-2, 8px); padding: var(--sp-1, 4px) var(--sp-2, 8px); border-radius: var(--el-border-radius-small);
  font-size: 11px; color: var(--text-secondary);
  background: var(--el-fill-color-light);
}
.tz-local { color: var(--text-secondary); font-size: 12px; }
@media (max-width: 420px) {
  .track-page { padding: 12px; }
  .result-header { flex-direction: column; align-items: flex-start; gap: 8px; }
  .result-order-number { flex: 0 1 auto; width: 100%; }
  .result-header-actions { width: 100%; justify-content: flex-start; }
  .saved-order-switch { padding: 8px 4px; }
  .search-error-actions { flex-direction: column; align-items: stretch; }
}
</style>
