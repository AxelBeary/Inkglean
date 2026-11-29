<template>
  <!-- 右侧「现代多元画风」氛围切片卡（纯视觉装饰，aria-hidden，不抢正文阅读区） -->
  <div class="style-deck" aria-hidden="true">
    <div v-for="card in CARDS" :key="card.id" class="style-card" :class="card.id">
      <div class="style-card__swatch"></div>
      <div class="style-card__tag">
        <span>{{ $t(card.key) }}</span>
        <i class="style-card__dot"></i>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
const CARDS = [
  { id: 'sc-1', key: 'portal.styleCard1' },
  { id: 'sc-2', key: 'portal.styleCard2' },
  { id: 'sc-3', key: 'portal.styleCard3' },
  { id: 'sc-4', key: 'portal.styleCard4' }
] as const
</script>

<style scoped>
.style-deck {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: 56vw;
  z-index: 2;
  pointer-events: none;
  overflow: hidden;
}
.style-card {
  position: absolute;
  border-radius: var(--r-card);
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.05);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  padding: 8px;
  box-shadow: 0 18px 44px -18px rgba(0, 0, 0, 0.65);
  will-change: transform, opacity;
  transition: transform 0.5s var(--pt-ease), opacity 0.4s var(--pt-ease), border-color 0.36s ease;
}
.style-card__swatch {
  border-radius: var(--r-line);
  position: relative;
  overflow: hidden;
}
.style-card__swatch::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.16) 0%, transparent 45%, rgba(0, 0, 0, 0.22) 100%);
}
.style-card__tag {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 8px;
  padding: 0 4px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: rgba(246, 244, 239, 0.86);
}
.style-card__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
}

.sc-1 { top: 96px; right: 48px; width: 152px; opacity: 0.84; transform: translate3d(0, 0, 0) rotate(5deg); transition-delay: 0ms; }
.sc-1 .style-card__swatch { height: 100px; background: linear-gradient(135deg, #ff8f70 0%, #c85b8e 52%, #4a3f78 100%); }
.sc-1 .style-card__dot { background: #ff9f7f; }

.sc-2 { top: 128px; right: 222px; width: 132px; opacity: 0.7; transform: translate3d(0, 0, 0) rotate(-6deg); transition-delay: 35ms; }
.sc-2 .style-card__swatch { height: 82px; background: linear-gradient(145deg, #64e4d6 0%, #3d8bd6 58%, #3c4690 100%); }
.sc-2 .style-card__dot { background: #64e4d6; }

.sc-3 { bottom: 104px; right: 52px; width: 156px; opacity: 0.82; transform: translate3d(0, 0, 0) rotate(-4deg); transition-delay: 65ms; }
.sc-3 .style-card__swatch {
  height: 96px;
  background:
    radial-gradient(circle at 25% 30%, rgba(255, 200, 170, 0.85), transparent 55%),
    radial-gradient(circle at 80% 70%, rgba(164, 146, 245, 0.9), transparent 60%),
    linear-gradient(135deg, #e8c7e0 0%, #9886d8 100%);
}
.sc-3 .style-card__dot { background: #c5b4ff; }

.sc-4 { bottom: 116px; right: 234px; width: 126px; opacity: 0.66; transform: translate3d(0, 0, 0) rotate(4deg); transition-delay: 95ms; }
.sc-4 .style-card__swatch {
  height: 76px;
  background:
    linear-gradient(90deg, rgba(255, 255, 255, 0.12) 1px, transparent 1px),
    linear-gradient(rgba(255, 255, 255, 0.12) 1px, transparent 1px),
    linear-gradient(135deg, #2d8a7b 0%, #1d4e68 65%, #16263d 100%);
  background-size: 12px 12px, 12px 12px, 100% 100%;
}
.sc-4 .style-card__dot { background: #5fd1c4; }

@media (max-width: 1180px), (max-height: 500px) {
  .style-deck { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .style-card { transition-duration: 0.01ms; }
}
</style>
