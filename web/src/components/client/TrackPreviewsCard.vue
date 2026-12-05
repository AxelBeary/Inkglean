<!--
  D2 拆卡：客户查单页「过程稿」整块（原 TrackOrder.vue:143-152 模板 + .preview-* 样式 + sortedPreviews 计算）

  为什么拆：TrackOrder.vue 已 795 行，逼近 800 行门禁红线；过程稿是本页唯一可整块搬走且不牵动
  其它区块（时间线/价格/交付/收据）的部分。

  视觉：类名与排版原样沿用拆前（.preview-block/.preview-refs/.preview-ref/.preview-ref-img/.preview-ref-caption），
  只改两处交互：缩略图从裸 <img> 变成按钮（点击开高清灯箱），≥2 张开出双版对比入口。
  排序口径（时间倒序、同刻按 id 倒序）随实现搬进 previewModel.sortPreviews，注释一并搬走。
-->
<template>
  <div v-if="rows.length" class="preview-block">
    <div class="preview-head">
      <h4 class="preview-title">{{ $t('preview.title') }}</h4>
      <button v-if="rows.length >= 2" type="button" class="preview-compare-btn" :aria-expanded="compareOpen" @click="compareOpen = !compareOpen">{{ $t('preview.compareEntry') }}</button>
    </div>

    <div class="preview-refs">
      <div v-for="(p, i) in rows" :key="p.id" class="preview-ref">
        <button
          type="button" class="preview-ref-btn"
          :aria-label="thumbLabel(p)" @click="openLightbox(i)"
        >
          <img :src="p.url" class="preview-ref-img" :alt="$t('preview.alt')" @error="onThumbError" />
        </button>
        <p v-if="p.caption" class="preview-ref-caption">{{ p.caption }}</p>
      </div>
    </div>

    <PreviewCompare
      v-if="compareOpen" :previews="rows"
      @image-error="forwardError"
    />

    <PreviewLightbox
      :open="lightboxOpen" :urls="urls" :initial-index="lightboxIndex"
      @close="lightboxOpen = false" @image-error="forwardError"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ClientOrderPreview } from '../../api/types'
import { failingImageSrc, sortPreviews } from '../order/previewModel'
import PreviewCompare from '../order/PreviewCompare.vue'
import PreviewLightbox from '../order/PreviewLightbox.vue'

const props = defineProps<{
  /** 客户可见过程稿（服务端只下发可见图；排序口径在 previewModel 里统一） */
  previews: ClientOrderPreview[]
}>()

const { t } = useI18n()

const emit = defineEmits<{
  /** 图片加载失败：冒泡给页面，由既有 onTrackImgError / useTrackSignatureRefresh 换签 */
  (e: 'image-error', src: string): void
}>()

/** 迁移 v81 排序口径：时间倒序、同刻按 id 倒序（实现与注释见 previewModel.sortPreviews） */
const rows = computed(() => sortPreviews(props.previews))
const urls = computed(() => rows.value.map(row => row.url))

const compareOpen = ref(false)
const lightboxOpen = ref(false)
const lightboxIndex = ref(0)

function openLightbox(index: number) {
  lightboxIndex.value = index
  lightboxOpen.value = true
}

function thumbLabel(row: ClientOrderPreview): string {
  return row.caption ? `${t('preview.lightboxTitle')} · ${row.caption}` : t('preview.lightboxTitle')
}

function onThumbError(event: Event) {
  const src = failingImageSrc(event)
  if (src) emit('image-error', src)
}

function forwardError(src: string) {
  emit('image-error', src)
}
</script>

<style scoped>
/* ─── 迁移 v81: 过程稿（形态对齐 .brief-refs/.brief-ref-img，独立成块） ─── */
/* D2：圆角改 token（客户页没有画师主题的 --r-l，回落即拆前的 10px，视觉零变化）；
   padding 由 14px 校正到 16px（4px 栅格门禁，上下各 +2px，横向不变） */
.preview-block {
  margin-top: 20px; padding: 16px; border-radius: var(--r-l,10px);
  background: var(--el-fill-color-light);
}
.preview-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.preview-title { margin-bottom: 8px; color: var(--text-primary); font-size: 14px; }
.preview-compare-btn {
  margin-bottom: 8px; padding: 4px 12px;
  border-radius: var(--r-pill,999px);
  border: 1px solid var(--el-border-color); background: transparent;
  color: var(--text-secondary); font-size: 12px; cursor: pointer;
  transition: color var(--dur-fast), border-color var(--dur-fast);
}
.preview-compare-btn:hover { color: var(--text-primary); border-color: var(--text-secondary); }
.preview-compare-btn:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
.preview-refs { display: flex; flex-wrap: wrap; gap: 8px; }
.preview-ref { display: flex; flex-direction: column; gap: 4px; width: 80px; }
/* 缩略图按钮：去掉按钮默认外观，尺寸完全由内部 img 决定（外观与拆前的裸图一致） */
.preview-ref-btn {
  display: block; width: 80px; height: 80px; padding: 0;
  border: 0; background: none; cursor: zoom-in;
}
.preview-ref-btn:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; border-radius: var(--r-m,8px); }
.preview-ref-caption {
  margin: 0; font-size: 12px; line-height: 1.5;
  color: var(--text-secondary); word-break: break-word;
}
.preview-ref-img {
  width: 80px; height: 80px; object-fit: cover; border-radius: var(--r-m,8px);
  border: 1px solid var(--border-color); background: var(--bg-page); display: block;
}
</style>
