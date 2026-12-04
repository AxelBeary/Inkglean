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
    @pointermove="onStagePointerMove"
    @mouseleave="onStageLeave"
  >
    <!-- Layer 1A：右侧现代多元底幕（永远铺满底层，零裁剪重绘） -->
    <div class="bg-modern" aria-hidden="true">
      <div class="bg-modern__aurora">
        <div class="bg-modern__aurora-drift"></div>
      </div>
      <div class="bg-modern__grid"></div>
    </div>

    <!-- Layer 1B：右侧 4 张多元画风切片卡（纯视觉氛围装饰，按悬停错峰收放） -->
    <PortalStyleDeck />

    <!-- Layer 1C：左侧倾斜宣纸面（纯 GPU translate3d 平移，零 clip-path 重绘） -->
    <div class="bg-paper" aria-hidden="true">
      <div class="bg-paper__ambient"></div>
      <div class="bg-paper__warmth"></div>
    </div>

    <!-- Layer 1D：左侧 3 枚纸墨案头手账笺（与右侧画风切片卡 1:1 对仗，填补纸面留白） -->
    <PortalPaperDeck />

    <!-- 两侧固定 50/50 交互热区与内容层（热区不随接缝移动，彻底杜绝中缝抽搐） -->
    <div class="pane-layer">
      <div
        class="pane pane-left"
        @click="onPaneClick('artist', $event)"
        @mouseenter="onPaneEnter('artist')"
        @mouseleave="onPaneLeave"
        @pointerover="onPointerOver('artist', $event)"
        @pointerout="onPointerOut($event)"
      >
        <div class="pane-inner"><slot name="artist" /></div>
      </div>

      <div
        class="pane pane-right"
        @click="onPaneClick('client', $event)"
        @mouseenter="onPaneEnter('client')"
        @mouseleave="onPaneLeave"
        @pointerover="onPointerOver('client', $event)"
        @pointerout="onPointerOut($event)"
      >
        <div class="pane-inner"><slot name="client" /></div>
      </div>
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
import PortalStyleDeck from './PortalStyleDeck.vue'
import PortalPaperDeck from './PortalPaperDeck.vue'
import { PORTAL_MEMORY_KEY, type PortalSide } from './types'

const emit = defineEmits<{ (e: 'enter', side: PortalSide): void }>()

const rootEl = ref<HTMLElement | null>(null)
const memorized = ref<PortalSide | null>(null)
const activeSide = ref<PortalSide | null>(null)
const hovered = ref<PortalSide | null>(null)
const ctaFocus = ref<PortalSide | null>(null)
const mobileEnter = ref(false)
let canHover = false
let pointerRaf = 0
let pendingClientX: number | null = null

/** 中缝均衡平分缓冲区（42%~58%）：鼠标停在屏幕中间时回到 50/50 均衡平分态，彻底杜绝中缝拉扯 */
const CENTER_ZONE_MIN = 0.42
const CENTER_ZONE_MAX = 0.58

function readMemory(): PortalSide | null {
  const saved = safeGetItem(PORTAL_MEMORY_KEY)
  return saved === 'artist' || saved === 'client' ? saved : null
}

onMounted(() => {
  memorized.value = readMemory()
  canHover = window.matchMedia?.('(hover: hover)').matches ?? false
  const isPortraitMobile =
    window.innerWidth <= 820 && window.innerHeight > window.innerWidth && window.innerHeight >= 501
  if (isPortraitMobile) {
    mobileEnter.value = true
  }
})

onUnmounted(() => {
  if (pointerRaf) window.cancelAnimationFrame(pointerRaf)
})

function onPaneEnter(side: PortalSide): void {
  if (!canHover) return
  hovered.value = side
}

function onPaneLeave(): void {
  hovered.value = null
  ctaFocus.value = null
}

function onStagePointerMove(event: PointerEvent): void {
  if (!canHover || event.pointerType === 'touch') return
  const el = rootEl.value
  if (!el) return
  pendingClientX = event.clientX
  if (pointerRaf) return
  const id = window.requestAnimationFrame(() => {
    pointerRaf = 0
    const cx = pendingClientX
    pendingClientX = null
    if (cx === null) return
    const rect = el.getBoundingClientRect()
    if (rect.width > 0) {
      const ratio = (cx - rect.left) / rect.width
      if (ratio < CENTER_ZONE_MIN) hovered.value = 'artist'
      else if (ratio > CENTER_ZONE_MAX) hovered.value = 'client'
      else hovered.value = null
    }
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
  if (!canHover) return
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
  syntax: '<percentage>';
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
  --pt-skew: 3.2%;
  --pt-dur: 0.54s; /* 复位略缓，进入干脆 0.42s */

  /* 接缝目标位（横屏/矮视口沿用 --seam；桌面宽屏走纯 GPU --pt-shift） */
  --pt-seam-mem-artist: 56%;
  --pt-seam-mem-client: 44%;
  --pt-seam-focus-artist: 62%;
  --pt-seam-focus-client: 38%;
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

/* ─── Layer 1A：现代多元底幕（深靛夜廊 + 四色流光弥散 + 细腻点阵） ─── */
.bg-modern {
  position: absolute;
  inset: 0;
  z-index: 1;
  overflow: hidden;
  pointer-events: none;
  background: linear-gradient(155deg, var(--pt-night) 0%, var(--pt-night2) 100%);
}
.bg-modern__aurora {
  position: absolute;
  inset: -12%;
  transform: translate3d(0, 0, 0) scale(1);
  opacity: 0.88;
  will-change: transform, opacity;
  transition: transform 0.56s var(--pt-ease), opacity 0.42s var(--pt-ease);
}
.bg-modern__aurora-drift {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(48% 46% at 84% 16%, rgba(95, 209, 196, 0.28), transparent 64%),
    radial-gradient(46% 52% at 62% 38%, rgba(125, 110, 224, 0.26), transparent 66%),
    radial-gradient(44% 48% at 92% 76%, rgba(228, 125, 107, 0.22), transparent 64%),
    radial-gradient(42% 44% at 66% 88%, rgba(76, 130, 184, 0.22), transparent 68%);
  will-change: transform;
  animation: portal-aurora-breathe 14s ease-in-out infinite alternate;
}
@keyframes portal-aurora-breathe {
  0% { transform: translate3d(0, 0, 0) scale(1) rotate(0deg); }
  50% { transform: translate3d(-1.2%, 1.4%, 0) scale(1.035) rotate(0.8deg); }
  100% { transform: translate3d(1%, -1.2%, 0) scale(1.015) rotate(-0.6deg); }
}
.portal-split[data-hover='client'] .bg-modern__aurora,
.portal-split[data-active='client'] .bg-modern__aurora {
  transform: translate3d(-1.4vw, -0.6vh, 0) scale(1.06);
  opacity: 1;
}
.portal-split[data-hover='artist'] .bg-modern__aurora,
.portal-split[data-active='artist'] .bg-modern__aurora {
  transform: translate3d(1.2vw, 0, 0) scale(0.97);
  opacity: 0.52;
}
.portal-split[data-cta='client'] .bg-modern__aurora {
  transform: translate3d(-1.8vw, -0.8vh, 0) scale(1.09);
  opacity: 1;
}
.bg-modern__grid {
  position: absolute;
  inset: 0;
  opacity: 0.4;
  background-image: radial-gradient(rgba(255, 255, 255, 0.16) 1px, transparent 1px);
  background-size: 28px 28px;
  mask-image: radial-gradient(85% 80% at 80% 42%, #000 18%, transparent 78%);
  -webkit-mask-image: radial-gradient(85% 80% at 80% 42%, #000 18%, transparent 78%);
}

/* ─── Layer 1B：右侧 4 张多元画风切片卡悬停收放 ─── */
.portal-split[data-hover='artist'] :deep(.sc-1), .portal-split[data-active='artist'] :deep(.sc-1) { opacity: 0.36; transform: translate3d(10px, 4px, 0) rotate(6deg) scale(0.96); }
.portal-split[data-hover='artist'] :deep(.sc-2), .portal-split[data-active='artist'] :deep(.sc-2) { opacity: 0.28; transform: translate3d(12px, 4px, 0) rotate(-7deg) scale(0.95); }
.portal-split[data-hover='artist'] :deep(.sc-3), .portal-split[data-active='artist'] :deep(.sc-3) { opacity: 0.34; transform: translate3d(10px, -4px, 0) rotate(-5deg) scale(0.96); }
.portal-split[data-hover='artist'] :deep(.sc-4), .portal-split[data-active='artist'] :deep(.sc-4) { opacity: 0.26; transform: translate3d(12px, -4px, 0) rotate(5deg) scale(0.95); }

.portal-split[data-hover='client'] :deep(.sc-1), .portal-split[data-active='client'] :deep(.sc-1) { opacity: 1; transform: translate3d(-10px, -4px, 0) rotate(3deg) scale(1.03); }
.portal-split[data-hover='client'] :deep(.sc-2), .portal-split[data-active='client'] :deep(.sc-2) { opacity: 0.94; transform: translate3d(-16px, -4px, 0) rotate(-3deg) scale(1.04); }
.portal-split[data-hover='client'] :deep(.sc-3), .portal-split[data-active='client'] :deep(.sc-3) { opacity: 1; transform: translate3d(-12px, 6px, 0) rotate(-2deg) scale(1.03); }
.portal-split[data-hover='client'] :deep(.sc-4), .portal-split[data-active='client'] :deep(.sc-4) { opacity: 0.92; transform: translate3d(-18px, 5px, 0) rotate(2deg) scale(1.04); }
.portal-split[data-hover='client'] :deep(.style-card__inner), .portal-split[data-active='client'] :deep(.style-card__inner) { border-color: rgba(255, 255, 255, 0.28); }

/* ─── Layer 1C：左侧倾斜宣纸面（纯 GPU translate3d 平移） ─── */
.bg-paper {
  position: absolute;
  top: -4vh;
  bottom: -4vh;
  left: -24vw;
  width: 74vw;
  z-index: 3;
  background:
    radial-gradient(65% 48% at 42% 94%, var(--pt-seal-soft), transparent 72%),
    radial-gradient(50% 42% at 88% 12%, rgba(38, 33, 29, 0.045), transparent 68%),
    linear-gradient(160deg, var(--pt-paper) 0%, var(--pt-paper2) 100%);
  transform-origin: 100% 50%;
  transform: translate3d(var(--pt-shift), 0, 0) skewX(-3deg);
  will-change: transform;
  transition: transform var(--pt-dur) var(--pt-ease);
  box-shadow:
    1px 0 0 rgba(255, 255, 255, 0.22),
    18px 0 48px -12px rgba(0, 0, 0, 0.42);
  pointer-events: none;
  overflow: hidden;
}
.bg-paper::before {
  content: '';
  position: absolute;
  inset: 0;
  opacity: 0.48;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='220' height='220'%3E%3Cfilter id='p'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.82' numOctaves='3' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='220' height='220' filter='url(%23p)' opacity='0.14'/%3E%3C/svg%3E");
  background-size: 220px 220px;
}
.bg-paper::after {
  content: '';
  position: absolute;
  inset: 0;
  background:
    repeating-linear-gradient(
      0deg,
      transparent 0px,
      transparent 19px,
      rgba(90, 76, 60, 0.028) 19px,
      rgba(90, 76, 60, 0.028) 20px
    ),
    radial-gradient(62% 32% at 68% 96%, rgba(43, 38, 34, 0.06), transparent 72%);
}
.bg-paper__ambient {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(52% 42% at 22% 18%, rgba(255, 250, 240, 0.55), transparent 68%),
    radial-gradient(50% 44% at 48% 86%, rgba(188, 58, 43, 0.055), transparent 70%);
  animation: portal-paper-breathe 11s ease-in-out infinite alternate;
}
@keyframes portal-paper-breathe {
  0% { opacity: 0.45; transform: translate3d(0, 0, 0); }
  100% { opacity: 0.95; transform: translate3d(1.2%, -0.8%, 0); }
}
.bg-paper__warmth {
  position: absolute;
  inset: 0;
  background: radial-gradient(58% 48% at 46% 82%, rgba(188, 58, 43, 0.09), transparent 70%);
  opacity: 0;
  transition: opacity 0.42s var(--pt-ease);
}
/* 左侧纸墨手账笺悬停联动 */
.portal-split[data-hover='artist'] :deep(.pn-1), .portal-split[data-active='artist'] :deep(.pn-1) { opacity: 0.98; transform: translate3d(12px, -4px, 0) rotate(-1.2deg) scale(1.03); }
.portal-split[data-hover='artist'] :deep(.pn-2), .portal-split[data-active='artist'] :deep(.pn-2) { opacity: 0.96; transform: translate3d(16px, 4px, 0) rotate(1.4deg) scale(1.03); }
.portal-split[data-hover='artist'] :deep(.pn-3), .portal-split[data-active='artist'] :deep(.pn-3) { opacity: 0.88; transform: translate3d(16px, -2px, 0) rotate(0.8deg) scale(1.02); }
.portal-split[data-hover='client'] :deep(.pn-1), .portal-split[data-active='client'] :deep(.pn-1) { opacity: 0.24; transform: translate3d(-16px, 3px, 0) rotate(-3.2deg) scale(0.95); }
.portal-split[data-hover='client'] :deep(.pn-2), .portal-split[data-active='client'] :deep(.pn-2) { opacity: 0.22; transform: translate3d(-16px, -3px, 0) rotate(3.4deg) scale(0.95); }
.portal-split[data-hover='client'] :deep(.pn-3), .portal-split[data-active='client'] :deep(.pn-3) { opacity: 0.18; transform: translate3d(-20px, 2px, 0) rotate(2.6deg) scale(0.94); }
.portal-split[data-hover='artist'] .bg-paper__warmth,
.portal-split[data-active='artist'] .bg-paper__warmth {
  opacity: 0.65;
}
.portal-split[data-cta='artist'] .bg-paper__warmth {
  opacity: 1;
}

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
  .portal-split {
    --pt-seam-mem-artist: 54%;
    --pt-seam-mem-client: 46%;
    --pt-seam-focus-artist: 58%;
    --pt-seam-focus-client: 42%;
  }
  .portal-split[data-hover='artist'],
  .portal-split[data-active='artist'] {
    --pt-shift: 6vw;
  }
  .portal-split[data-hover='client'],
  .portal-split[data-active='client'] {
    --pt-shift: -6vw;
  }
  .style-deck {
    display: none;
  }
  .pane-inner {
    width: 42vw;
    min-width: 0;
  }
  .pane-left .pane-inner {
    padding-left: clamp(24px, 3vw, 40px);
  }
}

/* ─────────── 手机竖屏：上下 52/48（纸墨在上、现代多元在下） ─────────── */
@media (max-width: 820px) and (orientation: portrait) and (min-height: 501px) {
  .bg-paper,
  .bg-modern,
  .style-deck {
    display: none;
  }
  .portal-split {
    display: block;
    height: 100svh;
    min-height: 0;
    transition: none;
  }
  .pane-layer {
    grid-template-rows: minmax(0, 52fr) minmax(0, 48fr);
    grid-template-columns: 1fr;
    height: 100svh;
    min-height: 0;
  }
  .pane {
    position: relative;
    inset: auto;
    min-height: 0;
    clip-path: none;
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

/* ─────────── 横屏 与 矮视口（max-height:500px）显式回到左右分屏 ─────────── */
@media (max-width: 820px) and (orientation: landscape), (max-height: 500px) {
  .bg-paper,
  .bg-modern,
  .style-deck {
    display: none;
  }
  .portal-split {
    display: block;
    height: auto;
    min-height: 100svh;
  }
  .pane-layer {
    display: block;
    min-height: 100svh;
  }
  .pane {
    position: absolute;
    inset: 0;
  }
  .pane-left {
    z-index: 2;
    background: var(--pt-paper);
    clip-path: polygon(0 0, var(--seam) 0, calc(var(--seam) - var(--pt-skew)) 100%, 0 100%);
  }
  .pane-right {
    z-index: 1;
    background: linear-gradient(155deg, var(--pt-night) 0%, var(--pt-night2) 100%);
  }
  .pane-inner,
  .pane-left .pane-inner {
    width: auto;
    min-width: 0;
    padding: 12px 16px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .portal-split,
  .bg-paper,
  .bg-paper__ambient,
  .bg-modern__aurora,
  .bg-modern__aurora-drift,
  .style-card,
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
