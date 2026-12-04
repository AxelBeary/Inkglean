<template>
  <!-- 作品墙（展示位）：桌面 3 列瀑布流 / 手机 2 列等高网格。
       为什么手机不用 columns：两列瀑布流会在列底留竖向空洞（视觉稿已实测），
       故 <=520px 切 CSS Grid 两列等高。
       数据来自 usePortalShowcase（GET /api/public/showcase 按 rank 排序）。 -->
  <section id="showcase" class="showcase" aria-labelledby="showcase-title">
    <div class="showcase-head portal-reveal">
      <div>
        <p class="kicker">{{ $t('portal.showcase.kicker') }}</p>
        <h2 id="showcase-title" class="sec-title">{{ $t('portal.showcase.title') }}</h2>
      </div>
      <p class="showcase-note">{{ $t('portal.showcase.note') }}</p>
    </div>

    <!-- 读屏进度播报：骨架块本身 aria-hidden，靠这条承担「在加载」的语义（与目录区同口径） -->
    <p class="sr-only" role="status">{{ loading ? $t('portal.showcase.loading') : '' }}</p>

    <div v-if="loading" class="wall" aria-hidden="true">
      <div
        v-for="i in SKELETON_COUNT"
        :key="i"
        class="tile-skeleton"
        :class="{ 'tile-skeleton--hide-sm': i > PHONE_LIMIT }"
      >
        <div class="tile-skeleton-art"></div>
        <div class="tile-skeleton-meta"></div>
      </div>
    </div>

    <!-- 断网态：请求失败（不是「没有展示位」）。给重试，且与空态文案/出口都不同 -->
    <LandingStatePanel
      v-else-if="error"
      variant="error"
      :title="$t('portal.showcase.loadFailed')"
      :description="$t('portal.showcase.loadFailedDesc')"
      @retry="$emit('retry')"
    />

    <div
      v-else-if="items.length"
      class="wall"
      :class="{ 'wall--few': items.length < 3, 'wall--single': items.length === 1 }"
    >
      <PortalShowcaseTile
        v-for="(item, i) in items"
        :key="item.id"
        :artist="item"
        :index="i"
        :hide-on-phone="i >= PHONE_LIMIT"
      />
    </div>

    <!-- 空态：接口通了但确实没有展示位。文案 + 出口都跟断网态不同，不留白屏 -->
    <div v-else class="showcase-empty">
      <p class="empty-title">{{ $t('portal.showcase.empty') }}</p>
      <p class="empty-desc">{{ $t('portal.showcase.emptyDesc') }}</p>
      <router-link class="btn-line" to="/artists">{{ $t('portal.showcase.emptyCta') }}</router-link>
    </div>

    <!-- 底部出口：任何状态下都在（空/断网时读者仍有去处） -->
    <div class="wall-foot portal-reveal">
      <router-link class="btn-dark" to="/artists">{{ $t('portal.showcase.viewAll') }}</router-link>
    </div>
  </section>
</template>
<script setup lang="ts">
import PortalShowcaseTile from './PortalShowcaseTile.vue'
import LandingStatePanel from '../client/LandingStatePanel.vue'
import type { ShowcaseItem } from '../../api/types'

withDefaults(
  defineProps<{
    items: ShowcaseItem[]
    loading?: boolean
    /** true = 请求失败（断网/5xx）。与「后端说没有展示位」是两种状态，文案与出口都不同 */
    error?: boolean
  }>(),
  { loading: false, error: false }
)
defineEmits<{ (e: 'retry'): void }>()

/** 桌面展示 9 条（3 列 ×3 行）、手机 6 条（2 列 ×3 行）；多的隐藏不删（卡面明确） */
const PHONE_LIMIT = 6
const SKELETON_COUNT = 9
</script>
<style scoped>
.showcase {
  /* 视觉稿 .sec：桌面 56~96px 纵向留白，手机 44px */
  padding: clamp(56px, 7vw, 96px) 0;
  border-top: 1px solid var(--border-color);
  scroll-margin-top: 80px;
}
.showcase-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 24px;
  flex-wrap: wrap;
}
.kicker {
  font-size: 11px;
  letter-spacing: 0.34em;
  text-transform: uppercase;
  color: var(--color-danger);
  font-weight: 500;
}
.sec-title {
  font-family: var(--font-display);
  font-size: clamp(1.4rem, 2.5vw, 2.1rem);
  line-height: 1.32;
  font-weight: 600;
  margin-top: 12px;
  max-width: 26ch;
  color: var(--text-primary);
}
.showcase-note {
  font-size: 12.5px;
  color: var(--text-secondary);
  max-width: 32ch;
  line-height: 1.75;
}

/* 桌面：3 列瀑布流 */
.wall {
  columns: 3;
  column-gap: 16px;
  margin-top: 32px;
}

/* 条数不足 3 条时居中排布，避免右侧空出 1/3 空白并失衡 */
.wall--few {
  columns: auto;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  max-width: 720px;
  margin-left: auto;
  margin-right: auto;
}
.wall--few :deep(.tile) {
  margin: 0;
}
.wall--few :deep(.art--h1),
.wall--few :deep(.art--h2),
.wall--few :deep(.art--h3) {
  aspect-ratio: 4 / 3;
}
.wall--single {
  grid-template-columns: minmax(0, 400px);
  justify-content: center;
}

/* 平板窄档：2 列 */
@media (max-width: 860px) {
  .wall { columns: 2; column-gap: 12px; }
  .wall--few { columns: auto; }
}

/* 手机：columns 在 2 列会留竖向空洞 → 改等高网格 */
@media (max-width: 520px) {
  .wall {
    columns: auto;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }
  .wall--few {
    max-width: none;
  }
  .wall--single {
    grid-template-columns: 1fr;
  }
}

.wall-foot {
  display: flex;
  justify-content: center;
  margin-top: 24px;
}
.btn-dark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 46px;
  padding: 0 24px;
  border-radius: var(--r-line);
  background: var(--text-primary);
  color: var(--pal-bg);
  font-size: 14px;
  font-weight: 600;
  text-decoration: none;
  transition: background var(--dur-mid) var(--ease-out);
}
.btn-dark:hover { background: var(--color-danger); }
.btn-line {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 46px;
  padding: 0 24px;
  border-radius: var(--r-line);
  border: 1px solid var(--border-color-strong);
  color: var(--text-primary);
  font-size: 14px;
  font-weight: 600;
  text-decoration: none;
  transition: border-color var(--dur-fast);
}
.btn-line:hover { border-color: var(--text-secondary); }

/* 空态：不用 LandingStatePanel（那个面板的图标语义是「画框/警示」，
   这里要的是「暂时没有」+ 去 /artists 的出口，文案与出口都自成一块） */
.showcase-empty {
  margin-top: 32px;
  padding: 40px 24px;
  text-align: center;
  background: var(--bg-card);
  border: 1px solid var(--border-color);
  border-radius: var(--r-card);
}
.empty-title {
  font-size: 16px;
  font-weight: 600;
  color: var(--text-primary);
}
.empty-desc {
  margin: 8px auto 0;
  max-width: 32em;
  font-size: 13px;
  line-height: 1.7;
  color: var(--text-secondary);
}
.showcase-empty .btn-line { margin-top: 24px; }

/* 骨架：结构与真块对齐（比例块 + 一行 meta），避免加载完成时整墙跳高 */
.tile-skeleton {
  break-inside: avoid;
  margin: 0 0 16px;
  border-radius: var(--r-card);
  overflow: hidden;
  border: 1px solid var(--border-color);
  background: var(--bg-card);
}
.tile-skeleton-art {
  position: relative;
  overflow: hidden;
  aspect-ratio: 3 / 4;
  background: var(--bg-inset);
}
.tile-skeleton-art::after,
.tile-skeleton-meta::after {
  content: '';
  position: absolute;
  inset: 0;
  transform: translateX(-100%);
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.35), transparent);
  animation: portal-sk-shimmer 1.4s infinite;
}
html.dark .tile-skeleton-art::after,
html.dark .tile-skeleton-meta::after {
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.08), transparent);
}
@keyframes portal-sk-shimmer {
  100% { transform: translateX(100%); }
}
.tile-skeleton:nth-child(3n + 2) .tile-skeleton-art { aspect-ratio: 4 / 3; }
.tile-skeleton:nth-child(3n + 3) .tile-skeleton-art { aspect-ratio: 1 / 1; }
.tile-skeleton-meta {
  position: relative;
  overflow: hidden;
  height: 44px;
  background: var(--bg-inset);
  opacity: 0.65;
}
@media (prefers-reduced-motion: reduce) {
  .tile-skeleton-art::after,
  .tile-skeleton-meta::after {
    animation: none;
    display: none;
  }
}
@media (max-width: 520px) {
  .tile-skeleton {
    margin: 0;
    border-radius: var(--r-card);
  }
  .tile-skeleton-art { aspect-ratio: 1 / 1; }
  .tile-skeleton--hide-sm { display: none; }
}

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

@media (max-width: 820px) {
  .showcase { padding: 44px 0; }
  .sec-title { font-size: 1.3rem; }
  .showcase-note { display: none; }
  .wall-foot .btn-dark { width: 100%; }
}
@media (max-width: 768px) {
  .showcase-head { flex-direction: column; align-items: flex-start; }
}
</style>
