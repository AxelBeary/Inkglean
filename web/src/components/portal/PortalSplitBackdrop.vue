<template>
  <!-- Layer 1A：右侧现代多元底幕（永远铺满底层，零裁剪重绘） -->
  <div class="bg-modern" aria-hidden="true">
    <div class="bg-modern__aurora">
      <div class="bg-modern__aurora-drift"></div>
    </div>
    <div class="bg-modern__grid"></div>
  </div>

  <!-- Layer 1B：右侧 4 张多元画风切片卡 -->
  <PortalStyleDeck :cards="cards" @open="emit('open', $event)" />

  <!-- Layer 1C：左侧倾斜宣纸面（纯 GPU translate3d 平移，零 clip-path 重绘） -->
  <div class="bg-paper" aria-hidden="true">
    <div class="bg-paper__ambient"></div>
    <div class="bg-paper__warmth"></div>
  </div>

  <!-- Layer 1D：左侧 3 枚纸墨案头手账笺 -->
  <PortalPaperDeck />
</template>

<script setup lang="ts">
import PortalStyleDeck from './PortalStyleDeck.vue'
import PortalPaperDeck from './PortalPaperDeck.vue'
import type { PortalHeroCard } from './types'

defineProps<{ cards?: PortalHeroCard[] }>()
const emit = defineEmits<{ (e: 'open', subdomain: string): void }>()
</script>

<style scoped>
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
.bg-modern__grid {
  position: absolute;
  inset: 0;
  opacity: 0.4;
  background-image: radial-gradient(rgba(255, 255, 255, 0.16) 1px, transparent 1px);
  background-size: 28px 28px;
  mask-image: radial-gradient(85% 80% at 80% 42%, #000 18%, transparent 78%);
  -webkit-mask-image: radial-gradient(85% 80% at 80% 42%, #000 18%, transparent 78%);
}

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
:global(html.dark) .bg-paper__ambient {
  background:
    radial-gradient(52% 42% at 22% 18%, rgba(255, 245, 225, 0.06), transparent 68%),
    radial-gradient(50% 44% at 48% 86%, rgba(224, 123, 107, 0.08), transparent 70%);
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

@media (max-width: 820px) and (orientation: portrait) and (min-height: 501px),
  (max-width: 820px) and (orientation: landscape),
  (max-height: 500px) {
  .bg-paper,
  .bg-modern {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .bg-paper,
  .bg-paper__ambient,
  .bg-modern__aurora,
  .bg-modern__aurora-drift {
    transition-duration: 0.01ms;
    animation: none;
  }
}
</style>
