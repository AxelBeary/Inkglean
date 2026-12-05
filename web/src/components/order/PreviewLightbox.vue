<!--
  D2：过程稿高清大图灯箱（客户查单页 TrackPreviewsCard 与画师端 PreviewPanel 共用）

  底座用 element-plus 的 ElImageViewer（仓库既有用法见 views/artist/OrderDetail.vue:366、
  components/artist/order/NotesPanel.vue:85），不新增依赖；官方组件没给的三件事在这里补齐：
    1. 可键盘到达的控制按钮（上一张/下一张/关闭）——官方关闭钮是 <span>，无 aria-label 也不可聚焦；
    2. 关闭后焦点回到触发元素（键盘用户不会掉到 body）；
    3. 换图失败可重试——签名 URL 5 分钟过期（server/src/shared/file-sign.ts），父组件走既有
       useSignatureRefresh / uploadedPathFromUrl 换签，URL 变了这里重挂载并把错误态清掉，不白屏。
-->
<template>
  <ElImageViewer
    v-if="open"
    ref="viewerRef"
    :key="viewerKey"
    :url-list="urls"
    :initial-index="currentIndex"
    :teleported="true"
    :hide-on-click-modal="true"
    @close="close"
    @switch="onSwitch"
    @error="onImageError"
  >
    <template #progress="{ activeIndex, total }">
      <span class="pv-progress">{{ activeIndex + 1 }} / {{ total }}</span>
    </template>
    <template #viewer-error="{ src }">
      <div class="pv-error" role="alert">
        <p class="pv-error-text">{{ t('preview.lightboxLoadFailed') }}</p>
        <button type="button" class="pv-error-retry" @click="retry(src as string)">
          {{ t('common.loadRetry') }}
        </button>
      </div>
    </template>
    <template #default>
      <div class="pv-ctl" role="group" :aria-label="t('preview.lightboxTitle')">
        <button type="button" class="pv-ctl-btn" :aria-label="t('preview.lightboxPrev')" :disabled="urls.length < 2" @click="step(-1)">‹</button>
        <button type="button" class="pv-ctl-btn" :aria-label="t('preview.lightboxNext')" :disabled="urls.length < 2" @click="step(1)">›</button>
        <button type="button" class="pv-ctl-btn pv-ctl-btn--close" :aria-label="t('preview.lightboxClose')" @click="close">✕</button>
      </div>
    </template>
  </ElImageViewer>
</template>

<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElImageViewer } from 'element-plus'
// 显式引样式：本组件用 PascalCase 引用（测试环境没有 unplugin 自动注册），不能指望 ElementPlusResolver 注入
import 'element-plus/theme-chalk/el-image-viewer.css'

const props = withDefaults(defineProps<{
  /** 是否展开灯箱（父组件受控） */
  open: boolean
  /** 大图 URL 列表（顺序 = 缩略图展示顺序，签名 URL 由父组件续签后整体替换） */
  urls: string[]
  /** 打开时落在第几张（越界自动钳制） */
  initialIndex?: number
}>(), { initialIndex: 0 })

const emit = defineEmits<{
  (e: 'update:open', value: boolean): void
  (e: 'close'): void
  (e: 'image-error', src: string): void
}>()

const { t } = useI18n()

/** ElImageViewer 的 expose 只有 setActiveItem（element-plus 2.14 image-viewer.mjs） */
interface ViewerExposed { setActiveItem?: (index: number) => void }

const viewerRef = ref<unknown>(null)
const currentIndex = ref(clampIndex(props.initialIndex))
/** 换签（URL 列表内容变化）才 +1：重挂载以清掉 viewer 内部 loadError，否则错误占位永远不消失 */
const viewerKey = ref(0)
/** 打开前的焦点宿主：关闭后还回去（键盘用户不丢焦点） */
let lastTrigger: HTMLElement | null = null

function clampIndex(index: number): number {
  const total = props.urls.length
  if (!total) return 0
  return Math.min(total - 1, Math.max(0, index))
}

watch(() => props.open, (open) => {
  if (open) {
    // 必须在 viewer 抢焦点之前记下来（本 watcher 是 pre-flush，仍拿得到缩略图按钮）
    lastTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
    currentIndex.value = clampIndex(props.initialIndex)
  } else {
    void nextTick(() => lastTrigger?.focus?.())
  }
})

// 换签/摘图后：保持当前张，URL 内容变了就重挂载（错误态随之清零）
watch(() => props.urls.join('|'), () => {
  currentIndex.value = clampIndex(currentIndex.value)
  viewerKey.value += 1
})

function close() {
  emit('update:open', false)
  emit('close')
}

/** 换到上一张/下一张：优先走官方 setActiveItem（不重挂载、不打断缩放），拿不到实例才重挂载兜底 */
function step(delta: number) {
  const total = props.urls.length
  if (total < 2) return
  const next = (currentIndex.value + delta + total) % total
  const viewer = viewerRef.value as ViewerExposed | null
  if (viewer?.setActiveItem) {
    viewer.setActiveItem(next)
    return
  }
  currentIndex.value = next
  viewerKey.value += 1
}

function onSwitch(index: number) {
  currentIndex.value = index
}

function onImageError(event: Event) {
  const src = (event.target as HTMLImageElement | null)?.getAttribute('src') || ''
  if (src) emit('image-error', src)
}

/** 错误占位上的重试：交回父组件换签；换签成功后 URL 变化会触发上面 watcher 重挂载 */
function retry(src: string) {
  if (src) emit('image-error', src)
}
</script>

<style scoped>
/* 自绘控制组：定位在固定的 .el-image-viewer__wrapper 内（右上是官方关闭钮，这里放左上） */
.pv-ctl {
  position: absolute; top: 16px; left: 16px; z-index: 1;
  display: flex; gap: 8px;
}
.pv-ctl-btn {
  width: 32px; height: 32px; padding: 0;
  display: inline-flex; align-items: center; justify-content: center;
  border-radius: var(--r-pill,999px);
  border: 1px solid rgba(255, 255, 255, .4);
  background: rgba(0, 0, 0, .45); color: #fff;
  font-size: calc(14px * var(--font-scale, 1)); line-height: 1; cursor: pointer;
}
.pv-ctl-btn:disabled { opacity: .4; cursor: default; }
.pv-ctl-btn:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
.pv-progress { font-size: calc(13px * var(--font-scale, 1)); }
/* 换图失败占位（viewer-error 插槽）：不白屏，给一句人话 + 重试 */
.pv-error { display: flex; flex-direction: column; align-items: center; gap: 12px; color: #fff; }
.pv-error-text { margin: 0; font-size: calc(14px * var(--font-scale, 1)); }
.pv-error-retry {
  padding: 8px 16px; border-radius: var(--r-pill,999px);
  border: 1px solid rgba(255, 255, 255, .5); background: rgba(0, 0, 0, .4);
  color: #fff; font-size: calc(13px * var(--font-scale, 1)); cursor: pointer;
}
</style>
