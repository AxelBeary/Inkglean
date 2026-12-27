<template>
  <!-- REQ-045 §4：3 套工作台布局预设一键套用（日常接稿 / 商稿工作室 / 自由创作；保留价格/规则/历史/登录） -->
  <div class="wp-grid">
    <button
      v-for="preset in WORKBENCH_LAYOUT_PRESETS"
      :key="preset.id"
      type="button"
      class="wp-card"
      :disabled="disabled"
      :data-layout-preset="preset.id"
      @click="emit('apply', preset)"
    >
      <span class="wp-name">{{ t(preset.nameKey) }}</span>
      <span class="wp-desc">{{ t(preset.descKey) }}</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { WORKBENCH_LAYOUT_PRESETS, type WorkbenchLayoutPreset } from '../../../constants/workbenchThemes'

defineProps<{
  disabled?: boolean
}>()

const emit = defineEmits<{
  apply: [preset: WorkbenchLayoutPreset]
}>()

const { t } = useI18n()
</script>

<style scoped>
.wp-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
  gap: 12px;
  width: 100%;
}
.wp-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: var(--r-m);
  background: var(--card);
  color: var(--ink);
  text-align: left;
  cursor: pointer;
  min-height: 44px;
  transition: border-color var(--dur-fast) var(--ease-out), background var(--dur-fast) var(--ease-out),
    transform var(--dur-fast) var(--ease-out);
}
.wp-card:hover:not(:disabled) {
  border-color: var(--hq);
  background: var(--hq-t);
  transform: translateY(-2px);
}
.wp-card:active:not(:disabled) {
  transform: scale(0.985);
}
.wp-card:disabled {
  opacity: .55;
  cursor: not-allowed;
}
.wp-card:focus-visible {
  outline: 2px solid var(--hq);
  outline-offset: 2px;
}
@media (prefers-reduced-motion: reduce) {
  .wp-card { transition: none; }
  .wp-card:hover:not(:disabled), .wp-card:active:not(:disabled) { transform: none; }
}
:global(html[data-reduce-motion]) .wp-card { transition: none; }
:global(html[data-reduce-motion]) .wp-card:hover:not(:disabled),
:global(html[data-reduce-motion]) .wp-card:active:not(:disabled) { transform: none; }
.wp-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink);
}
.wp-desc {
  font-size: 12px;
  color: var(--ink2);
  line-height: 1.45;
}
</style>
