<template>
  <!-- 画师「悄悄话」（B7）：仪表盘顶部**一行斜体小字**。
       口径 = 「每日打招呼」，不是通知中心（v3 原型 exposure.ts:73-113 的拍板）：
         - 一天最多一句（后端 quiet_note_day 把关，前端不管节流）；
         - 昨天没人看到就一个字都不说 —— note 为 null 时**整块不渲染**（不是渲染空行）；
         - 1.2s 后淡入（先让页面稳下来，别一进来就抢视线）；
         - 点「知道了」收起；刷新当天不再出现（名额已被后端写掉）；
         - 不弹窗、不闪烁、不占位（v-if 而非 v-show，不参与布局计算）。 -->
  <p v-if="visible" class="quiet-note" :class="{ 'is-in': shown }">
    <span class="qn-text">{{ note }}</span>
    <button class="qn-dismiss" type="button" @click="dismiss">{{ t('dashboard.quietNoteDismiss') }}</button>
  </p>
</template>

<script setup lang="ts">
import { ref, computed, watch, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { exposureApi } from '../../../api/index'

const { t } = useI18n()

/** 当前画师的 slug（由 Dashboard 从 store.profile 传入，避免本组件再拉一次 profile） */
const props = defineProps<{ slug: string }>()

/** 淡入延迟：1.2s（卡面「1.2s 后淡入」——先让仪表盘各板块入场动画走完） */
const FADE_IN_DELAY_MS = 1200

/** 后端给的那句话；null/空 = 今天不打扰 */
const note = ref<string | null>(null)
/** 用户点了「知道了」 */
const dismissed = ref(false)
/** 1.2s 到点后置 true，触发 CSS 淡入 */
const shown = ref(false)

const visible = computed(() => !!note.value && !dismissed.value)

let timer: ReturnType<typeof setTimeout> | null = null

/**
 * 取悄悄话。**必须 watch 而不是 onMounted**：
 * Dashboard 先渲染板块、store.profile 由 fetchProfile 异步落地，onMounted 那一刻
 * slug 还是空串——浏览器实测（真 Chromium）抓到过：早退之后再也不重试，悄悄话永远不出现。
 * watch + immediate:true 保证 profile 到达时立刻补一次。
 */
let requested = false

watch(() => props.slug, async (slug) => {
  // 没有 slug（profile 还没到）就先等着；已经请求过就不再请求（一次挂载只问一次）
  if (!slug || requested) return
  requested = true
  try {
    const { note: text } = await exposureApi.quietNote(slug)
    note.value = text && text.trim() ? text : null
  } catch {
    // 悄悄话是彩蛋，不是功能：任何失败都静默（没内容就等于不说）
    note.value = null
  }
  // 没内容就什么都不做——连 1.2s 定时器都不挂（不占位、不闪、不留空行）
  if (!note.value) return
  timer = setTimeout(() => { shown.value = true }, FADE_IN_DELAY_MS)
}, { immediate: true })

onUnmounted(() => {
  if (timer) clearTimeout(timer)
})

function dismiss(): void {
  dismissed.value = true
}
</script>

<style scoped>
/* 一行斜体小字：不抢板块的视觉重量，读起来像便签不像告警 */
.quiet-note {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin: 0 0 4px;
  padding: 0 2px;
  font-size: calc(var(--font-scale, 1) * 13px);
  font-style: italic;
  line-height: 1.7;
  color: var(--ink3);
  /* 初始不可见，1.2s 后由 .is-in 淡入；不用 v-show 是为了不参与布局 */
  opacity: 0;
  transition: opacity var(--dur-slow) var(--ease-out);
}
.quiet-note.is-in { opacity: 1; }

.qn-text { flex: 1; min-width: 0; }

/* 「知道了」：极轻的纯文字按钮，hover 才出下划线——彩蛋不该有控件感 */
.qn-dismiss {
  flex: none;
  font: inherit;
  font-size: calc(var(--font-scale, 1) * 12px);
  font-style: normal;
  color: var(--ink4);
  background: none;
  border: none;
  padding: 0;
  cursor: pointer;
  transition: color var(--dur-fast) var(--ease-out);
}
.qn-dismiss:hover { color: var(--hq); text-decoration: underline; }
.qn-dismiss:focus-visible { outline: 2px solid var(--hq); outline-offset: 2px; border-radius: 2px; }

@media (prefers-reduced-motion: reduce) {
  .quiet-note { transition: none; }
  .quiet-note:not(.is-in) { opacity: 0; }
  .quiet-note.is-in { opacity: 1; }
}
</style>