<template>
  <!-- 加载掩护（B3 ③）：页面照常渲染，这里只画一条**真实进度线**——完成由
       document.fonts.ready 与 window load 两个真事件驱动，2.5s 超时强制收尾。
       ⛔ 不是遮罩层、不是假进度条：本组件 pointer-events:none，任何时候都不拦交互。 -->
  <div
    class="portal-progress"
    :class="{ 'portal-progress--done': done }"
    role="progressbar"
    :aria-label="$t('portal.progressLabel')"
    :aria-valuenow="Math.round(progress)"
    aria-valuemin="0"
    aria-valuemax="100"
    :aria-hidden="done ? 'true' : undefined"
  >
    <span class="portal-progress__bar" :style="{ transform: `scaleX(${progress / 100})` }"></span>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

/** 超时兜底：字体或 load 事件迟迟不到时强制完成，绝不让这条线挂在那里（卡面：2.5s 超时） */
const TIMEOUT_MS = 2500

const fontsDone = ref(false)
const loadDone = ref(false)
const done = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
let listeningLoad = false

/**
 * 进度值全部由两个真事件派生，没有任何 setInterval 假跑：
 * 起点 12%（DOM 已画出来）；字体就位 55%；load 完成 85%；两者齐 → 100%。
 */
const progress = computed(() => {
  if (done.value) return 100
  return (fontsDone.value ? 55 : 12) + (loadDone.value ? 30 : 0)
})

function finish(): void {
  if (done.value) return
  fontsDone.value = true
  loadDone.value = true
  done.value = true
  clearTimer()
}

function clearTimer(): void {
  if (timer !== undefined) {
    clearTimeout(timer)
    timer = undefined
  }
}

function maybeFinish(): void {
  if (fontsDone.value && loadDone.value) finish()
}

/** load 可能在本组件挂载前就已触发（SPA 路由切换进来），必须按 readyState 先判一次 */
function onLoad(): void {
  loadDone.value = true
  maybeFinish()
}

onMounted(() => {
  timer = setTimeout(finish, TIMEOUT_MS)

  // document.fonts 在部分环境（老浏览器 / happy-dom）不存在，缺失即视为字体已就位，不抛错
  const fonts = (document as Document & { fonts?: FontFaceSet }).fonts
  let ready: Promise<FontFaceSet> | undefined
  try {
    ready = fonts?.ready
  } catch {
    ready = undefined
  }
  if (ready && typeof ready.then === 'function') {
    ready.then(
      () => {
        fontsDone.value = true
        maybeFinish()
      },
      () => {
        // 字体加载失败不阻塞首屏：按就位处理
        fontsDone.value = true
        maybeFinish()
      }
    )
  } else {
    fontsDone.value = true
  }

  if (document.readyState === 'complete') {
    loadDone.value = true
  } else {
    listeningLoad = true
    window.addEventListener('load', onLoad, { once: true })
  }
  maybeFinish()
})

onBeforeUnmount(() => {
  clearTimer()
  if (listeningLoad) window.removeEventListener('load', onLoad)
})
</script>

<style scoped>
.portal-progress {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 2px;
  z-index: 8;
  /* 掩护线永远不拦点击：它不是遮罩 */
  pointer-events: none;
  background: rgba(255, 255, 255, 0.06);
  transition: opacity 0.32s ease;
}
.portal-progress--done {
  opacity: 0;
}
.portal-progress__bar {
  display: block;
  height: 100%;
  transform-origin: left center;
  transition: transform 0.36s cubic-bezier(0.22, 1, 0.36, 1);
  background: linear-gradient(90deg, var(--seal, #bc3a2b), var(--jade-lite, #54b3a8));
}
@media (prefers-reduced-motion: reduce) {
  .portal-progress,
  .portal-progress__bar {
    transition-duration: 0.01ms;
  }
}
</style>
