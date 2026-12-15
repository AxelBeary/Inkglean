<template>
  <!-- ═══════════════════════════════════════════════════════════════
       门户首屏 · 方案 A 纸墨工坊 × 现代多元画廊（三层动效分层）
       Layer 0（绝对锚定，0px 位移）：Logo / 朱砂印 / 徽章 / 页脚 / 往下看 / 按钮
       Layer 1（纯 GPU translate3d / opacity）：倾斜宣纸面 / 四色流光 / 4 张画风切片
       Layer 2（展示字微呼吸 + 手机分气质入场与按压反馈）
       ═══════════════════════════════════════════════════════════════ -->
  <section
    ref="rootEl"
    class="portal-split"
    :class="{ 'is-mobile-enter': mobileEnter }"
    :data-mem="memorized ?? undefined"
    :data-active="activeSide ?? undefined"
    :data-hover="hovered ?? undefined"
    :data-cta="ctaFocus ?? undefined"
    role="group"
    :aria-label="$t('portal.splitLabel')"
    tabindex="0"
    @keydown="onKeydown"
    @pointerdown="onStagePointerDown"
    @pointermove="onStagePointerMove"
    @mouseleave="onStageLeave"
  >
    <!-- Layer 1：现代多元底幕 + 画风切片卡 + 倾斜宣纸面 + 案头手账笺（已拆子组件保瘦身） -->
    <PortalSplitBackdrop :cards="cards" @open="emit('open', $event)" />

    <!-- 两侧固定 50/50 交互热区与内容层（热区不随接缝移动，彻底杜绝中缝抽搐） -->
    <div class="pane-layer">
      <div
        class="pane pane-left"
        @click="onPaneClick('artist', $event)"
        @mouseenter="onPaneEnter('artist', $event)"
        @mouseleave="onPaneLeave($event)"
        @pointerover="onPointerOver('artist', $event)"
        @pointerout="onPointerOut($event)"
      >
        <div class="pane-inner"><slot name="artist" /></div>
      </div>

      <div
        class="pane pane-right"
        @click="onPaneClick('client', $event)"
        @mouseenter="onPaneEnter('client', $event)"
        @mouseleave="onPaneLeave($event)"
        @pointerover="onPointerOver('client', $event)"
        @pointerout="onPointerOut($event)"
      >
        <div class="pane-inner"><slot name="client" /></div>
      </div>
    </div>

    <div v-if="$slots.preferences" class="portal-preferences">
      <slot name="preferences" />
    </div>
    <PortalSeamHint />
    <PortalProgress />
  </section>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { safeGetItem, safeSetItem } from '../../utils/storage'
import PortalSeamHint from './PortalSeamHint.vue'
import PortalProgress from './PortalProgress.vue'
import PortalSplitBackdrop from './PortalSplitBackdrop.vue'
import { PORTAL_MEMORY_KEY, type PortalHeroCard, type PortalSide } from './types'

withDefaults(defineProps<{
  /** 右栏画师卡的数据（有代表作的展示位画师）；缺省/为空时右栏全是装饰渐变卡 */
  cards?: PortalHeroCard[]
}>(), { cards: () => [] })

const emit = defineEmits<{
  (e: 'enter', side: PortalSide): void
  (e: 'open', subdomain: string): void
}>()

const rootEl = ref<HTMLElement | null>(null)
const memorized = ref<PortalSide | null>(null)
const activeSide = ref<PortalSide | null>(null)
const hovered = ref<PortalSide | null>(null)
const ctaFocus = ref<PortalSide | null>(null)
const mobileEnter = ref(false)
let canHover = false
let pointerRaf = 0
let pendingClientX: number | null = null
let lastPointerType = 'mouse'

/** 中缝均衡平分缓冲区（42%~58%）：鼠标停在屏幕中间时回到 50/50 均衡平分态，彻底杜绝中缝拉扯 */
const CENTER_ZONE_MIN = 0.42
const CENTER_ZONE_MAX = 0.58

function readMemory(): PortalSide | null {
  const saved = safeGetItem(PORTAL_MEMORY_KEY)
  return saved === 'artist' || saved === 'client' ? saved : null
}

let hoverMql: MediaQueryList | null = null

function updatePortraitMobile(): void {
  mobileEnter.value =
    window.innerWidth <= 820 && window.innerHeight >= window.innerWidth
}

function onHoverMediaChange(e: MediaQueryListEvent): void {
  canHover = e.matches
  if (!canHover) {
    hovered.value = null
    ctaFocus.value = null
  }
}

onMounted(() => {
  memorized.value = readMemory()
  // A07-03: 动态响应 (hover: hover) 能力变化（如二合一设备插拔外接键鼠）与视口旋屏/缩放
  hoverMql = window.matchMedia?.('(hover: hover)') ?? null
  canHover = hoverMql?.matches ?? false
  if (hoverMql) {
    if (typeof hoverMql.addEventListener === 'function') {
      hoverMql.addEventListener('change', onHoverMediaChange)
    } else if (typeof hoverMql.addListener === 'function') {
      hoverMql.addListener(onHoverMediaChange)
    }
  }
  updatePortraitMobile()
  window.addEventListener('resize', updatePortraitMobile, { passive: true })
})

onUnmounted(() => {
  if (pointerRaf) window.cancelAnimationFrame(pointerRaf)
  if (hoverMql) {
    if (typeof hoverMql.removeEventListener === 'function') {
      hoverMql.removeEventListener('change', onHoverMediaChange)
    } else if (typeof hoverMql.removeListener === 'function') {
      hoverMql.removeListener(onHoverMediaChange)
    }
    hoverMql = null
  }
  window.removeEventListener('resize', updatePortraitMobile)
})

function resolveHoverByX(clientX: number): PortalSide | null {
  const el = rootEl.value
  if (!el) return null
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0) return null
  const ratio = (clientX - rect.left) / rect.width
  if (ratio < CENTER_ZONE_MIN) return 'artist'
  if (ratio > CENTER_ZONE_MAX) return 'client'
  return null
}

function onStagePointerDown(event: PointerEvent): void {
  lastPointerType = event.pointerType || 'mouse'
  if (lastPointerType === 'touch') {
    hovered.value = null
    ctaFocus.value = null
  }
}

function onPaneEnter(side: PortalSide, event?: MouseEvent): void {
  if (!canHover || lastPointerType === 'touch') return
  const el = rootEl.value
  const rect = el?.getBoundingClientRect()
  if (event && rect && rect.width > 0 && event.clientX > 0) {
    hovered.value = resolveHoverByX(event.clientX)
    return
  }
  hovered.value = side
}

function onPaneLeave(event?: MouseEvent): void {
  const related = event?.relatedTarget as Node | null | undefined
  if (related && rootEl.value?.contains(related)) return
  hovered.value = null
  ctaFocus.value = null
}

function onStagePointerMove(event: PointerEvent): void {
  lastPointerType = event.pointerType || 'mouse'
  if (!canHover || lastPointerType === 'touch') return
  const el = rootEl.value
  if (!el) return
  pendingClientX = event.clientX
  if (pointerRaf) return
  const id = window.requestAnimationFrame(() => {
    pointerRaf = 0
    const cx = pendingClientX
    pendingClientX = null
    if (cx === null) return
    hovered.value = resolveHoverByX(cx)
  })
  if (pendingClientX !== null) pointerRaf = id
}

function onStageLeave(): void {
  if (pointerRaf) {
    window.cancelAnimationFrame(pointerRaf)
    pointerRaf = 0
  }
  pendingClientX = null
  hovered.value = null
  ctaFocus.value = null
}

function onPointerOver(side: PortalSide, event: PointerEvent): void {
  if (!canHover || event.pointerType === 'touch' || lastPointerType === 'touch') return
  const target = event.target as HTMLElement | null
  if (target?.closest('.btn-ink, .btn-glow')) {
    ctaFocus.value = side
  }
}

function onPointerOut(event: PointerEvent): void {
  const target = event.target as HTMLElement | null
  if (target?.closest('.btn-ink, .btn-glow')) {
    const related = event.relatedTarget as HTMLElement | null
    if (!related?.closest('.btn-ink, .btn-glow')) {
      ctaFocus.value = null
    }
  }
}

function remember(side: PortalSide): void {
  memorized.value = side
  safeSetItem(PORTAL_MEMORY_KEY, side)
}

function enter(side: PortalSide): void {
  remember(side)
  emit('enter', side)
}

function onPaneClick(side: PortalSide, event: MouseEvent): void {
  const target = event.target as HTMLElement | null
  if (target?.closest('a, button, input, select, textarea')) return
  enter(side)
}

function onKeydown(event: KeyboardEvent): void {
  if (event.target !== rootEl.value) return
  if (event.key === 'ArrowLeft') {
    activeSide.value = 'artist'
    event.preventDefault()
  } else if (event.key === 'ArrowRight') {
    activeSide.value = 'client'
    event.preventDefault()
  } else if (event.key === 'Enter' || event.key === ' ') {
    if (!activeSide.value) return
    event.preventDefault()
    enter(activeSide.value)
  }
}

defineExpose({ enter, memorized, activeSide, hovered })
</script>

<style>
@property --seam {
  syntax: '<length-percentage>';
  inherits: true;
  initial-value: 50%;
}
</style>

<style scoped>
.portal-split {
  /* 纸侧（亮：暖宣纸工坊） */
  --pt-paper: var(--paper, #faf6ee);
  --pt-paper2: var(--paper2, #f1e9db);
  --pt-ink: var(--ink, #26211d);
  --pt-ink-soft: var(--ink-soft, #675d52);
  --pt-line: var(--line, #e4d8c5);
  --pt-seal: var(--seal, #bc3a2b);
  --pt-seal-soft: var(--seal-soft, rgba(188, 58, 43, 0.08));
  /* 墨侧（恒暗：深邃现代多元画廊） */
  --pt-night: #131621;
  --pt-night2: #0a0c13;
  --pt-jade: var(--jade, #356b69);
  --pt-jade-lite: #5fd1c4;
  --pt-on-night: var(--on-night, #f6f4ef);
  --pt-on-night-dim: #b4b9c8;
  --pt-ease: cubic-bezier(0.22, 1, 0.36, 1);
  --pt-dur: 0.54s; /* 复位略缓，进入干脆 0.42s */

  /* 矮屏接缝的移动限制在两栏内边距之间。宽屏由底幕的 --pt-shift 驱动。 */
  --pt-seam-mem-artist: calc(50% + 4px);
  --pt-seam-mem-client: calc(50% - 4px);
  --pt-seam-focus-artist: calc(50% + 8px);
  --pt-seam-focus-client: calc(50% - 8px);
  --pt-shift: 0vw;

  position: relative;
  min-height: 100svh;
  overflow: hidden;
  isolation: isolate;
  background: var(--pt-night2);
  --seam: 50%;
  transition: --seam 0.42s var(--pt-ease);
}

.portal-split[data-mem='artist'] {
  --seam: var(--pt-seam-mem-artist);
  --pt-shift: 5vw;
}
.portal-split[data-mem='client'] {
  --seam: var(--pt-seam-mem-client);
  --pt-shift: -5vw;
}
.portal-split[data-active='artist'] {
  --seam: var(--pt-seam-focus-artist);
  --pt-shift: 10vw;
  --pt-dur: 0.42s;
}
.portal-split[data-active='client'] {
  --seam: var(--pt-seam-focus-client);
  --pt-shift: -10vw;
  --pt-dur: 0.42s;
}
@media (hover: hover) {
  .portal-split[data-hover='artist'] {
    --seam: var(--pt-seam-focus-artist);
    --pt-shift: 10vw;
    --pt-dur: 0.42s;
  }
  .portal-split[data-hover='client'] {
    --seam: var(--pt-seam-focus-client);
    --pt-shift: -10vw;
    --pt-dur: 0.42s;
  }
}
.portal-split:focus-visible {
  outline: 3px solid var(--pt-seal);
  outline-offset: -3px;
}

/* ─── Layer 1 状态驱动联动（底幕/卡片本体拆驻 PortalSplitBackdrop） ─── */
.portal-split[data-hover='client'] :deep(.bg-modern__aurora),
.portal-split[data-active='client'] :deep(.bg-modern__aurora) {
  transform: translate3d(-1.4vw, -0.6vh, 0) scale(1.06);
  opacity: 1;
}
.portal-split[data-hover='artist'] :deep(.bg-modern__aurora),
.portal-split[data-active='artist'] :deep(.bg-modern__aurora) {
  transform: translate3d(1.2vw, 0, 0) scale(0.97);
  opacity: 0.52;
}
.portal-split[data-cta='client'] :deep(.bg-modern__aurora) {
  transform: translate3d(-1.8vw, -0.8vh, 0) scale(1.09);
  opacity: 1;
}
.portal-split[data-hover='artist'] :deep(.sc-1), .portal-split[data-active='artist'] :deep(.sc-1) { opacity: 0.36; transform: translate3d(10px, 4px, 0) rotate(6deg) scale(0.96); }
.portal-split[data-hover='artist'] :deep(.sc-2), .portal-split[data-active='artist'] :deep(.sc-2) { opacity: 0.28; transform: translate3d(12px, 4px, 0) rotate(-7deg) scale(0.95); }
.portal-split[data-hover='artist'] :deep(.sc-3), .portal-split[data-active='artist'] :deep(.sc-3) { opacity: 0.34; transform: translate3d(10px, -4px, 0) rotate(-5deg) scale(0.96); }
.portal-split[data-hover='artist'] :deep(.sc-4), .portal-split[data-active='artist'] :deep(.sc-4) { opacity: 0.26; transform: translate3d(12px, -4px, 0) rotate(5deg) scale(0.95); }

.portal-split[data-hover='client'] :deep(.sc-1), .portal-split[data-active='client'] :deep(.sc-1) { opacity: 1; transform: translate3d(-10px, -4px, 0) rotate(3deg) scale(1.03); }
.portal-split[data-hover='client'] :deep(.sc-2), .portal-split[data-active='client'] :deep(.sc-2) { opacity: 0.94; transform: translate3d(-16px, -4px, 0) rotate(-3deg) scale(1.04); }
.portal-split[data-hover='client'] :deep(.sc-3), .portal-split[data-active='client'] :deep(.sc-3) { opacity: 1; transform: translate3d(-12px, 6px, 0) rotate(-2deg) scale(1.03); }
.portal-split[data-hover='client'] :deep(.sc-4), .portal-split[data-active='client'] :deep(.sc-4) { opacity: 0.92; transform: translate3d(-18px, 5px, 0) rotate(2deg) scale(1.04); }
.portal-split[data-hover='client'] :deep(.style-card__inner), .portal-split[data-active='client'] :deep(.style-card__inner) { border-color: rgba(255, 255, 255, 0.28); }

.portal-split[data-hover='artist'] :deep(.pn-1), .portal-split[data-active='artist'] :deep(.pn-1) { opacity: 0.98; transform: translate3d(12px, -4px, 0) rotate(-1.2deg) scale(1.03); }
.portal-split[data-hover='artist'] :deep(.pn-2), .portal-split[data-active='artist'] :deep(.pn-2) { opacity: 0.96; transform: translate3d(16px, 4px, 0) rotate(1.4deg) scale(1.03); }
.portal-split[data-hover='artist'] :deep(.pn-3), .portal-split[data-active='artist'] :deep(.pn-3) { opacity: 0.88; transform: translate3d(16px, -2px, 0) rotate(0.8deg) scale(1.02); }
.portal-split[data-hover='client'] :deep(.pn-1), .portal-split[data-active='client'] :deep(.pn-1) { opacity: 0.24; transform: translate3d(-16px, 3px, 0) rotate(-3.2deg) scale(0.95); }
.portal-split[data-hover='client'] :deep(.pn-2), .portal-split[data-active='client'] :deep(.pn-2) { opacity: 0.22; transform: translate3d(-16px, -3px, 0) rotate(3.4deg) scale(0.95); }
.portal-split[data-hover='client'] :deep(.pn-3), .portal-split[data-active='client'] :deep(.pn-3) { opacity: 0.18; transform: translate3d(-20px, 2px, 0) rotate(2.6deg) scale(0.94); }
.portal-split[data-hover='artist'] :deep(.bg-paper__warmth),
.portal-split[data-active='artist'] :deep(.bg-paper__warmth) { opacity: 0.65; }
.portal-split[data-cta='artist'] :deep(.bg-paper__warmth) { opacity: 1; }

/* ─── Layer 2：中央展示字轻呼吸微动效（由父级统一驱动，零 :global 误伤，Logo/徽章/页脚/按钮保持 0px） ─── */
.portal-split :deep(.pane-artist .copy),
.portal-split :deep(.pane-client .copy) {
  transition: opacity 0.36s var(--pt-ease);
}
.portal-split[data-hover='artist'] :deep(.pane-client .copy),
.portal-split[data-active='artist'] :deep(.pane-client .copy) {
  opacity: 0.62;
}
.portal-split[data-hover='client'] :deep(.pane-artist .copy),
.portal-split[data-active='client'] :deep(.pane-artist .copy) {
  opacity: 0.64;
}

.portal-split :deep(.pane-artist .eyebrow),
.portal-split :deep(.pane-artist .display),
.portal-split :deep(.pane-artist .lead),
.portal-split :deep(.pane-client .eyebrow),
.portal-split :deep(.pane-client .modern),
.portal-split :deep(.pane-client .lead),
.portal-split :deep(.pane-client .modern-tags) {
  will-change: transform;
  transition: transform 0.44s var(--pt-ease), opacity 0.36s var(--pt-ease);
}

.portal-split[data-hover='artist'] :deep(.pane-artist .eyebrow),
.portal-split[data-active='artist'] :deep(.pane-artist .eyebrow) {
  transform: translate3d(8px, 0, 0);
  transition-delay: 0ms;
}
.portal-split[data-hover='artist'] :deep(.pane-artist .eyebrow::before),
.portal-split[data-active='artist'] :deep(.pane-artist .eyebrow::before) {
  width: 32px;
}
.portal-split[data-hover='artist'] :deep(.pane-artist .display),
.portal-split[data-active='artist'] :deep(.pane-artist .display) {
  transform: translate3d(6px, 0, 0);
  transition-delay: 25ms;
}
.portal-split[data-hover='artist'] :deep(.pane-artist .lead),
.portal-split[data-active='artist'] :deep(.pane-artist .lead) {
  transform: translate3d(4px, 0, 0);
  transition-delay: 45ms;
}
.portal-split[data-hover='artist'] :deep(.pane-client .eyebrow),
.portal-split[data-active='artist'] :deep(.pane-client .eyebrow) {
  transform: translate3d(6px, 0, 0);
  transition-delay: 0ms;
}
.portal-split[data-hover='artist'] :deep(.pane-client .modern),
.portal-split[data-active='artist'] :deep(.pane-client .modern) {
  transform: translate3d(6px, 0, 0);
  transition-delay: 20ms;
}
.portal-split[data-hover='artist'] :deep(.pane-client .lead),
.portal-split[data-active='artist'] :deep(.pane-client .lead) {
  transform: translate3d(4px, 0, 0);
  transition-delay: 35ms;
}
.portal-split[data-hover='artist'] :deep(.pane-client .modern-tags),
.portal-split[data-active='artist'] :deep(.pane-client .modern-tags) {
  transform: translate3d(4px, 0, 0);
  transition-delay: 45ms;
}

.portal-split[data-hover='client'] :deep(.pane-client .eyebrow),
.portal-split[data-active='client'] :deep(.pane-client .eyebrow) {
  transform: translate3d(-8px, 0, 0);
  transition-delay: 0ms;
}
.portal-split[data-hover='client'] :deep(.pane-client .modern),
.portal-split[data-active='client'] :deep(.pane-client .modern) {
  transform: translate3d(-6px, 0, 0);
  transition-delay: 20ms;
}
.portal-split[data-hover='client'] :deep(.pane-client .lead),
.portal-split[data-active='client'] :deep(.pane-client .lead) {
  transform: translate3d(-4px, 0, 0);
  transition-delay: 40ms;
}
.portal-split[data-hover='client'] :deep(.pane-client .modern-tags),
.portal-split[data-active='client'] :deep(.pane-client .modern-tags) {
  transform: translate3d(-3px, 0, 0);
  transition-delay: 55ms;
}
.portal-split[data-hover='client'] :deep(.pane-artist .eyebrow),
.portal-split[data-active='client'] :deep(.pane-artist .eyebrow) {
  transform: translate3d(-6px, 0, 0);
  transition-delay: 0ms;
}
.portal-split[data-hover='client'] :deep(.pane-artist .display),
.portal-split[data-active='client'] :deep(.pane-artist .display) {
  transform: translate3d(-6px, 0, 0);
  transition-delay: 20ms;
}
.portal-split[data-hover='client'] :deep(.pane-artist .lead),
.portal-split[data-active='client'] :deep(.pane-artist .lead) {
  transform: translate3d(-4px, 0, 0);
  transition-delay: 35ms;
}

/* 按钮聚焦微呼应（按钮本身 0px 位移） */
.portal-split[data-cta='artist'] :deep(.pane-artist .seal) {
  background: color-mix(in srgb, var(--pt-seal) 13%, transparent);
}
.portal-split[data-cta='client'] :deep(.pane-client .m-tag) {
  border-color: rgba(255, 255, 255, 0.26);
  background: rgba(255, 255, 255, 0.1);
}

/* 暗色：纸侧暖褐古宣，墨侧冷靛彩廊 */
html.dark .portal-split {
  --pt-paper: var(--paper, #241e17);
  --pt-paper2: var(--paper2, #1b1611);
  --pt-ink: var(--ink, #efe6d8);
  --pt-ink-soft: var(--ink-soft, #afa28d);
  --pt-line: var(--line, #3e3427);
  --pt-seal: var(--seal, #e07b6b);
  --pt-seal-soft: var(--seal-soft, rgba(224, 123, 107, 0.13));
  --pt-night: #151b2b;
  --pt-night2: #0a0e18;
  --pt-on-night: var(--on-night, #f2efe9);
  --pt-on-night-dim: var(--on-night-dim, #b0aca3);
}
html.dark .bg-paper {
  box-shadow:
    1px 0 0 rgba(255, 255, 255, 0.14),
    18px 0 48px -12px rgba(0, 0, 0, 0.65);
}

/* ─── 固定 50/50 热区与内容列（热区稳固不漂移） ─── */
.pane-layer {
  position: relative;
  z-index: 4;
  min-height: 100svh;
  display: grid;
  grid-template-columns: 1fr 1fr;
}
.pane {
  position: relative;
  display: flex;
  min-height: 100svh;
  overflow: hidden;
  cursor: pointer;
}
.pane-right {
  justify-content: flex-end;
}
.pane-inner {
  position: relative;
  z-index: 3;
  width: 39vw;
  min-width: 300px;
  max-width: 560px;
  display: grid;
  grid-template-rows: 1fr;
  padding: clamp(24px, 3vw, 48px);
}
.pane-left .pane-inner {
  padding-left: clamp(40px, 4.2vw, 64px);
}
.pane-right .pane-inner {
  margin-left: auto;
}

/* 中等宽度（平板竖屏～小笔记本）：收起外缘画风切片卡避免挤文案 */
@media (min-width: 821px) and (max-width: 1180px) {
  .portal-split[data-hover='artist'],
  .portal-split[data-active='artist'] {
    --pt-shift: 6vw;
  }
  .portal-split[data-hover='client'],
  .portal-split[data-active='client'] {
    --pt-shift: -6vw;
  }
  .pane-inner {
    width: 42vw;
    min-width: 0;
  }
  .pane-left .pane-inner {
    padding-left: clamp(24px, 3vw, 40px);
  }
}

.portal-preferences {
  position: absolute;
  z-index: 5;
  right: 16px;
  bottom: calc(16px + env(safe-area-inset-bottom));
}

@media (max-width: 820px), (max-height: 500px) {
  .portal-preferences {
    top: 12px;
    bottom: auto;
  }
}

/* ─────────── 手机竖屏：上下 52/48（纸墨在上、现代多元在下） ─────────── */
@media (max-width: 820px) and (orientation: portrait) {
  .portal-split {
    transition: none;
  }
  .pane-layer {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(min-content, 52fr) minmax(min-content, 48fr);
  }
  .pane {
    min-height: min-content;
    transition: filter 0.16s ease;
  }
  .pane-left {
    grid-row: 1;
    z-index: 2;
    box-shadow: none;
    border-bottom: 1px solid var(--pt-line);
    background:
      radial-gradient(70% 50% at 10% 100%, var(--pt-seal-soft), transparent 70%),
      linear-gradient(160deg, var(--pt-paper) 0%, var(--pt-paper2) 100%);
  }
  .pane-right {
    grid-row: 2;
    z-index: 1;
    justify-content: flex-start;
    background:
      radial-gradient(68% 60% at 88% 18%, rgba(95, 209, 196, 0.24), transparent 65%),
      radial-gradient(60% 60% at 22% 86%, rgba(125, 110, 224, 0.24), transparent 65%),
      radial-gradient(50% 50% at 86% 84%, rgba(228, 125, 107, 0.18), transparent 65%),
      linear-gradient(160deg, var(--pt-night) 0%, var(--pt-night2) 100%);
  }
  .pane-left:active {
    filter: brightness(0.98);
  }
  .pane-right:active {
    filter: brightness(1.09);
  }
  :deep(.portal-seam-hair) {
    display: none;
  }
  .pane-inner,
  .pane-left .pane-inner {
    width: 100%;
    min-width: 0;
    max-width: none;
    margin-left: 0;
    padding: 16px 20px 48px;
  }
  .pane-left .pane-inner {
    padding-bottom: 20px;
  }
  .portal-split.is-mobile-enter :deep(.pane-artist .eyebrow) {
    animation: portal-paper-settle 0.36s var(--pt-ease) 0.02s both;
  }
  .portal-split.is-mobile-enter :deep(.pane-artist .display) {
    animation: portal-paper-settle 0.42s var(--pt-ease) 0.07s both;
  }
  .portal-split.is-mobile-enter :deep(.pane-artist .lead) {
    animation: portal-paper-settle 0.4s var(--pt-ease) 0.13s both;
  }
  .portal-split.is-mobile-enter :deep(.pane-artist .seal) {
    animation: portal-seal-stamp 0.36s var(--pt-ease) 0.12s both;
  }
  .portal-split.is-mobile-enter :deep(.pane-client .eyebrow) {
    animation: portal-modern-rise 0.36s var(--pt-ease) 0.1s both;
  }
  .portal-split.is-mobile-enter :deep(.pane-client .modern) {
    animation: portal-modern-rise 0.44s var(--pt-ease) 0.15s both;
  }
  .portal-split.is-mobile-enter :deep(.pane-client .lead) {
    animation: portal-modern-rise 0.42s var(--pt-ease) 0.21s both;
  }
  .portal-split.is-mobile-enter :deep(.pane-client .m-tag) {
    animation: portal-tag-pop 0.32s var(--pt-ease) both;
  }
  .portal-split.is-mobile-enter :deep(.pane-client .m-tag:nth-child(1)) { animation-delay: 0.24s; }
  .portal-split.is-mobile-enter :deep(.pane-client .m-tag:nth-child(2)) { animation-delay: 0.28s; }
  .portal-split.is-mobile-enter :deep(.pane-client .m-tag:nth-child(3)) { animation-delay: 0.32s; }
  .portal-split.is-mobile-enter :deep(.pane-client .m-tag:nth-child(4)) { animation-delay: 0.36s; }
  .portal-split.is-mobile-enter :deep(.pane-client .m-tag:nth-child(5)) { animation-delay: 0.4s; }
}

@media (max-width: 820px) and (orientation: portrait) and (max-height: 600px) {
  .pane-right .pane-inner {
    padding-bottom: 16px;
  }
}

@keyframes portal-paper-settle {
  from { opacity: 0; transform: translate3d(0, 7px, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}
@keyframes portal-seal-stamp {
  from { opacity: 0; transform: rotate(-3.5deg) scale(1.08); }
  to { opacity: 1; transform: rotate(-3.5deg) scale(1); }
}
@keyframes portal-modern-rise {
  from { opacity: 0; transform: translate3d(0, 10px, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}
@keyframes portal-tag-pop {
  from { opacity: 0; transform: translate3d(0, 6px, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}

/* 横屏只裁背景。内容与点击区域始终各占一列，文案换行时两栏一起增高。 */
@media (max-width: 820px) and (orientation: landscape), (min-width: 821px) and (max-height: 500px) {
  .portal-split::before {
    content: '';
    position: absolute;
    inset: 0;
    background: var(--pt-paper);
    clip-path: polygon(0 0, var(--seam) 0, calc(var(--seam) - 6px) 100%, 0 100%);
  }
  .pane-layer {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .pane-inner,
  .pane-left .pane-inner {
    width: 100%;
    min-width: 0;
    padding: 12px 16px;
  }
  .pane-right .pane-inner {
    padding-top: 68px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .portal-split,
  .portal-split :deep(.copy),
  .portal-split :deep(.eyebrow),
  .portal-split :deep(.display),
  .portal-split :deep(.modern),
  .portal-split :deep(.lead),
  .portal-split :deep(.modern-tags),
  .portal-split :deep(.m-tag),
  .portal-split :deep(.seal) {
    transition-duration: 0.01ms;
    animation: none;
  }
}
</style>
