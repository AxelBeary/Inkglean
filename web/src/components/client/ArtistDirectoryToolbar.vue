<template>
  <!-- 工具栏：搜索框 + 状态筛选 chip。
       搜索的 300ms 防抖与输入法 composition 全在这里——
       composition 期间不对外发 apply，中文/日文输入法的候选条不会被 URL 写入打断。 -->
  <div class="toolbar">
    <form role="search" class="tb-search" @submit.prevent="applyNow(modelValue)">
      <label class="sr-only" :for="inputId">{{ $t('artists.searchLabel') }}</label>
      <input
        :id="inputId"
        ref="inputRef"
        :value="modelValue"
        type="search"
        class="tb-input"
        :placeholder="$t('artists.searchPlaceholder')"
        enterkeyhint="search"
        autocomplete="off"
        autocapitalize="off"
        autocorrect="off"
        spellcheck="false"
        @input="onInput"
        @compositionstart="onCompositionStart"
        @compositionend="onCompositionEnd"
      />
      <kbd v-if="!modelValue" class="tb-kbd" aria-hidden="true">/</kbd>
      <button
        v-else
        type="button"
        class="tb-clear"
        :aria-label="$t('artists.searchClear')"
        @click="clearSearch"
      >
        <span aria-hidden="true">×</span>
      </button>
    </form>

    <nav ref="chipsNavRef" class="tb-chips" :class="{ 'has-slider': sliderReady }" :aria-label="$t('artists.filterLabel')">
      <span
        v-show="sliderReady"
        class="tb-chip-slider"
        aria-hidden="true"
        :style="{ width: `${sliderW}px`, transform: `translate3d(${sliderX}px, 0, 0)` }"
      ></span>
      <button
        v-for="c in chips"
        :key="c.id"
        type="button"
        class="tb-chip"
        :class="{ 'tb-chip--on': c.active }"
        :aria-pressed="c.active ? 'true' : 'false'"
        @click="$emit('selectStatus', c.id)"
      >
        <span v-if="c.id !== 'all'" class="tb-dot" :class="`tb-dot--${c.id}`" aria-hidden="true"></span>
        <span>{{ c.label }}</span>
        <span class="tb-chip-n">{{ c.n }}</span>
      </button>
    </nav>
  </div>
</template>

<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import type { StatusChip } from './artist-directory.types'

const props = defineProps<{ modelValue: string; chips: StatusChip[] }>()
const emit = defineEmits<{
  (e: 'update:modelValue', v: string): void
  (e: 'apply', v: string): void
  (e: 'clear'): void
  (e: 'selectStatus', id: StatusChip['id']): void
}>()

/** 300ms 防抖：输入停下才写 URL，连打不会堆一串历史/请求 */
const DEBOUNCE_MS = 300

const inputRef = ref<HTMLInputElement | null>(null)
const chipsNavRef = ref<HTMLElement | null>(null)
const sliderX = ref(0)
const sliderW = ref(0)
const sliderReady = ref(false)
const inputId = 'artist-directory-search'

/** 仅读激活芯片实际渲染坐标（必须在 .has-slider 生效之后调用，避免首屏偏移 4~12px） */
function measureActiveChip(): void {
  const nav = chipsNavRef.value
  if (!nav) {
    sliderReady.value = false
    return
  }
  const active = nav.querySelector<HTMLButtonElement>('.tb-chip--on')
  const first = nav.querySelector<HTMLButtonElement>('.tb-chip')
  if (!active || !first || active.offsetWidth <= 0) {
    sliderReady.value = false
    return
  }
  const allBtns = Array.from(nav.querySelectorAll<HTMLButtonElement>('.tb-chip'))
  const wrapped = allBtns.some((b) => Math.abs(b.offsetTop - first.offsetTop) > 4)
  if (wrapped) {
    sliderReady.value = false
    return
  }
  sliderX.value = active.offsetLeft
  sliderW.value = active.offsetWidth
}

/** 测量激活芯片位置，仅当芯片未换行（单行轨道）时启用水银滑动指示条 */
function syncSlider(): void {
  const nav = chipsNavRef.value
  if (!nav) {
    sliderReady.value = false
    return
  }
  const active = nav.querySelector<HTMLButtonElement>('.tb-chip--on')
  const first = nav.querySelector<HTMLButtonElement>('.tb-chip')
  if (!active || !first || active.offsetWidth <= 0) {
    sliderReady.value = false
    return
  }
  const allBtns = Array.from(nav.querySelectorAll<HTMLButtonElement>('.tb-chip'))
  const wrapped = allBtns.some((b) => Math.abs(b.offsetTop - first.offsetTop) > 4)
  if (wrapped) {
    sliderReady.value = false
    return
  }
  if (!sliderReady.value) {
    sliderReady.value = true
    void nextTick(measureActiveChip)
    return
  }
  sliderX.value = active.offsetLeft
  sliderW.value = active.offsetWidth
}

watch(
  () => props.chips.map((c) => `${c.id}:${c.label}:${c.active}:${c.n}`).join('|'),
  () => { void nextTick(syncSlider) }
)
/** 输入法拼写中：此时绝不写 URL */
let composing = false
let timer: number | undefined

function onInput(e: Event): void {
  const v = (e.target as HTMLInputElement | null)?.value ?? ''
  emit('update:modelValue', v)
  // 拼写中只更新本地回显，不排程（compositionend 时才排）
  if (composing) return
  schedule(v)
}

function schedule(v: string): void {
  window.clearTimeout(timer)
  timer = window.setTimeout(() => {
    if (composing) return
    emit('apply', v)
  }, DEBOUNCE_MS)
}

/**
 * 立即 apply。**必须显式传值**：compositionend 里刚 emit 的 update:modelValue
 * 要等父组件下一次渲染才会回流到 props，直接读 props.modelValue 会拿到上屏前的旧值。
 */
function applyNow(value: string): void {
  window.clearTimeout(timer)
  emit('apply', value)
}

function onCompositionStart(): void {
  composing = true
  window.clearTimeout(timer)
}

function onCompositionEnd(e: CompositionEvent): void {
  composing = false
  const v = (e.target as HTMLInputElement | null)?.value ?? props.modelValue
  emit('update:modelValue', v)
  applyNow(v)
}

function clearSearch(): void {
  window.clearTimeout(timer)
  emit('update:modelValue', '')
  emit('clear')
  inputRef.value?.focus()
}

/** 「/」聚焦搜索：焦点在输入框/文本域/可编辑区时、带修饰键时不抢 */
function onSlash(e: KeyboardEvent): void {
  if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return
  const el = e.target as HTMLElement | null
  const tag = el?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || el?.isContentEditable) return
  e.preventDefault()
  inputRef.value?.focus()
}

let chipsResizeObserver: ResizeObserver | null = null
let unmounted = false

onMounted(() => {
  document.addEventListener('keydown', onSlash)
  window.addEventListener('resize', syncSlider)
  if (typeof ResizeObserver !== 'undefined' && chipsNavRef.value) {
    chipsResizeObserver = new ResizeObserver(() => {
      if (!unmounted) syncSlider()
    })
    chipsResizeObserver.observe(chipsNavRef.value)
  }
  void document.fonts?.ready?.then(() => {
    if (!unmounted) syncSlider()
  })
  void nextTick(syncSlider)
})
onUnmounted(() => {
  unmounted = true
  chipsResizeObserver?.disconnect()
  chipsResizeObserver = null
  document.removeEventListener('keydown', onSlash)
  window.removeEventListener('resize', syncSlider)
  window.clearTimeout(timer)
})
</script>

<style scoped>
.toolbar { margin-top: var(--sp-5); }
.tb-search { position: relative; display: flex; align-items: center; }
.tb-input {
  width: 100%;
  min-height: 44px;
  padding: 0 44px 0 var(--sp-4);
  border: 1px solid var(--portal-line);
  border-radius: var(--portal-r-pill);
  background: var(--portal-surface);
  color: var(--portal-text);
  font-family: inherit;
  /* 16px：iOS 上小于 16px 会在聚焦时自动放大整页 */
  font-size: 16px;
  outline: none;
  appearance: none;
  -webkit-appearance: none;
  transition: border-color var(--dur-fast) var(--ease-out);
}
.tb-input::-webkit-search-cancel-button { display: none; }
.tb-input:focus { border-color: var(--portal-text); }
.tb-kbd,
.tb-clear {
  position: absolute;
  right: var(--sp-2);
  top: 50%;
  transform: translateY(-50%);
}
.tb-kbd {
  display: grid;
  place-items: center;
  min-width: 24px;
  height: 24px;
  border: 1px solid var(--portal-line);
  border-radius: var(--portal-r-ctl);
  font-size: 11px;
  color: var(--portal-text-dim);
  pointer-events: none;
}
.tb-clear {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 0;
  background: transparent;
  color: var(--portal-text-dim);
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
}
.tb-clear:hover { color: var(--portal-text); }
/* 375 宽实测：搜索框独占一行，chip 自动换行，不横向挤压；桌面 ≥860px 收敛为单行水银滑轨 */
.tb-chips {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-2);
  margin-top: var(--sp-3);
}
.tb-chips.has-slider {
  padding: 4px;
  border-radius: var(--portal-r-pill);
  background: var(--bg-inset);
  border: 1px solid var(--portal-line);
  gap: 4px;
}
.tb-chip-slider {
  position: absolute;
  top: 4px;
  bottom: 4px;
  left: 0;
  border-radius: var(--portal-r-pill);
  background: var(--portal-text);
  transition: transform 0.34s var(--ease-out), width 0.34s var(--ease-out);
  will-change: transform, width;
  pointer-events: none;
  z-index: 1;
}
@media (min-width: 860px) {
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-3);
  }
  .tb-search {
    flex: 1 1 220px;
    min-width: 220px;
  }
  .tb-chips {
    flex: 0 0 auto;
    flex-wrap: nowrap;
    margin-top: 0;
  }
}
.tb-chip {
  position: relative;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 var(--sp-4);
  border: 1px solid var(--portal-line);
  border-radius: var(--portal-r-pill);
  background: var(--portal-surface);
  color: var(--portal-text-dim);
  font-family: inherit;
  font-size: var(--fs-body);
  font-weight: 600;
  cursor: pointer;
  transition: border-color var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out), background-color var(--dur-fast);
}
.tb-chips.has-slider .tb-chip {
  min-height: 36px;
  border-color: transparent;
  background: transparent;
}
.tb-chip:not(.tb-chip--on):hover { border-color: var(--portal-text); color: var(--portal-text); }
.tb-chips.has-slider .tb-chip:hover { border-color: transparent; }
.tb-chip--on {
  border-color: var(--portal-text);
  background: var(--portal-text);
  color: var(--portal-surface);
}
.tb-chips.has-slider .tb-chip--on {
  border-color: transparent;
  background: transparent;
  color: var(--portal-surface);
}
@media (prefers-reduced-motion: reduce) {
  .tb-chip-slider { transition-duration: 0.01ms; }
}
.tb-chip-n { font-size: var(--fs-aux); font-variant-numeric: tabular-nums; opacity: 0.72; }
.tb-dot { width: 7px; height: 7px; border-radius: 50%; flex: 0 0 auto; }
.tb-dot--open { background: var(--portal-st-open); }
.tb-dot--full { background: var(--portal-st-full); }
.tb-dot--break { background: var(--portal-st-break); }
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}
</style>
