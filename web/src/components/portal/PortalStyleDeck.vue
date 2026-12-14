<template>
  <!-- 右侧「现代多元画风」切片卡。
       有代表作的槽位 = 可点击的画师卡（真图 + 画师名，点进主页）；其余槽位仍是纯装饰的渐变卡（aria-hidden）。
       数据来自展示位（管理员在后台编排的前几位画师），本组件只管渲染，不自己请求数据。
       外层管位置与悬停收放，内层 .style-card__inner 承载静置异步缓漂，彻底解耦零跳变。 -->
  <div class="style-deck">
    <template v-for="slot in slots" :key="slot.id">
      <a
        v-if="slot.item && slot.item.cover"
        class="style-card style-card--link"
        :class="slot.id"
        :href="artistHref(slot.item.subdomain)"
        :aria-label="$t('portal.cardOpenLabel', { name: slot.item.name })"
        @click="onOpen($event, slot.item.subdomain)"
      >
        <div class="style-card__inner">
          <div class="style-card__swatch">
            <img
              :key="slot.item.cover.imagePath"
              :src="'/uploads/' + slot.item.cover.imagePath"
              alt=""
              decoding="async"
              draggable="false"
              @error="failedCovers.add(slot.item.cover.imagePath)"
            />
          </div>
          <div class="style-card__tag">
            <span>{{ slot.item.name }}</span>
            <i class="style-card__dot"></i>
          </div>
        </div>
      </a>
      <div v-else class="style-card" :class="slot.id" aria-hidden="true">
        <div class="style-card__inner">
          <div class="style-card__swatch"></div>
          <div class="style-card__tag">
            <span>{{ $t(slot.key) }}</span>
            <i class="style-card__dot"></i>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onUnmounted, reactive, ref } from 'vue'
import type { PortalHeroCard } from './types'

const props = withDefaults(defineProps<{
  /** 已确认有代表作的展示位画师（按 rank 升序）；多于槽位数的忽略，少于的由渐变卡补齐 */
  cards?: PortalHeroCard[]
}>(), { cards: () => [] })

const emit = defineEmits<{ (e: 'open', subdomain: string): void }>()

const CARDS = [
  { id: 'sc-1', key: 'portal.styleCard1' },
  { id: 'sc-2', key: 'portal.styleCard2' },
  { id: 'sc-3', key: 'portal.styleCard3' },
  { id: 'sc-4', key: 'portal.styleCard4' }
] as const

// 只在有空间交互时创建链接和图片，避免隐藏的原图请求和不可见的焦点。
const viewport = window.matchMedia?.('(min-width: 1181px) and (min-height: 821px)')
const interactive = ref(viewport?.matches ?? false)
function syncViewport() {
  interactive.value = viewport.matches
}
viewport?.addEventListener('change', syncViewport)
onUnmounted(() => viewport?.removeEventListener('change', syncViewport))

const failedCovers = reactive(new Set<string>())
const slots = computed(() => CARDS.map((card, index) => {
  const item = interactive.value ? props.cards[index] : null
  const path = item?.cover?.imagePath
  return { ...card, item: path && !failedCovers.has(path) ? item : null }
}))

function artistHref(subdomain: string): string {
  return `/artist/${encodeURIComponent(subdomain)}`
}

/** 普通左键走 SPA 路由；带修饰键 / 非左键放行给浏览器（新标签页打开等） */
function onOpen(e: MouseEvent, subdomain: string): void {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
  e.preventDefault()
  emit('open', subdomain)
}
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
  will-change: transform, opacity;
  transition: transform 0.5s var(--pt-ease), opacity 0.4s var(--pt-ease);
}
.style-card__inner {
  border-radius: var(--r-card);
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(255, 255, 255, 0.055);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  padding: 8px;
  box-shadow: 0 20px 48px -18px rgba(0, 0, 0, 0.72);
  will-change: transform;
  transition: border-color 0.36s ease, box-shadow 0.4s ease;
}
.style-card__swatch {
  border-radius: var(--r-line);
  position: relative;
  overflow: hidden;
}
.style-card__swatch img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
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
  color: rgba(246, 244, 239, 0.88);
}
.style-card__tag span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.style-card__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex: 0 0 auto;
}

/* 只有可交互的画师卡需要高于分栏内容层。 */
.style-card--link {
  display: block;
  color: inherit;
  text-decoration: none;
  -webkit-tap-highlight-color: transparent;
}
.style-card--link:focus-visible {
  outline: 2px solid var(--pt-jade-lite);
  outline-offset: 4px;
  border-radius: var(--r-card);
}
@media (min-height: 821px) {
  .style-deck { z-index: 5; }
  .style-card--link { pointer-events: auto; cursor: pointer; }
}
@media (hover: hover) {
  .style-card--link:hover .style-card__inner {
    border-color: rgba(255, 255, 255, 0.5);
    box-shadow: 0 24px 56px -16px rgba(0, 0, 0, 0.8), 0 0 0 1px rgba(95, 209, 196, 0.4);
  }
}

@keyframes style-float-a {
  0%, 100% { transform: translate3d(0, 0, 0); }
  50% { transform: translate3d(0, -7px, 0); }
}
@keyframes style-float-b {
  0%, 100% { transform: translate3d(0, 0, 0); }
  50% { transform: translate3d(0, 6px, 0); }
}

.sc-1 { top: 96px; right: 48px; width: 152px; opacity: 0.84; transform: translate3d(0, 0, 0) rotate(5deg); transition-delay: 0ms; }
.sc-1 .style-card__inner { animation: style-float-a 6.2s ease-in-out infinite; }
.sc-1 .style-card__swatch { height: 100px; background: linear-gradient(135deg, #ff8f70 0%, #c85b8e 52%, #4a3f78 100%); }
.sc-1 .style-card__dot { background: #ff9f7f; }

.sc-2 { top: 128px; right: 222px; width: 132px; opacity: 0.7; transform: translate3d(0, 0, 0) rotate(-6deg); transition-delay: 35ms; }
.sc-2 .style-card__inner { animation: style-float-b 7s ease-in-out 0.8s infinite; }
.sc-2 .style-card__swatch { height: 82px; background: linear-gradient(145deg, #64e4d6 0%, #3d8bd6 58%, #3c4690 100%); }
.sc-2 .style-card__dot { background: #64e4d6; }

.sc-3 { bottom: 104px; right: 52px; width: 156px; opacity: 0.82; transform: translate3d(0, 0, 0) rotate(-4deg); transition-delay: 65ms; }
.sc-3 .style-card__inner { animation: style-float-a 7.6s ease-in-out 1.4s infinite; }
.sc-3 .style-card__swatch {
  height: 96px;
  background:
    radial-gradient(circle at 25% 30%, rgba(255, 200, 170, 0.85), transparent 55%),
    radial-gradient(circle at 80% 70%, rgba(164, 146, 245, 0.9), transparent 60%),
    linear-gradient(135deg, #e8c7e0 0%, #9886d8 100%);
}
.sc-3 .style-card__dot { background: #c5b4ff; }

.sc-4 { bottom: 116px; right: 234px; width: 126px; opacity: 0.66; transform: translate3d(0, 0, 0) rotate(4deg); transition-delay: 95ms; }
.sc-4 .style-card__inner { animation: style-float-b 6.6s ease-in-out 0.4s infinite; }
.sc-4 .style-card__swatch {
  height: 76px;
  background:
    linear-gradient(90deg, rgba(255, 255, 255, 0.12) 1px, transparent 1px),
    linear-gradient(rgba(255, 255, 255, 0.12) 1px, transparent 1px),
    linear-gradient(135deg, #2d8a7b 0%, #1d4e68 65%, #16263d 100%);
  background-size: 12px 12px, 12px 12px, 100% 100%;
}
.sc-4 .style-card__dot { background: #5fd1c4; }

/* 真图卡：画面是主角，比装饰态更亮（悬停/聚焦联动态在 PortalSplit 里统一覆盖） */
.style-card--link.sc-1 { opacity: 0.96; }
.style-card--link.sc-2 { opacity: 0.92; }
.style-card--link.sc-3 { opacity: 0.96; }
.style-card--link.sc-4 { opacity: 0.9; }

@media (max-width: 1180px), (max-height: 500px) {
  .style-deck { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .style-card,
  .style-card__inner {
    transition-duration: 0.01ms;
    animation: none;
  }
}
</style>
