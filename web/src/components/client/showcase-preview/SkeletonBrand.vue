<!--
  SkeletonBrand — REQ-045 I08 门面骨架试样之二：独立品牌官网
  结构特征：左右分屏首屏 + 章节锚点导航 + 流程与服务说明。
  仅消费 showcase-preview/sampleFixture.ts 的脱敏 ShowcaseSampleData，零真实数据。
-->
<template>
  <div class="skb-root">
    <!-- 章节锚点导航 -->
    <nav class="skb-nav" :aria-label="$t('showcasePreview.brand.navLabel')">
      <a class="skb-nav-link" href="#skb-works">{{ $t('showcasePreview.brand.navWorks') }}</a>
      <a class="skb-nav-link" href="#skb-pricing">{{ $t('showcasePreview.brand.navPricing') }}</a>
      <a class="skb-nav-link" href="#skb-process">{{ $t('showcasePreview.brand.navProcess') }}</a>
      <a class="skb-nav-link" href="#skb-rules">{{ $t('showcasePreview.brand.navRules') }}</a>
    </nav>

    <!-- 首屏：左右分屏（窄屏上下堆叠） -->
    <header class="skb-hero">
      <div class="skb-hero-copy">
        <p class="skb-eyebrow">{{ $t('showcasePreview.brand.eyebrow') }}</p>
        <h2 class="skb-name">{{ $t(sample.nicknameKey) }}</h2>
        <p class="skb-status" :data-status="sample.status">{{ $t(sample.statusKey) }}</p>
        <p class="skb-bio">{{ $t(sample.bioKey) }}</p>
        <p class="skb-service">{{ $t('showcasePreview.brand.serviceBody') }}</p>
      </div>
      <div class="skb-hero-art">
        <img class="skb-hero-img" :src="hero.image" :alt="$t(hero.titleKey)" />
      </div>
    </header>

    <!-- 作品章节 -->
    <section id="skb-works" class="skb-section" :aria-label="$t('showcasePreview.brand.worksTitle')">
      <h3 class="skb-section-title">{{ $t('showcasePreview.brand.worksTitle') }}</h3>
      <ul class="skb-works">
        <li
          v-for="art in sample.artworks"
          :key="art.id"
          class="skb-work"
          :data-artwork-id="art.id"
        >
          <img class="skb-work-img" :src="art.image" :alt="$t(art.titleKey)" />
          <p class="skb-work-cap">{{ $t(art.titleKey) }}</p>
        </li>
      </ul>
    </section>

    <!-- 报价章节 -->
    <section id="skb-pricing" class="skb-section" :aria-label="$t('showcasePreview.brand.pricingTitle')">
      <h3 class="skb-section-title">{{ $t('showcasePreview.brand.pricingTitle') }}</h3>
      <ul class="skb-tiers">
        <li v-for="tier in sample.tiers" :key="tier.id" class="skb-tier" :data-price-cents="tier.priceCents">
          <p class="skb-tier-name">{{ $t(tier.nameKey) }}</p>
          <p class="skb-tier-note">{{ $t(tier.noteKey) }}</p>
          <p class="skb-tier-meta">
            <span class="skb-tier-price">{{ formatPrice(tier.priceCents) }}</span>
            <span class="skb-tier-days">{{ $t('showcasePreview.shared.workDays', { n: tier.workDays }) }}</span>
          </p>
        </li>
      </ul>
    </section>

    <!-- 委托流程章节 -->
    <section id="skb-process" class="skb-section" :aria-label="$t('showcasePreview.brand.processTitle')">
      <h3 class="skb-section-title">{{ $t('showcasePreview.brand.processTitle') }}</h3>
      <ol class="skb-steps">
        <li v-for="step in sample.steps" :key="step.id" class="skb-step">
          <p class="skb-step-name">{{ $t(step.nameKey) }}</p>
          <p class="skb-step-note">{{ $t(step.noteKey) }}</p>
        </li>
      </ol>
    </section>

    <!-- 公开规则章节 -->
    <section id="skb-rules" class="skb-section" :aria-label="$t('showcasePreview.brand.rulesTitle')">
      <h3 class="skb-section-title">{{ $t('showcasePreview.brand.rulesTitle') }}</h3>
      <ul class="skb-rules">
        <li v-for="key in sample.ruleKeys" :key="key" class="skb-rule">{{ $t(key) }}</li>
      </ul>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { PropType } from 'vue'
import { formatYuanTrimmed } from '../../../utils/money'
import type { ShowcaseSampleData } from './sampleFixture'

const props = defineProps({
  sample: { type: Object as PropType<ShowcaseSampleData>, required: true }
})

const hero = computed(() => props.sample.artworks[0])

function formatPrice(cents: number): string {
  return formatYuanTrimmed(cents)
}
</script>

<style scoped>
.skb-root {
  max-width: 1040px;
  margin: 0 auto;
  padding: var(--sp-4);
  background: var(--pal-surface);
  color: var(--pal-text);
}

/* 章节锚点导航 */
.skb-nav {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-2) var(--sp-4);
  padding: var(--sp-2) 0;
  border-bottom: 1px solid var(--pal-border);
}
.skb-nav-link {
  min-height: 44px;
  display: inline-flex;
  align-items: center;
  font-size: var(--fs-body);
  color: var(--pal-text-dim);
  text-decoration: none;
  letter-spacing: 1px;
  transition: color var(--dur-fast) var(--ease-out);
}
.skb-nav-link:hover { color: var(--color-primary); }

/* 首屏分屏 */
.skb-hero {
  display: grid;
  grid-template-columns: minmax(0, 5fr) minmax(0, 6fr);
  gap: var(--sp-6);
  align-items: center;
  padding: var(--sp-7) var(--sp-2);
}
.skb-eyebrow { font-size: var(--fs-eyebrow); letter-spacing: 4px; color: var(--color-primary); }
.skb-name { margin: var(--sp-2) 0 var(--sp-1); font-family: var(--font-display); font-size: var(--fs-page-title); }
.skb-status { font-size: var(--fs-aux); color: var(--color-success); }
.skb-bio { margin-top: var(--sp-3); line-height: 1.8; color: var(--pal-text-dim); }
.skb-service {
  margin-top: var(--sp-4);
  padding: var(--sp-3);
  border-left: 3px solid var(--color-primary);
  background: var(--color-primary-soft);
  line-height: 1.7;
  font-size: var(--fs-body);
}
.skb-hero-art { border: 1px solid var(--pal-border); background: var(--pal-bg); }
.skb-hero-img { display: block; width: 100%; height: auto; aspect-ratio: 4 / 5; object-fit: cover; }

/* 章节通用 */
.skb-section { padding: var(--sp-6) var(--sp-2); border-top: 1px solid var(--pal-border); }
.skb-section-title {
  font-family: var(--font-display);
  font-size: var(--fs-section);
  margin-bottom: var(--sp-4);
}

/* 作品网格 */
.skb-works {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--sp-4);
}
.skb-work { margin: 0; border: 1px solid var(--pal-border); background: var(--pal-bg); }
.skb-work-img { display: block; width: 100%; height: auto; aspect-ratio: 4 / 5; object-fit: cover; }
.skb-work-cap { padding: var(--sp-2) var(--sp-3); font-size: var(--fs-aux); color: var(--pal-text-dim); }

/* 报价章节 */
.skb-tiers {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--sp-4);
}
.skb-tier { margin: 0; padding: var(--sp-4); border: 1px solid var(--pal-border); background: var(--pal-bg); }
.skb-tier-name { font-size: var(--fs-body); font-weight: 600; }
.skb-tier-note { margin-top: var(--sp-2); font-size: var(--fs-aux); line-height: 1.6; color: var(--pal-text-dim); }
.skb-tier-meta { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--sp-2) var(--sp-3); margin-top: var(--sp-3); }
.skb-tier-price { font-family: var(--font-display); font-size: var(--fs-section); color: var(--color-primary); }
.skb-tier-days { font-size: var(--fs-aux); color: var(--pal-text-dim); }

/* 流程步骤 */
.skb-steps { list-style: none; counter-reset: skbstep; margin: 0; padding: 0; }
.skb-step { position: relative; padding: var(--sp-3) var(--sp-2) var(--sp-3) var(--sp-7); counter-increment: skbstep; }
.skb-step::before {
  content: counter(skbstep);
  position: absolute;
  left: 0;
  top: var(--sp-3);
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  border: 1px solid var(--color-primary);
  color: var(--color-primary);
  font-size: var(--fs-aux);
}
.skb-step-name { font-size: var(--fs-body); font-weight: 600; }
.skb-step-note { margin-top: 2px; font-size: var(--fs-aux); color: var(--pal-text-dim); }

/* 公开规则 */
.skb-rules { list-style: none; margin: 0; padding: 0; }
.skb-rule { padding: var(--sp-2) 0; font-size: var(--fs-body); border-bottom: 1px dashed var(--pal-border); }

/* 响应式：768 以下分屏堆叠、作品收两列、报价收单列；390 以下作品收单列 */
@media (max-width: 768px) {
  .skb-hero { grid-template-columns: minmax(0, 1fr); gap: var(--sp-4); padding: var(--sp-5) 0; }
  .skb-works { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .skb-tiers { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 390px) {
  .skb-works { grid-template-columns: minmax(0, 1fr); }
  .skb-nav { gap: var(--sp-1) var(--sp-3); }
}

/* 无障碍：系统减少动态效果 / 站点级 [data-reduce-motion] / 本原型开关（[data-motion='off'] 由父级切换器挂） */
@media (prefers-reduced-motion: reduce) {
  .skb-nav-link { transition: none; }
}
:global(html[data-reduce-motion]) .skb-nav-link { transition: none; }
[data-motion='off'] .skb-nav-link { transition: none; }
</style>
