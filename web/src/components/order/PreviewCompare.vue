<!--
  D2：过程稿双版对比（≥2 张时出现；客户查单卡与画师端 PreviewPanel 共用同一组件）

  两种模式（同一对版本，切模式不丢选择）：
  - 卷帘 split：左 A 右 B，分割线可拖动（指针拖动 + 下方 range 键盘方向键），B 层按 clip-path 实时裁剪；
  - 透明度 fade：上下叠放，滑杆调上层 B 的不透明度。

  默认选「最新两版」（口径见 previewModel.sortPreviews：时间倒序、同刻按 id 倒序）。
  比例计算全部走纯函数 clampSplitPct（previewModel.ts），单测覆盖 0/负数/100/超界/非数字。
-->
<template>
  <section v-if="options.length >= 2" class="cmp" :aria-label="t('preview.compareEntry')">
    <div class="cmp-bar">
      <div class="cmp-selects">
        <label class="cmp-field">
          <span class="cmp-field-label">{{ t('preview.compareSelectA') }}</span>
          <select v-model.number="aIndex" class="cmp-select" :aria-label="t('preview.compareSelectA')" @change="onPickA">
            <option v-for="(row, i) in options" :key="row.id" :value="i">{{ optionLabel(row, i) }}</option>
          </select>
        </label>
        <label class="cmp-field">
          <span class="cmp-field-label">{{ t('preview.compareSelectB') }}</span>
          <select v-model.number="bIndex" class="cmp-select" :aria-label="t('preview.compareSelectB')" @change="onPickB">
            <option v-for="(row, i) in options" :key="row.id" :value="i">{{ optionLabel(row, i) }}</option>
          </select>
        </label>
      </div>
      <div class="cmp-modes" role="group" :aria-label="t('preview.compareEntry')">
        <button type="button" class="cmp-mode" :class="{ 'is-active': mode === 'split' }" :aria-pressed="mode === 'split'" @click="mode = 'split'">{{ t('preview.compareSplit') }}</button>
        <button type="button" class="cmp-mode" :class="{ 'is-active': mode === 'fade' }" :aria-pressed="mode === 'fade'" @click="mode = 'fade'">{{ t('preview.compareFade') }}</button>
      </div>
    </div>

    <div v-if="layerA && layerB" ref="stageRef" class="cmp-stage" @pointerdown="onStagePointerDown">
      <img class="cmp-img" :src="layerA.url" :alt="altFor(layerA)" draggable="false" @error="onImgError" />
      <img
        v-if="mode === 'split'" class="cmp-img cmp-img--top" :src="layerB.url"
        :style="clipStyle" :alt="altFor(layerB)" draggable="false" @error="onImgError"
      />
      <img
        v-else class="cmp-img cmp-img--top" :src="layerB.url"
        :style="fadeStyle" :alt="altFor(layerB)" draggable="false" @error="onImgError"
      />
      <div v-if="mode === 'split'" class="cmp-divider" :style="dividerStyle" aria-hidden="true">
        <span class="cmp-divider-grip"></span>
      </div>
      <span class="cmp-tag cmp-tag--a">{{ t('preview.compareVersion', { n: aIndex + 1 }) }}</span>
      <span class="cmp-tag cmp-tag--b">{{ t('preview.compareVersion', { n: bIndex + 1 }) }}</span>
    </div>

    <div v-if="mode === 'split'" class="cmp-ctl">
      <input
        class="cmp-slider" type="range" min="0" max="100" step="1"
        :value="split" :aria-label="t('preview.compareHint')" :aria-valuetext="splitValueText"
        @input="onSplitInput"
      />
      <span class="cmp-ctl-value">{{ Math.round(split) }}%</span>
    </div>

    <div v-else class="cmp-ctl">
      <label class="cmp-field-label" for="cmp-opacity">{{ t('preview.compareOpacity') }}</label>
      <input
        id="cmp-opacity" class="cmp-slider" type="range" min="0" max="100" step="1"
        :value="fadePct" :aria-label="t('preview.compareOpacity')" @input="onFadeInput"
      />
      <span class="cmp-ctl-value">{{ Math.round(fadePct) }}%</span>
    </div>

    <p class="cmp-hint">{{ t('preview.compareHint') }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { clampSplitPct, failingImageSrc, sortPreviews, type PreviewRowLike } from './previewModel'

const props = defineProps<{
  /** 过程稿行（顺序不限，本组件按 previewModel.sortPreviews 统一口径自己排） */
  previews: PreviewRowLike[]
}>()

const emit = defineEmits<{
  (e: 'image-error', src: string): void
}>()

const { t } = useI18n()

/** 展示序 = 排序口径（最新在前） */
const options = computed(() => sortPreviews(props.previews))
/** 默认最新两版：A = 最新，B = 次新 */
const aIndex = ref(0)
const bIndex = ref(1)
const mode = ref<'split' | 'fade'>('split')
/** 卷帘：左侧 A 的可见宽度百分比（右侧 B = 100 - split） */
const split = ref(50)
/** 透明度：上层 B 的不透明度百分比 */
const fadePct = ref(50)

const layerA = computed<PreviewRowLike | null>(() => options.value[aIndex.value] ?? null)
const layerB = computed<PreviewRowLike | null>(() => options.value[bIndex.value] ?? null)
const clipStyle = computed(() => ({ clipPath: `inset(0 0 0 ${split.value}%)` }))
const fadeStyle = computed(() => ({ opacity: String(fadePct.value / 100) }))
const dividerStyle = computed(() => ({ left: `${split.value}%` }))
const splitValueText = computed(() => `${Math.round(split.value)}%`)

/** 行标签：有备注用备注，没备注用「第 N 版」 */
function optionLabel(row: PreviewRowLike, index: number): string {
  return row.caption || t('preview.compareVersion', { n: index + 1 })
}

function altFor(row: PreviewRowLike): string {
  return row.caption || t('preview.alt')
}

/** 列表变化（上传/删除/续签换图）时保持当前两版选择，失效的索引钳制回合法区间 */
watch(() => options.value.map(row => row.id).join(','), () => {
  const last = options.value.length - 1
  if (aIndex.value > last) aIndex.value = Math.max(0, last)
  if (bIndex.value > last) bIndex.value = Math.max(0, last)
  if (options.value.length >= 2 && aIndex.value === bIndex.value) {
    bIndex.value = (aIndex.value + 1) % options.value.length
  }
})

/** A/B 选到同一版时把另一边推到相邻版，避免自己跟自己比（"任意两版"仍成立） */
function onPickA() {
  if (options.value.length >= 2 && aIndex.value === bIndex.value) {
    bIndex.value = (aIndex.value + 1) % options.value.length
  }
}

function onPickB() {
  if (options.value.length >= 2 && bIndex.value === aIndex.value) {
    aIndex.value = (bIndex.value + 1) % options.value.length
  }
}

function onSplitInput(event: Event) {
  split.value = clampSplitPct((event.target as HTMLInputElement).value)
}

function onFadeInput(event: Event) {
  fadePct.value = clampSplitPct((event.target as HTMLInputElement).value)
}

/* ─── 分割线指针拖动（鼠标/触屏同一套：pointerdown 落在舞台上即跟手） ─── */
const stageRef = ref<HTMLElement | null>(null)
let dragging = false

function pctFromClientX(clientX: number): number {
  const rect = stageRef.value?.getBoundingClientRect()
  if (!rect || !rect.width) return split.value
  return clampSplitPct(((clientX - rect.left) / rect.width) * 100)
}

function onPointerMove(event: PointerEvent) {
  if (!dragging) return
  split.value = pctFromClientX(event.clientX)
}

function stopDrag() {
  dragging = false
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', stopDrag)
  window.removeEventListener('pointercancel', stopDrag)
}

function onStagePointerDown(event: PointerEvent) {
  if (mode.value !== 'split') return
  // 只跟主指针；拖动画线期间禁止页面顺带滚动
  if (event.button !== 0) return
  dragging = true
  split.value = pctFromClientX(event.clientX)
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', stopDrag)
  window.addEventListener('pointercancel', stopDrag)
  event.preventDefault()
}

onUnmounted(stopDrag)

function onImgError(event: Event) {
  const src = failingImageSrc(event)
  if (src) emit('image-error', src)
}
</script>

<style scoped>
/* 容器：不设固定宽度，父级卡片决定；min-width:0 保证 375px 下 select 不撑破 */
.cmp { display: flex; flex-direction: column; gap: 8px; min-width: 0; margin-top: 12px; }
.cmp-bar {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
  gap: 8px 12px; min-width: 0;
}
.cmp-selects { display: flex; flex-wrap: wrap; gap: 8px 12px; min-width: 0; flex: 1 1 240px; }
.cmp-field { display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1 1 120px; }
.cmp-field-label { font-size: calc(12px * var(--font-scale, 1)); color: var(--ink2, var(--text-secondary)); white-space: nowrap; }
.cmp-select {
  flex: 1 1 auto; min-width: 0; max-width: 100%; padding: 4px 8px;
  border-radius: var(--r-s,var(--el-border-radius-small));
  border: 1px solid var(--line, var(--border-color));
  background: var(--paper2, var(--el-fill-color-light)); color: var(--ink, var(--text-primary));
  font-size: calc(13px * var(--font-scale, 1));
}
.cmp-select:focus-visible { outline: 2px solid var(--hq, var(--el-color-primary)); outline-offset: 2px; }
.cmp-modes { display: flex; gap: 4px; flex: 0 0 auto; }
.cmp-mode {
  padding: 4px 12px; border-radius: var(--r-pill,999px);
  border: 1px solid var(--line, var(--border-color));
  background: transparent; color: var(--ink2, var(--text-secondary));
  font-size: calc(12px * var(--font-scale, 1)); cursor: pointer;
}
.cmp-mode.is-active {
  border-color: var(--hq, var(--el-color-primary));
  background: var(--hq-t, var(--el-color-primary-light-9));
  color: var(--hq, var(--el-color-primary));
}
.cmp-mode:focus-visible { outline: 2px solid var(--hq, var(--el-color-primary)); outline-offset: 2px; }

/* 舞台：固定 4:3 画框 + contain，两个版本比例不同也不会把布局顶跳 */
.cmp-stage {
  position: relative; width: 100%; aspect-ratio: 4 / 3; max-height: 60vh;
  overflow: hidden; border-radius: var(--r-m,var(--el-border-radius-base));
  background: var(--paper2, var(--el-fill-color-light));
  /* pan-y：竖划留给页面滚动（触屏不被对比区吞掉），横划交给分割线拖动 */
  touch-action: pan-y; user-select: none; cursor: col-resize;
}
.cmp-img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
.cmp-img--top { pointer-events: none; }
.cmp-divider {
  position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px;
  background: rgba(255, 255, 255, .9); pointer-events: none;
}
.cmp-divider-grip {
  position: absolute; top: 50%; left: 50%; width: 24px; height: 24px; margin: -12px 0 0 -12px;
  border-radius: 50%; background: #fff;
  border: 2px solid var(--hq, var(--el-color-primary));
  box-shadow: 0 1px 4px rgba(0, 0, 0, .35);
}
.cmp-tag {
  position: absolute; top: 8px; padding: 4px 8px; border-radius: var(--r-pill,999px);
  background: rgba(0, 0, 0, .5); color: #fff;
  font-size: calc(12px * var(--font-scale, 1)); pointer-events: none;
}
.cmp-tag--a { left: 8px; }
.cmp-tag--b { right: 8px; }

/* 滑杆行：range 原生键盘可达（方向键 ±1），触屏原生可拖 */
.cmp-ctl { display: flex; align-items: center; gap: 8px; min-width: 0; }
.cmp-slider {
  flex: 1 1 auto; min-width: 0; height: 24px; margin: 0;
  accent-color: var(--hq, var(--el-color-primary));
}
.cmp-slider:focus-visible { outline: 2px solid var(--hq, var(--el-color-primary)); outline-offset: 2px; }
.cmp-ctl-value { font-variant-numeric: tabular-nums; font-size: calc(12px * var(--font-scale, 1)); color: var(--ink2, var(--text-secondary)); }
.cmp-hint { margin: 0; font-size: calc(12px * var(--font-scale, 1)); color: var(--ink3, var(--text-secondary)); }
</style>
