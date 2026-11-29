<template>
  <!-- 展示位单块：作品占位 + 画师名 + 状态点 + 起价。
       `#art` 具名插槽 = 真图接口的替换点（本卡先渲染 ShowcaseArtPlaceholder）。
       整块是一个 router-link：键盘 Enter 直接进画师主页，不需要额外焦点管理。 -->
  <router-link
    class="tile"
    :to="to"
    :aria-label="ariaLabel"
    :class="{ 'tile--hide-sm': hideOnPhone }"
  >
    <slot name="art">
      <ShowcaseArtPlaceholder :label="artLabel" :tone="tone" :ratio="ratio" />
    </slot>
    <div class="tile-meta">
      <p class="tile-name">
        <i class="dot" :class="'dot--' + artist.status" aria-hidden="true"></i>
        <span>{{ artist.name }}</span>
      </p>
      <p class="tile-price">{{ priceText }}</p>
    </div>
  </router-link>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import ShowcaseArtPlaceholder from './ShowcaseArtPlaceholder.vue'
import type { ShowcaseItem } from '../../api/types'

const props = withDefaults(
  defineProps<{
    artist: ShowcaseItem
    /** 块序号（0 起）：决定三档渐变与三种比例，形成瀑布流的错落 */
    index?: number
    /**
     * 手机上是否隐藏。
     * ⚠ 卡面明确：多的**隐藏不是删**（桌面 9 条、手机 6 条）——用 CSS 的 display:none 而非 v-if，
     * DOM 里仍然在，读屏/SEO/测试都能看到 9 条。
     */
    hideOnPhone?: boolean
  }>(),
  { index: 0, hideOnPhone: false }
)

const { t } = useI18n()

/** 三档循环：i%3 决定渐变档与比例档，视觉稿 .g1/.g2/.g3 × .h1/.h2/.h3 */
const tone = computed(() => ((props.index % 3) + 1) as 1 | 2 | 3)
const RATIOS = ['h1', 'h2', 'h3'] as const
const ratio = computed(() => RATIOS[props.index % 3])

/**
 * 画风短语：仅当 bio 为简短画风词（≤8 字，如「厚涂 · 冷色」「赛璐璐 · 立绘」）时居中渲染；
 * 长句简介（如「擅长日系头像和半身像」）或空 bio 不塞进大号衬线标题，让三档纸墨渐变本身作为占位主体。
 */
const MAX_ART_LABEL_LEN = 8
const artLabel = computed(() => {
  const raw = (props.artist.bio ?? '').trim()
  return raw.length > 0 && raw.length <= MAX_ART_LABEL_LEN ? raw : ''
})

/** 起价：展示位 DTO 本卡不含价格（真价目走 /api/public/styles），先按状态给可约性文案 */
const priceText = computed(() =>
  props.artist.status === 'open' ? t('portal.showcase.priceOnPage') : t('portal.showcase.' + props.artist.status)
)

const to = computed(() => '/artist/' + props.artist.subdomain)

/** 可访问名含状态：与 LandingArtistCard 同口径（P1-3 可约性必须被读屏听到） */
const ariaLabel = computed(
  () => props.artist.name + ' · ' + t('common.status.' + props.artist.status)
)
</script>

<style scoped>
.tile {
  /* 瀑布流靠 break-inside 防跨列断裂；桌面列的间距由墙的 column-gap 给 */
  break-inside: avoid;
  display: block;
  margin: 0 0 16px;
  border-radius: var(--r-card);
  overflow: hidden;
  border: 1px solid var(--border-color);
  background: var(--bg-card);
  text-decoration: none;
  /* T 波纪律：hover 位移已按门面页口径允许（视觉稿给了 translateY(-3px)），
     但 reduce-motion 下必须归零 */
  transition: transform var(--dur-mid) var(--ease-out), box-shadow var(--dur-mid);
}
@media (prefers-reduced-motion: reduce) {
  .tile { transition: none; }
  .tile:hover { transform: none; }
}
.tile:hover {
  transform: translateY(-3px);
  box-shadow: var(--shadow-card-hover);
}
.tile:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}
.tile-meta {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 16px;
}
.tile-name {
  display: inline-flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
  margin: 0;
  font-size: 13.5px;
  line-height: 1.4;
  font-weight: 600;
  color: var(--text-primary);
}
.tile-name span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex: 0 0 auto;
  display: inline-block;
  align-self: center;
}
/* 状态色走 theme.css 既有功能色（石绿/藤黄/朱砂，issue #73-1 口径），不新增色值 */
.dot--open { background: var(--color-success); }
.dot--full { background: var(--color-warning); }
.dot--break { background: var(--color-info); }
.dot--hidden { background: var(--color-info); }
.tile-price {
  flex: 0 0 auto;
  margin: 0;
  font-size: 11.5px;
  line-height: 1.4;
  color: var(--text-secondary);
}

/* 手机：2 列等高网格下，块高由网格行决定，margin 交给 gap */
@media (max-width: 520px) {
  .tile {
    margin: 0;
    border-radius: var(--r-card);
  }
  .tile-meta {
    padding: 8px 12px;
    flex-wrap: wrap;
    gap: 4px 8px;
  }
  .tile-name { font-size: 12px; }
  .tile-price { font-size: 10.5px; }
  /* 桌面 9 条 → 手机 6 条：多出来的隐藏，不删 DOM */
  .tile--hide-sm { display: none; }
}
</style>
