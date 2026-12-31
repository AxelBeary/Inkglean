<template>
  <div class="delivery-page">
    <div class="delivery-container" v-loading="loading">
      <el-page-header @back="$router.push(`/artist/${subdomain}/track`)" :title="$t('track.backHome')" :content="$t('delivery.delivered')">
        <!-- 打磨批 E：title 文本 aria-hidden——EP page-header icon 自带 aria-label=title，叠加读两遍；视觉不变 -->
        <template #title><span aria-hidden="true">{{ $t('track.backHome') }}</span></template>
      </el-page-header>

      <!-- F1 围剿：凭追踪链接验证（令牌承载身份，QQ 验证已退役） -->
      <el-card style="margin-top: 16px" v-if="!verified">
        <el-form @submit.prevent="verify" label-position="top">
          <el-form-item :label="$t('track.linkLabel')">
            <el-input v-model="linkInput" :placeholder="$t('track.linkPlaceholder')" clearable @keydown.enter="!$event.isComposing && verify()" />
          </el-form-item>
          <p class="link-hint">{{ $t('track.pasteHint') }}</p>
          <el-button type="primary" @click="verify" :loading="verifying" style="width: 100%">
            {{ $t('track.search') }}
          </el-button>
        </el-form>
        <!-- 波 M：验证失败页内错误态（不再只弹 toast） -->
        <p v-if="verifyError" class="verify-error" role="alert">{{ $t('delivery.verifyFailed') }}</p>
      </el-card>

      <!-- 交付内容 -->
      <el-card style="margin-top: 16px" v-if="verified && delivery && delivery.deliverables?.length">
        <template #header>
          <span>{{ $t('delivery.orderInfo', { no: delivery.orderNo, artist: delivery.artistName }) }}</span>
        </template>

        <div v-if="delivery.deliverables?.length">
          <div v-for="d in delivery.deliverables" :key="d.id" class="file-item" :class="{ 'file-item--pickup-pending': d.downloadPending }">
            <div class="file-info">
              <span class="file-name">{{ d.fileName }}</span>
              <span class="file-size" v-if="d.fileSize">{{ formatBytes(d.fileSize) }}</span>
            </div>
            <div v-if="d.downloadPending" class="pickup-pending" role="status">
              <strong>{{ $t('delivery.deliveryPending') }}</strong>
              <p>{{ $t('delivery.deliveryPendingHint') }}</p>
            </div>
            <!-- 815 拍板 #4：一次性下载——已锁定显示提示，需再许可或补发 -->
            <el-tag v-else-if="d.downloadLocked" type="info" size="small">{{ $t('delivery.downloadLocked') }}</el-tag>
            <el-button v-else-if="pendingConfirm?.fileId === d.id" type="warning" size="small" :loading="downloadingId === d.id" :disabled="downloadingId !== null && downloadingId !== d.id" @click="retryConfirm(d)">{{ $t('delivery.retryConfirm') }}</el-button>
            <el-button v-else type="primary" size="small" :loading="downloadingId === d.id" :disabled="downloadingId !== null && downloadingId !== d.id" @click="downloadFile(d)">{{ $t('delivery.download') }}</el-button>
          </div>
        </div>
        <p v-if="delivery.deliveryOnly && delivery.deliverables.some(file => file.downloadLocked && !file.downloadPending)" class="delivery-support">
          {{ $t('delivery.supportLockedMsg') }}
        </p>
      </el-card>

      <!-- 未交付 -->
      <el-card style="margin-top: 16px" v-if="verified && !delivery?.deliverables?.length && delivery">
        <el-result icon="info" :title="$t('delivery.notDelivered')" />
      </el-card>
    </div>
    <InAppBrowserDialog v-model="showInAppBrowserDialog" :url="deliveryUrl" />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { orderApi, type ApiError } from '../../api/index'
import type { ArtistPublicProfile, VisibleArtistProfile, OrderDeliveryResult } from '../../api/types'
import { fetchArtistPublicProfile } from '../../composables/useArtistPublicProfile'
import { ElMessage } from 'element-plus'
import { useI18n } from 'vue-i18n'
import { usePalette } from '../../composables/usePalette'
import { formatBytes } from '../../utils/image-resize'
import { isInAppBrowser } from '../../utils/inAppBrowser'
import { consumeQueryToken } from '../../utils/navigation'
import { confirmOneTimeDownload, downloadOneTimeFile } from '../../composables/useOneTimeDownload'
import InAppBrowserDialog from '../../components/client/InAppBrowserDialog.vue'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const subdomain = route.params.subdomain as string
const orderNo = route.params.orderNo as string

// M2: 流程页跟随画师 palette 配色（轻量拉画师信息；加载失败回落 paper，不影响交付主流程）
const artist = ref<ArtistPublicProfile | null>(null)
const paletteId = computed(() => (artist.value as VisibleArtistProfile | null)?.paletteId || 'paper')
usePalette(paletteId)

const linkInput = ref('')
const token = ref('')
const verified = ref(false)
const verifying = ref(false)
const loading = ref(false)
const delivery = ref<OrderDeliveryResult | null>(null)
// 波 M：验证失败页内错误态
const verifyError = ref(false)
// 815 拍板 #4：一次性下载进行中文件 id（防连点）
const downloadingId = ref<number | null>(null)
// 文件已收到但服务端确认失败：保留该状态供单独重试，禁止再次 download-start 消耗半途尝试
const pendingConfirm = ref<{ fileId: number; confirmationToken: string } | null>(null)
// A07-01: 微信 / QQ / 微博内置浏览器下载防丢引导弹窗开关
const showInAppBrowserDialog = ref(false)
// 地址栏已去掉令牌。内置浏览器引导复制时，按实际验证通过的订单重建同源链接。
const deliveryUrl = computed(() => {
  if (!delivery.value || !token.value) return ''
  const path = '/artist/' + encodeURIComponent(subdomain) + '/delivery/' + encodeURIComponent(delivery.value.orderNo)
  const url = new URL(path, window.location.origin)
  url.searchParams.set('token', token.value)
  return url.href
})

async function downloadFile(d: OrderDeliveryResult['deliverables'][number]) {
  if (d.downloadPending || downloadingId.value !== null) return
  // A07-01: 内置 WebView 先拦截引导至系统浏览器，绝不调用 downloadOneTimeFile / deliveryDownloadStart 消耗一次性次数
  if (isInAppBrowser()) {
    showInAppBrowserDialog.value = true
    return
  }
  downloadingId.value = d.id
  try {
    // 一次性下载链路：start 签发 → fetch 全量接收 → confirm 锁定（IP/时间留痕）
    const result = await downloadOneTimeFile(
      delivery.value!.orderNo, d.id, token.value, d.fileName,
      () => { d.downloadLocked = true }
    )
    if (result.status === 'confirm-expired') {
      if (pendingConfirm.value?.fileId === d.id) pendingConfirm.value = null
      ElMessage.warning(t('delivery.confirmExpired'))
    } else if (result.status === 'confirm-failed') {
      pendingConfirm.value = { fileId: d.id, confirmationToken: result.confirmationToken }
      ElMessage.warning(t('delivery.confirmFailed'))
    }
  } catch (err) {
    const apiErr = err as ApiError
    if (apiErr?.code === 'DOWNLOAD_LOCKED') {
      d.downloadLocked = true
      if (pendingConfirm.value?.fileId === d.id) pendingConfirm.value = null
      ElMessage.warning(t(delivery.value?.deliveryOnly ? 'delivery.supportLockedMsg' : 'delivery.downloadLockedMsg'))
    } else if (apiErr?.code === 'ORDER_CONFLICT' && apiErr.status === 409) {
      // 管理员在页面打开后补发：download-start 用此冲突码表示取件链接待使用。
      d.downloadPending = true
    } else if (apiErr?.code === 'DOWNLOAD_TIMEOUT') {
      // W4：传输超时与「失败」区分开（文案已存在），与 useTrackDownloads 同口径
      ElMessage.warning(t('delivery.downloadTimeout'))
    } else if (apiErr?.code === 'DOWNLOAD_COOLDOWN') {
      // issue #81 A 路：423 冷却（冷却 ≠ 锁定）——只提示剩余秒数，**不得**把 downloadLocked 置 true；
      // 秒数取自服务端 AppError.detail.retryAfterMs（order-gallery.service.ts:487），向上取整，缺失按 0 兜底
      const retryMs = Number(apiErr.detail?.retryAfterMs)
      const seconds = Number.isFinite(retryMs) && retryMs > 0 ? Math.ceil(retryMs / 1000) : 0
      ElMessage.warning(t('delivery.downloadCooldown', { n: seconds }))
    } else {
      ElMessage.error(t('delivery.downloadFailed'))
    }
  } finally {
    downloadingId.value = null
  }
}

async function retryConfirm(d: OrderDeliveryResult['deliverables'][number]) {
  const pending = pendingConfirm.value
  if (d.downloadPending || downloadingId.value !== null || pending?.fileId !== d.id) return
  downloadingId.value = d.id
  try {
    const result = await confirmOneTimeDownload(
      delivery.value!.orderNo, d.id, token.value, pending.confirmationToken,
      () => { d.downloadLocked = true }
    )
    if (result.status === 'confirmed') {
      pendingConfirm.value = null
      ElMessage.success(t('delivery.confirmSuccess'))
    } else if (result.status === 'confirm-expired') {
      pendingConfirm.value = null
      ElMessage.warning(t('delivery.confirmExpired'))
    } else {
      ElMessage.warning(t('delivery.confirmFailed'))
    }
  } finally {
    downloadingId.value = null
  }
}

// W3：验证请求序号——回车/表单提交连发时，晚到的旧响应不得覆盖新结果（对齐 TrackOrder searchSeq）
let verifySeq = 0

async function verify() {
  if (verifying.value) return
  // 粘贴新链接时只用其中的令牌，避免拿直达令牌去验证别的订单。
  let no = orderNo
  let tok = token.value
  if (linkInput.value.trim()) {
    let url
    try {
      url = new URL(linkInput.value.trim(), window.location.origin)
    } catch {
      ElMessage.warning(t('track.linkInvalid'))
      return
    }
    no = url.searchParams.get('no') || no
    const values = url.searchParams.getAll('token')
    tok = values.length === 1 ? values[0]! : ''
  }
  if (!tok) return ElMessage.warning(t('track.enterLink'))

  const mySeq = ++verifySeq
  verifying.value = true
  verifyError.value = false
  try {
    const data = await orderApi.delivery(no, tok)
    if (mySeq !== verifySeq) return // 晚到旧响应：丢弃，不覆盖新查询结果
    delivery.value = data
    pendingConfirm.value = null
    // 一次性下载的 start/confirm 都要使用当前验证过的令牌。
    token.value = tok
    verified.value = true
    linkInput.value = ''
  } catch (err) {
    if (mySeq !== verifySeq) return
    ElMessage.error((err as Error).message)
    verifyError.value = true
  } finally {
    if (mySeq === verifySeq) verifying.value = false
  }
}

// 如果 URL 带了 token 参数，自动验证
let disposed = false
onUnmounted(() => { disposed = true })
onMounted(async () => {
  token.value = await consumeQueryToken(route, router)
  if (disposed) return
  if (token.value) verify()
  // M2: 轻量拉画师信息取 paletteId（失败静默回落 paper）；战役留账：in-flight 去重共享请求
  fetchArtistPublicProfile(subdomain).then((a) => { artist.value = a }).catch(err => {
    console.warn('[DeliveryPage] getArtistPublicProfile 失败，配色回落默认', err) // eslint-disable-line no-console -- 审计 F-3：失败留痕，回落逻辑不变
  })
})
</script>

<style scoped>
.delivery-page {
  min-height: 100vh;
  background: var(--pal-bg, var(--bg-page));
  padding: 16px;
  /* K1（波2，灰沼教训）：换肤即时切换，页面根不挂主题变量过渡 */
}
.delivery-container { max-width: 600px; margin: 0 auto; }
/* 波 M：验证失败页内错误态 */
.verify-error {
  margin: 12px 0 0; text-align: center;
  color: var(--el-color-danger); font-size: 13px;
}
.link-hint { margin: -6px 0 14px; font-size: 12px; color: var(--text-secondary); }
.file-item {
  display: flex; justify-content: space-between; align-items: center;
  padding: 12px 0; border-bottom: 1px solid var(--border-color);
}
.file-info { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.file-name { color: var(--text-primary); font-weight: 500; overflow-wrap: anywhere; }
.file-size { color: var(--text-secondary); font-size: 12px; }
.file-item--pickup-pending { display: block; }
.pickup-pending { margin-top: 8px; color: var(--text-primary); font-size: 0.875rem; line-height: 1.5; overflow-wrap: anywhere; }
.pickup-pending p { margin: 4px 0 0; }
.delivery-support { margin: 12px 0 0; color: var(--text-primary); font-size: 0.875rem; }
</style>
