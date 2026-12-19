<!--
  SkeletonGallery — REQ-045 I08 门面骨架试样之一：独立艺术画廊
  结构特征：大幅主视觉作品 + 留白画册网格 + 点击作品高亮关联报价一览。
  仅消费 showcase-preview/sampleFixture.ts 的脱敏 ShowcaseSampleData，零真实数据。
-->
<template>
  <div class="skg-root">
    <header class="skg-head">
      <p class="skg-eyebrow">{{ $t('showcasePreview.gallery.eyebrow') }}</p>
      <h2 class="skg-name">{{ $t(sample.nicknameKey) }}</h2>
      <p class="skg-status" :data-status="sample.status">{{ $t(sample.statusKey) }}</p>
      <p class="skg-bio">{{ $t(sample.bioKey) }}</p>
    </header>

    <!-- 主视觉：大幅第一件作品，点击与网格同口径选中关联报价 -->
    <button
      type="button"
      class="skg-hero"
      :class="{ 'is-selected': selectedArtworkId === hero.id }"
      :data-artwork-id="hero.id"
      :aria-label="$t('showcasePreview.shared.viewQuote')"
      @click="selectedArtworkId = hero.id"
    >
      <span class="skg-hero-label">{{ $t('showcasePreview.gallery.heroLabel') }}</span>
      <img class="skg-hero-img" :src="hero.image" :alt="$t(hero.titleKey)" />
      <span class="skg-hero-cap">{{ $t(hero.titleKey) }}</span>
    </button>

    <!-- 画册网格：其余作品，留白排布 -->
    <section class="skg-album" :aria-label="$t('showcasePreview.gallery.gridLabel')">
      <button
        v-for="art in restArtworks"
        :key="art.id"
        type="button"
        class="skg-item"
        :class="{ 'is-selected': selectedArtworkId === art.id }"
        :data-artwork-id="art.id"
        :aria-pressed="selectedArtworkId === art.id ? 'true' : 'false'"
        @click="selectedArtworkId = art.id"
      >
        <img class="skg-item-img" :src="art.image" :alt="$t(art.titleKey)" />
        <span class="skg-item-cap">{{ $t(art.titleKey) }}</span>
      </button>
    </section>

    <!-- 报价一览：展览标签式价目行，选中作品高亮其关联套餐 -->
    <section class="skg-quotes" :aria-label="$t('showcasePreview.gallery.quoteTitle')">
      <p class="skg-quote-label">{{ $t('showcasePreview.gallery.quoteTitle') }}</p>
      <ul class="skg-quote-list">
        <li
          v-for="tier in sample.tiers"
          :key="tier.id"
          class="skg-quote-row"
          :class="{ 'is-linked': selectedTierId === tier.id }"
          :data-price-cents="tier.priceCents"
        >
          <span class="skg-quote-name">{{ $t(tier.nameKey) }}</span>
          <span class="skg-quote-price">{{ formatPrice(tier.priceCents) }}</span>
          <span class="skg-quote-days">{{ $t('showcasePreview.shared.workDays', { n: tier.workDays }) }}</span>
        </li>
      </ul>
      <p class="skg-linked-note">{{ $t('showcasePreview.gallery.linkedNote') }}</p>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { PropType } from 'vue'
import { formatYuanTrimmed } from '../../../utils/money'
import type { ShowcaseSampleData } from './sampleFixture'

const props = defineProps({
  sample: { type: Object as PropType<ShowcaseSampleData>, required: true }
})

/** 默认选中主视觉作品；点任一作品后联动报价高亮 */
const selectedArtworkId = ref(props.sample.artworks[0]?.id ?? '')
const hero = computed(() => props.sample.artworks[0])
const restArtworks = computed(() => props.sample.artworks.slice(1))
const selectedTierId = computed(() => {
  const art = props.sample.artworks.find(a => a.id === selectedArtworkId.value)
  return art?.tierId ?? ''
})

function formatPrice(cents: number): string {
  return formatYuanTrimmed(cents)
}
</script>

<style scoped>
.skg-root {
  max-width: 960px;
  margin: 0 auto;
  padding: var(--sp-5) var(--sp-4);
  background: var(--pal-bg);
  color: var(--pal-text);
}

.skg-head { text-align: center; margin-bottom: var(--sp-6); }
.skg-eyebrow { font-size: var(--fs-eyebrow); letter-spacing: 4px; color: var(--pal-text-dim); }
.skg-name { margin: var(--sp-2) 0 var(--sp-1); font-family: var(--font-display); font-size: var(--fs-page-title); }
.skg-status { font-size: var(--fs-aux); color: var(--color-success); }
.skg-status[data-status='open']::before {
  content: '';
  display: inline-block;
  width: 8px;
  height: 8px;
  margin-right: 6px;
  border-radius: 50%;
  background: var(--color-success);
}
.skg-bio { margin: var(--sp-3) auto 0; max-width: 560px; line-height: 1.8; color: var(--pal-text-dim); }

/* 主视觉：大幅画幅 + 展签 */
.skg-hero {
  display: block;
  position: relative;
  width: 100%;
  margin: 0 auto;
  padding: 0;
  border: 1px solid var(--pal-border);
  background: var(--pal-surface);
  cursor: pointer;
  transition: box-shadow var(--dur-mid) var(--ease-out);
}
.skg-hero:hover { box-shadow: var(--shadow-card-hover); }
.skg-hero.is-selected { outline: 2px solid var(--color-primary); outline-offset: 3px; }
.skg-hero-label {
  position: absolute;
  top: var(--sp-3);
  left: var(--sp-3);
  z-index: 1;
  padding: 2px 10px;
  font-size: var(--fs-eyebrow);
  letter-spacing: 2px;
  color: var(--pal-surface);
  background: rgba(0, 0, 0, 0.45);
}
.skg-hero-img { display: block; width: 100%; height: auto; aspect-ratio: 4 / 5; object-fit: cover; }
.skg-hero-cap {
  display: block;
  padding: var(--sp-3) var(--sp-4);
  font-family: var(--font-display);
  font-size: var(--fs-section);
  text-align: left;
}

/* 画册网格：留白排布，等比缩图 */
.skg-album {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--sp-5);
  margin-top: var(--sp-7);
}
.skg-item {
  padding: 0;
  border: 1px solid var(--pal-border);
  background: var(--pal-surface);
  cursor: pointer;
  transition: box-shadow var(--dur-fast) var(--ease-out);
}
.skg-item:hover { box-shadow: var(--shadow-card-hover); }
.skg-item.is-selected { outline: 2px solid var(--color-primary); outline-offset: 3px; }
.skg-item-img { display: block; width: 100%; height: auto; aspect-ratio: 4 / 5; object-fit: cover; }
.skg-item-cap {
  display: block;
  padding: var(--sp-2) var(--sp-3);
  font-size: var(--fs-body);
  color: var(--pal-text-dim);
  text-align: left;
}

/* 报价一览：展览标签式价目行 */
.skg-quotes { margin-top: var(--sp-7); border-top: 1px solid var(--pal-border); padding-top: var(--sp-5); }
.skg-quote-label {
  font-size: var(--fs-eyebrow);
  letter-spacing: 4px;
  color: var(--pal-text-dim);
}
.skg-quote-list { list-style: none; margin: var(--sp-3) 0 0; padding: 0; }
.skg-quote-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--sp-2) var(--sp-4);
  padding: var(--sp-3) var(--sp-2);
  border-bottom: 1px dashed var(--pal-border);
  transition: background var(--dur-fast) var(--ease-out);
}
.skg-quote-row.is-linked { background: var(--color-primary-soft); }
.skg-quote-name { flex: 1 1 200px; font-size: var(--fs-body); }
.skg-quote-price { font-family: var(--font-display); font-size: var(--fs-section); color: var(--color-primary); }
.skg-quote-days { font-size: var(--fs-aux); color: var(--pal-text-dim); }
.skg-linked-note { margin: var(--sp-3) 0 0; font-size: var(--fs-aux); color: var(--pal-text-dim); }

/* 响应式：768 以下画册收两列，390 以下收单列；触控目标放大 */
@media (max-width: 768px) {
  .skg-album { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-4); }
  .skg-hero, .skg-item { min-height: 44px; }
}
@media (max-width: 390px) {
  .skg-album { grid-template-columns: minmax(0, 1fr); }
  .skg-quote-name { flex-basis: 100%; }
}

/* 无障碍：系统减少动态效果 / 站点级 [data-reduce-motion] / 本原型开关（[data-motion='off'] 由父级切换器挂） */
@media (prefers-reduced-motion: reduce) {
  .skg-hero, .skg-item, .skg-quote-row { transition: none; }
}
:global(html[data-reduce-motion]) .skg-hero,
:global(html[data-reduce-motion]) .skg-item,
:global(html[data-reduce-motion]) .skg-quote-row { transition: none; }
[data-motion='off'] .skg-hero,
[data-motion='off'] .skg-item,
[data-motion='off'] .skg-quote-row { transition: none; }
</style>
