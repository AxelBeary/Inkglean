<template>
  <!-- 用途（最多选一项，可不选） -->
  <div v-if="usageAddons.length > 0" class="mo-field">
    <div class="mo-field-label">{{ $t('manualOrder.usage') }}<span class="mo-field-label-hint">{{ $t('orderForm.multOptionalHintInParens') }}</span></div>
    <div class="mult-chips">
      <button
        v-for="a in usageAddons" :key="a.id"
        type="button"
        class="mult-chip mult-chip--usage"
        :class="{ 'mult-chip--on': selectedUsageId === a.id }"
        :aria-pressed="selectedUsageId === a.id"
        @click="emit('toggle-usage', a.id)"
      >
        <span>{{ a.name }}</span>
        <span class="mult-chip-pct">+{{ a.price }}%</span>
      </button>
    </div>
  </div>

  <!-- 加急（最多选一项，可不选） -->
  <div v-if="rushAddons.length > 0" class="mo-field">
    <div class="mo-field-label">{{ $t('manualOrder.rush') }}<span class="mo-field-label-hint">{{ $t('orderForm.multOptionalHintInParens') }}</span></div>
    <div class="mult-chips">
      <button
        v-for="a in rushAddons" :key="a.id"
        type="button"
        class="mult-chip mult-chip--rush"
        :class="{ 'mult-chip--on': selectedRushId === a.id }"
        :aria-pressed="selectedRushId === a.id"
        @click="emit('toggle-rush', a.id)"
      >
        <span>{{ a.name }}</span>
        <span class="mult-chip-pct">+{{ a.price }}%</span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 手动录单「用途 / 加急」单选 chip 区（issue #188 巨型文件收尾拆分）。
 * 纯展示：可选项与选中态由宿主传入，点选经事件回传（toggleUsage / toggleRush 仍在宿主状态机）。
 */
import type { PublicStyleAddon } from '../../../api/types'

withDefaults(defineProps<{
  usageAddons?: PublicStyleAddon[]
  rushAddons?: PublicStyleAddon[]
  selectedUsageId?: number | null
  selectedRushId?: number | null
}>(), {
  usageAddons: () => [],
  rushAddons: () => [],
  selectedUsageId: null,
  selectedRushId: null
})

const emit = defineEmits<{
  'toggle-usage': [id: number]
  'toggle-rush': [id: number]
}>()
</script>

<style scoped>
/* 与宿主同款字段骨架（scoped：子组件元素不吃宿主样式，故本地复刻两条最小规则） */
.mo-field { margin-bottom: 20px; }
.mo-field-label {
  font-size: calc(var(--font-scale, 1) * 14px); font-weight: 600;
  color: var(--ink);
  margin-bottom: 8px;
}
/* ─── SPEC-PRICE-2: 用途/加急单选 chip ─── */
.mo-field-label-hint { font-size: calc(var(--font-scale, 1) * 11px); font-weight: 400; color: var(--ink3); }
.mult-chips { display: flex; flex-wrap: wrap; gap: 8px; }
.mult-chip {
  display: inline-flex; align-items: center; gap: 8px;
  padding: 5px 12px; border-radius: var(--r-pill);
  border: 1px solid var(--line2); background: var(--card); color: var(--ink2);
  font-size: calc(var(--font-scale, 1) * 12.5px); font-family: var(--f-b);
  cursor: pointer; user-select: none; transition: border-color var(--dur-fast), background var(--dur-fast), color var(--dur-fast);
}
.mult-chip:hover { border-color: var(--hq); }
.mult-chip-pct { font-weight: 700; font-variant-numeric: tabular-nums; }
.mult-chip--usage.mult-chip--on { border-color: var(--zhe); color: var(--zhe); background: var(--zhe-t); }
.mult-chip--rush.mult-chip--on { border-color: var(--zs); color: var(--zs); background: var(--zs-t); }
</style>
