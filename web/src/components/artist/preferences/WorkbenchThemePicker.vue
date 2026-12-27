<template>
  <!-- REQ-045 §5：6 套后台主题预设选择器（不改公开门面；键盘/无障碍 radiogroup + 实色预览块） -->
  <div class="wt-grid" role="radiogroup" :aria-label="t('preferences.themePresets.title')">
    <button
      v-for="item in WORKBENCH_THEMES"
      :key="item.id"
      type="button"
      role="radio"
      class="wt-card"
      :class="{ 'wt-card--active': modelValue === item.id }"
      :aria-checked="modelValue === item.id ? 'true' : 'false'"
      :data-theme-preset="item.id"
      @click="emit('select', item.id)"
    >
      <span class="wt-swatches" aria-hidden="true">
        <span
          v-for="(color, idx) in item.swatches"
          :key="idx"
          class="wt-swatch"
          :style="{ background: color }"
        />
      </span>
      <span class="wt-meta">
        <span class="wt-name">{{ t(item.nameKey) }}</span>
        <span class="wt-desc">{{ t(item.descKey) }}</span>
      </span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { WORKBENCH_THEMES, type ArtistThemePresetId } from '../../../constants/workbenchThemes'

defineProps<{
  modelValue: ArtistThemePresetId
}>()

const emit = defineEmits<{
  select: [id: ArtistThemePresetId]
}>()

const { t } = useI18n()
</script>

<style scoped>
.wt-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
  gap: 12px;
  width: 100%;
}
.wt-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: var(--r-m);
  background: var(--card);
  color: var(--ink);
  text-align: left;
  cursor: pointer;
  min-height: 44px;
  transition: border-color var(--dur-fast) var(--ease-out), box-shadow var(--dur-fast) var(--ease-out),
    transform var(--dur-fast) var(--ease-out);
}
.wt-card:hover {
  border-color: var(--hq);
  transform: translateY(-2px);
}
.wt-card:active {
  transform: scale(0.985);
}
.wt-card--active {
  border-color: var(--hq);
  box-shadow: 0 0 0 2px var(--hq-t2);
}
.wt-card:focus-visible {
  outline: 2px solid var(--hq);
  outline-offset: 2px;
}
@media (prefers-reduced-motion: reduce) {
  .wt-card { transition: none; }
  .wt-card:hover, .wt-card:active { transform: none; }
}
:global(html[data-reduce-motion]) .wt-card { transition: none; }
:global(html[data-reduce-motion]) .wt-card:hover,
:global(html[data-reduce-motion]) .wt-card:active { transform: none; }
.wt-swatches {
  display: flex;
  gap: 8px;
}
.wt-swatch {
  width: 22px;
  height: 14px;
  border-radius: var(--r-s);
  border: 1px solid var(--line2);
}
.wt-meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.wt-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink);
}
.wt-desc {
  font-size: 12px;
  color: var(--ink2);
  line-height: 1.45;
}
</style>
