<template>
  <!-- 实验室 04：算价器外壳——客户视角 ⇄ 画师视角，两边共享同一份配置（labCalcModel.CalcState） -->
  <div class="calc-shell">
    <div class="calc-top">
      <div class="sub-tabs" role="tablist" :aria-label="$t('forArtists.lab.calcViewAria')">
        <button
          v-for="v in VIEWS"
          :key="v.id"
          type="button"
          role="tab"
          class="sub-tab"
          :class="{ 'is-active': state.view === v.id }"
          :aria-selected="state.view === v.id ? 'true' : 'false'"
          :data-view="v.id"
          @click="state.view = v.id"
        >
          {{ $t(v.labelKey) }}
        </button>
      </div>
      <p class="calc-notice" role="status">{{ state.notice }}</p>
    </div>
    <Transition name="calc-swap" mode="out-in">
      <LabCalcClient v-if="state.view === 'client'" key="client" />
      <LabCalcArtist v-else key="artist" />
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { provide, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import LabCalcClient from './LabCalcClient.vue'
import LabCalcArtist from './LabCalcArtist.vue'
import { CALC_KEY, createCalcState, firstOpenSize, isEnabled, styleOf } from './labCalcModel'

const { t } = useI18n()
const state = createCalcState()
provide(CALC_KEY, state)

const VIEWS = [
  { id: 'client', labelKey: 'forArtists.lab.calcViewClient' },
  { id: 'artist', labelKey: 'forArtists.lab.calcViewArtist' }
] as const

// 换画风：默认落到中间尺寸（原行为），不可约则落到第一个可约尺寸
watch(() => state.style, (id) => {
  const sizes = styleOf(id).sizes
  const mid = sizes[1]
  state.sizeId = mid && state.sizeState[mid.id] === 'open' ? mid.id : (firstOpenSize(state)?.id ?? sizes[0].id)
  state.notice = ''
})

// 画师把当前选中的尺寸设为展示/关闭 → 客户侧自动落到第一个可约尺寸并提示
watch(() => state.sizeState[state.sizeId], (st) => {
  if (st === 'open') return
  const from = styleOf(state.style).sizes.find((z) => z.id === state.sizeId)
  const to = firstOpenSize(state)
  if (!from || !to) return
  state.sizeId = to.id
  state.notice = t('forArtists.lab.calcFallback', { name: t(from.nameKey), to: t(to.nameKey) })
})

// 停用的增项同步清掉客户已勾选的值，避免重新启用时「幽灵勾选」
watch(() => [state.sizeId, ...(state.enabled[state.sizeId] ?? [])].join('|'), () => {
  if (!isEnabled(state, state.sizeId, 'costume')) state.costume = false
  if (!isEnabled(state, state.sizeId, 'bg')) state.bg = false
  if (!isEnabled(state, state.sizeId, 'extra')) state.extraQty = 0
})
</script>

<style scoped>
.calc-top { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin-bottom: 16px; }
.sub-tabs { display: inline-flex; gap: 4px; padding: 4px; border-radius: var(--r-ctl); background: var(--portal-paper2); border: 1px solid var(--portal-line); }
.sub-tab { min-height: 32px; padding: 0 12px; border: 0; border-radius: var(--r-line); background: transparent; color: var(--portal-ink-soft); font-family: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; }
.sub-tab.is-active { background: var(--portal-surface); color: var(--portal-ink); box-shadow: var(--shadow-card); }
.calc-notice { flex: 1 1 200px; min-height: 20px; font-size: 12px; line-height: 20px; color: var(--color-warning); }
/* 空提示不占行（窄屏下原先单独折一行留白） */
.calc-notice:empty { flex-basis: 0; min-height: 0; }
.calc-swap-leave-active { transition: opacity 0.12s var(--ease-out); }
.calc-swap-enter-active { transition: opacity 0.24s var(--ease-out), transform 0.28s var(--ease-out); }
.calc-swap-leave-to { opacity: 0; }
.calc-swap-enter-from { opacity: 0; transform: translate3d(0, 6px, 0); }
@media (max-width: 768px) { .sub-tab { min-height: 44px; } }
@media (prefers-reduced-motion: reduce) {
  .calc-swap-leave-active, .calc-swap-enter-active { transition-duration: 0.01ms; }
}
</style>
