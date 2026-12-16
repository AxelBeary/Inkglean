<!--
  SkeletonShop — REQ-045 I08 门面骨架试样之三：商品橱窗
  结构特征：分类筛选 + 套餐价格卡片网格 + 起价/排期/立即选款入口。
  仅消费 showcase-preview/sampleFixture.ts 的脱敏 ShowcaseSampleData，零真实数据。
-->
<template>
  <div class="skm-root">
    <header class="skm-head">
      <p class="skm-eyebrow">{{ $t('showcasePreview.shop.eyebrow') }}</p>
      <h2 class="skm-name">{{ $t(sample.nicknameKey) }}</h2>
      <p class="skm-status" :data-status="sample.status">{{ $t(sample.statusKey) }}</p>
    </header>

    <!-- 入口条：起价 / 排期 / 立即选款 -->
    <section class="skm-entry" :aria-label="$t('showcasePreview.shop.entryCta')">
      <p class="skm-entry-item">
        <span class="skm-entry-k">{{ $t('showcasePreview.shop.entryPrice') }}</span>
        <span class="skm-entry-v skm-entry-price">{{ formatPrice(minPriceCents) }}</span>
      </p>
      <p class="skm-entry-item">
        <span class="skm-entry-k">{{ $t('showcasePreview.shop.entrySchedule') }}</span>
        <span class="skm-entry-v">{{ $t(sample.scheduleKey) }}</span>
      </p>
      <button type="button" class="skm-entry-cta" :data-price-cents="minPriceCents">
        {{ $t('showcasePreview.shop.entryCta') }}
      </button>
    </section>

    <!-- 分类筛选 -->
    <section class="skm-filters" :aria-label="$t('showcasePreview.shop.filterLabel')">
      <button
        type="button"
        class="skm-chip"
        :class="{ 'is-active': activeCategory === 'all' }"
        :aria-pressed="activeCategory === 'all' ? 'true' : 'false'"
        data-category="all"
        @click="activeCategory = 'all'"
      >
        {{ $t('showcasePreview.shop.filterAll') }}
      </button>
      <button
        v-for="cat in SAMPLE_CATEGORIES"
        :key="cat"
        type="button"
        class="skm-chip"
        :class="{ 'is-active': activeCategory === cat }"
        :aria-pressed="activeCategory === cat ? 'true' : 'false'"
        :data-category="cat"
        @click="activeCategory = cat"
      >
        {{ $t(SAMPLE_CATEGORY_KEYS[cat]) }}
      </button>
    </section>

    <!-- 示例作品条：与画廊/品牌同口径展示全部作品（按分类筛选联动） -->
    <ul class="skm-arts" :aria-label="$t('showcasePreview.shared.artworks')">
      <li
        v-for="art in filteredArtworks"
        :key="art.id"
        class="skm-art"
        :data-artwork-id="art.id"
      >
        <img class="skm-art-img" :src="art.image" :alt="$t(art.titleKey)" />
        <span class="skm-art-cap">{{ $t(art.titleKey) }}</span>
      </li>
    </ul>

    <!-- 价格卡片网格：作品缩图 + 套餐报价 -->
    <ul class="skm-cards" :aria-label="$t('showcasePreview.shop.entryCta')">
      <li
        v-for="tier in filteredTiers"
        :key="tier.id"
        class="skm-card"
        :data-price-cents="tier.priceCents"
        :data-category="tier.category"
      >
        <img
          class="skm-card-img"
          :src="artworkOf(tier.id).image"
          :alt="$t(artworkOf(tier.id).titleKey)"
        />
        <div class="skm-card-body">
          <p class="skm-card-name">{{ $t(tier.nameKey) }}</p>
          <p class="skm-card-note">{{ $t(tier.noteKey) }}</p>
          <p class="skm-card-meta">
            <span class="skm-card-price">{{ formatPrice(tier.priceCents) }}</span>
            <span class="skm-card-days">{{ $t('showcasePreview.shared.workDays', { n: tier.workDays }) }}</span>
          </p>
          <button type="button" class="skm-card-pick" :data-price-cents="tier.priceCents">
            {{ $t('showcasePreview.shop.pick') }}
          </button>
        </div>
      </li>
    </ul>

    <!-- 空筛选兜底（当前脱敏素材每个分类都有套餐，仅作结构保险） -->
    <p v-if="filteredTiers.length === 0" class="skm-empty">{{ $t('showcasePreview.shop.filterAll') }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { PropType } from 'vue'
import { formatYuanTrimmed } from '../../../utils/money'
import { SAMPLE_CATEGORIES, SAMPLE_CATEGORY_KEYS } from './sampleFixture'
import type { ShowcaseSampleData, SampleCategory, SampleArtwork } from './sampleFixture'

const props = defineProps({
  sample: { type: Object as PropType<ShowcaseSampleData>, required: true }
})

/** 当前筛选分类（'all' 或具体分类） */
const activeCategory = ref<'all' | SampleCategory>('all')

const filteredTiers = computed(() => {
  if (activeCategory.value === 'all') return props.sample.tiers
  return props.sample.tiers.filter(tier => tier.category === activeCategory.value)
})

const filteredArtworks = computed(() => {
  if (activeCategory.value === 'all') return props.sample.artworks
  return props.sample.artworks.filter(art => art.category === activeCategory.value)
})

const minPriceCents = computed(() =>
  props.sample.tiers.reduce((min, tier) => (tier.priceCents < min ? tier.priceCents : min), Number.MAX_SAFE_INTEGER)
)

/** 取套餐 id 对应的示例作品（fixture 中 tierId 一一关联；缺关联时退回首件，类型上不悬空） */
function artworkOf(tierId: string): SampleArtwork {
  return (
    props.sample.artworks.find(art => art.tierId === tierId) ?? props.sample.artworks[0]
  )
}

function formatPrice(cents: number): string {
  return formatYuanTrimmed(cents)
}
</script>

<style scoped>
.skm-root {
  max-width: 1000px;
  margin: 0 auto;
  padding: var(--sp-4);
  background: var(--pal-bg);
  color: var(--pal-text);
}

.skm-head { text-align: center; margin-bottom: var(--sp-4); }
.skm-eyebrow { font-size: var(--fs-eyebrow); letter-spacing: 4px; color: var(--color-primary); }
.skm-name { margin: var(--sp-2) 0 var(--sp-1); font-family: var(--font-display); font-size: var(--fs-page-title); }
.skm-status { font-size: var(--fs-aux); color: var(--color-success); }

/* 入口条 */
.skm-entry {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-3) var(--sp-5);
  padding: var(--sp-3) var(--sp-4);
  border: 1px solid var(--pal-border);
  background: var(--pal-surface);
  border-radius: var(--radius-mid, 12px);
}
.skm-entry-item { display: flex; align-items: baseline; gap: var(--sp-2); margin: 0; }
.skm-entry-k { font-size: var(--fs-eyebrow); letter-spacing: 2px; color: var(--pal-text-dim); }
.skm-entry-v { font-size: var(--fs-body); }
.skm-entry-price { font-family: var(--font-display); color: var(--color-primary); font-size: var(--fs-section); }
.skm-entry-cta {
  margin-left: auto;
  min-height: 44px;
  padding: 0 var(--sp-4);
  border: none;
  border-radius: var(--radius-mid, 12px);
  background: var(--color-primary);
  color: var(--pal-surface);
  font-size: var(--fs-body);
  cursor: pointer;
  transition: filter var(--dur-fast) var(--ease-out);
}
.skm-entry-cta:hover { filter: brightness(1.08); }

/* 分类筛选 */
.skm-filters {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-2);
  margin: var(--sp-5) 0;
}
.skm-chip {
  min-height: 44px;
  padding: 0 var(--sp-4);
  border: 1px solid var(--pal-border);
  border-radius: 999px;
  background: var(--pal-surface);
  color: var(--pal-text-dim);
  font-size: var(--fs-body);
  cursor: pointer;
  transition: border-color var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out);
}
.skm-chip.is-active { border-color: var(--color-primary); color: var(--color-primary); }

.skm-arts {
  list-style: none;
  margin: 0 0 var(--sp-5);
  padding: 0;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--sp-3);
}
.skm-art { margin: 0; border: 1px solid var(--pal-border); background: var(--pal-surface); }
.skm-art-img { display: block; width: 100%; height: auto; aspect-ratio: 4 / 5; object-fit: cover; }
.skm-art-cap { display: block; padding: var(--sp-2); font-size: var(--fs-aux); color: var(--pal-text-dim); text-align: center; }

/* 价格卡片网格 */
.skm-cards {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--sp-4);
}
.skm-card {
  margin: 0;
  border: 1px solid var(--pal-border);
  background: var(--pal-surface);
  overflow: hidden;
  transition: box-shadow var(--dur-mid) var(--ease-out);
}
.skm-card:hover { box-shadow: var(--shadow-card-hover); }
.skm-card-img { display: block; width: 100%; height: auto; aspect-ratio: 4 / 5; object-fit: cover; }
.skm-card-body { padding: var(--sp-3) var(--sp-4) var(--sp-4); }
.skm-card-name { font-size: var(--fs-body); font-weight: 600; }
.skm-card-note { margin-top: var(--sp-2); font-size: var(--fs-aux); line-height: 1.6; color: var(--pal-text-dim); }
.skm-card-meta { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--sp-2) var(--sp-3); margin-top: var(--sp-3); }
.skm-card-price { font-family: var(--font-display); font-size: var(--fs-section); color: var(--color-primary); }
.skm-card-days { font-size: var(--fs-aux); color: var(--pal-text-dim); }
.skm-card-pick {
  width: 100%;
  min-height: 44px;
  margin-top: var(--sp-3);
  border: 1px solid var(--color-primary);
  border-radius: var(--radius-mid, 12px);
  background: var(--color-primary-soft);
  color: var(--color-primary);
  font-size: var(--fs-body);
  cursor: pointer;
  transition: filter var(--dur-fast) var(--ease-out);
}
.skm-card-pick:hover { filter: brightness(1.05); }

.skm-empty { padding: var(--sp-5) 0; text-align: center; color: var(--pal-text-dim); }

/* 响应式：768 以下卡片收两列；390 以下收单列 */
@media (max-width: 768px) {
  .skm-cards { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .skm-arts { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .skm-entry-cta { margin-left: 0; flex: 1 1 100%; }
}
@media (max-width: 390px) {
  .skm-cards { grid-template-columns: minmax(0, 1fr); }
  .skm-arts { grid-template-columns: minmax(0, 1fr); }
  .skm-entry { gap: var(--sp-2) var(--sp-3); }
}

/* 无障碍：系统减少动态效果 / 站点级 [data-reduce-motion] / 本原型开关（[data-motion='off'] 由父级切换器挂） */
@media (prefers-reduced-motion: reduce) {
  .skm-card, .skm-chip, .skm-entry-cta, .skm-card-pick { transition: none; }
}
:global(html[data-reduce-motion]) .skm-card,
:global(html[data-reduce-motion]) .skm-chip,
:global(html[data-reduce-motion]) .skm-entry-cta,
:global(html[data-reduce-motion]) .skm-card-pick { transition: none; }
[data-motion='off'] .skm-card,
[data-motion='off'] .skm-chip,
[data-motion='off'] .skm-entry-cta,
[data-motion='off'] .skm-card-pick { transition: none; }
</style>
