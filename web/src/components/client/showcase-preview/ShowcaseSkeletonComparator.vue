<!--
  ShowcaseSkeletonComparator — REQ-045 I08 / T14：三种门面骨架切换对比器
  顶部骨架切换栏（role="tablist"，方向键 / Tab / Enter 可达）+ 减少动效一键开关。
  三种骨架消费同一份脱敏 ShowcaseSampleData，仅用于对比浏览路径，不接入真实数据。
-->
<template>
  <div class="skc-root" :data-motion="motionOff ? 'off' : 'on'">
    <header class="skc-head">
      <p class="skc-note">{{ $t('showcasePreview.note') }}</p>

      <!-- 骨架切换栏 -->
      <div
        class="skc-tabs"
        role="tablist"
        :aria-label="$t('showcasePreview.tablistLabel')"
        @keydown="onTablistKeydown"
      >
        <button
          v-for="(id, index) in TAB_IDS"
          :key="id"
          :ref="el => setTabRef(index, el)"
          type="button"
          role="tab"
          class="skc-tab"
          :class="{ 'is-active': activeId === id }"
          :data-skeleton="id"
          :aria-selected="activeId === id ? 'true' : 'false'"
          :tabindex="activeId === id ? 0 : -1"
          @click="activate(id)"
        >
          {{ $t(TAB_LABEL_KEYS[id]) }}
        </button>
      </div>

      <!-- 减少动效一键开关 -->
      <button
        type="button"
        class="skc-motion"
        :aria-pressed="motionOff ? 'true' : 'false'"
        @click="motionOff = !motionOff"
      >
        {{ $t(motionOff ? 'showcasePreview.motion.on' : 'showcasePreview.motion.off') }}
      </button>
    </header>

    <!-- 当前骨架：三种组件消费同一份脱敏素材 -->
    <div class="skc-panel" role="tabpanel" :data-active-skeleton="activeId">
      <Transition name="skc-swap" mode="out-in">
        <SkeletonGallery v-if="activeId === 'gallery'" key="gallery" :sample="sample" />
        <SkeletonBrand v-else-if="activeId === 'brand'" key="brand" :sample="sample" />
        <SkeletonShop v-else key="shop" :sample="sample" />
      </Transition>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import SkeletonGallery from './SkeletonGallery.vue'
import SkeletonBrand from './SkeletonBrand.vue'
import SkeletonShop from './SkeletonShop.vue'
import { SHOWCASE_SAMPLE } from './sampleFixture'
import type { ShowcaseSampleData, SkeletonId } from './sampleFixture'

/** 三种骨架的固定切换顺序（与 role="tablist" 一一对应） */
const TAB_IDS: readonly SkeletonId[] = ['gallery', 'brand', 'shop']

/** 骨架 → 切换栏文案键（静态键，check:i18n 可静态扫描） */
const TAB_LABEL_KEYS: Readonly<Record<SkeletonId, string>> = {
  gallery: 'showcasePreview.tabs.gallery',
  brand: 'showcasePreview.tabs.brand',
  shop: 'showcasePreview.tabs.shop'
}

/** 默认消费本目录脱敏素材；也接受外部注入同形状素材与可选受控骨架 id */
const props = withDefaults(
  defineProps<{ sample?: ShowcaseSampleData; modelValue?: SkeletonId }>(),
  { sample: () => SHOWCASE_SAMPLE, modelValue: undefined }
)
const emit = defineEmits<{ 'update:modelValue': [value: SkeletonId] }>()

const activeId = ref<SkeletonId>(props.modelValue ?? 'gallery')
watch(() => props.modelValue, (v) => {
  if (v && v !== activeId.value) activeId.value = v
})
const motionOff = ref(false)

const tabRefs: (HTMLButtonElement | null)[] = []
function setTabRef(index: number, el: unknown) {
  tabRefs[index] = el instanceof HTMLButtonElement ? el : null
}

function activate(id: SkeletonId): void {
  activeId.value = id
  emit('update:modelValue', id)
}

/** 方向键 / Home / End 在 tablist 内移动焦点（无障碍键盘切换路径） */
function onTablistKeydown(event: KeyboardEvent): void {
  const current = TAB_IDS.indexOf(activeId.value)
  let next: number
  if (event.key === 'ArrowRight') next = (current + 1) % TAB_IDS.length
  else if (event.key === 'ArrowLeft') next = (current - 1 + TAB_IDS.length) % TAB_IDS.length
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = TAB_IDS.length - 1
  else return
  event.preventDefault()
  const targetId = TAB_IDS[next]
  if (targetId === undefined) return
  activate(targetId)
  tabRefs[next]?.focus()
}
</script>

<style scoped>
.skc-root {
  max-width: 1120px;
  margin: 0 auto;
  padding: var(--sp-4);
  color: var(--pal-text);
}

.skc-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-3) var(--sp-4);
  margin-bottom: var(--sp-5);
}
.skc-note { flex: 1 1 260px; margin: 0; font-size: var(--fs-aux); color: var(--pal-text-dim); }

.skc-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-2);
  padding: var(--sp-2);
  border: 1px solid var(--pal-border);
  border-radius: var(--radius-mid, 12px);
  background: var(--pal-surface);
}
.skc-tab {
  min-height: 44px;
  padding: 0 var(--sp-4);
  border: none;
  border-radius: var(--radius-mid, 12px);
  background: transparent;
  color: var(--pal-text-dim);
  font-size: var(--fs-body);
  cursor: pointer;
  transition: background var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out),
    transform var(--dur-fast) var(--ease-out);
}
.skc-tab:active { transform: scale(0.98); }
.skc-tab.is-active { background: var(--color-primary); color: var(--pal-surface); }
.skc-tab:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }

.skc-motion {
  min-height: 44px;
  padding: 0 var(--sp-3);
  border: 1px solid var(--pal-border);
  border-radius: var(--radius-mid, 12px);
  background: var(--pal-surface);
  color: var(--pal-text-dim);
  font-size: var(--fs-aux);
  cursor: pointer;
}
.skc-motion[aria-pressed='true'] { border-color: var(--color-primary); color: var(--color-primary); }

.skc-panel { overflow-x: clip; }
.skc-swap-enter-active,
.skc-swap-leave-active {
  transition: opacity var(--dur-mid, 0.25s) var(--ease-out, cubic-bezier(.22, 1, .36, 1)),
    transform var(--dur-mid, 0.25s) var(--ease-out, cubic-bezier(.22, 1, .36, 1));
}
.skc-swap-enter-from { opacity: 0; transform: translateY(6px); }
.skc-swap-leave-to { opacity: 0; transform: translateY(-4px); }

/* 无障碍：系统减少动态效果 / 站点级 [data-reduce-motion] / 本原型开关 */
@media (prefers-reduced-motion: reduce) {
  .skc-tab, .skc-swap-enter-active, .skc-swap-leave-active { transition: none; }
}
:global(html[data-reduce-motion]) .skc-tab,
:global(html[data-reduce-motion]) .skc-swap-enter-active,
:global(html[data-reduce-motion]) .skc-swap-leave-active { transition: none; }
[data-motion='off'] .skc-tab,
[data-motion='off'] .skc-swap-enter-active,
[data-motion='off'] .skc-swap-leave-active { transition: none; }

/* 响应式：768 以下头部纵排；390 以下更紧凑 */
@media (max-width: 768px) {
  .skc-head { flex-direction: column; align-items: stretch; }
  .skc-tabs { justify-content: space-between; }
}
@media (max-width: 390px) {
  .skc-tab { padding: 0 var(--sp-3); font-size: var(--fs-aux); }
  .skc-root { padding: var(--sp-3); }
}
</style>
