<template>
  <!-- 最终价格 + 「本单无偿」开关（issue #188-9 拆分：价格字段独立成件，父组件只留组合与提交逻辑） -->
  <div class="mo-field">
    <div class="mo-field-label">{{ $t('manualOrder.finalPrice') }}</div>
    <div class="mo-final-row">
      <el-input-number
        v-model="price"
        :min="0" :max="999999.99" :precision="2" :step="10"
        :disabled="free"
        style="width: 200px"
      />
      <!-- #188-9 UI 收尾：勾无偿后价格栏不再只是"禁用"，明确写出这一单不收钱 -->
      <span v-if="free" class="mo-free-state">{{ $t('manualOrder.freeOrderState') }}</span>
      <span v-else class="final-price-hint">{{ $t('manualOrder.finalPriceHint') }}</span>
    </div>
    <!-- #188-9: 「本单无偿」显式开关——勾上即不收款（价格输入禁用并清空）；
         清空与提交口径由父组件持有（isFreeOrder 仍归宿主状态机） -->
    <div class="mo-free-row">
      <el-switch v-model="free" size="small" :aria-label="$t('manualOrder.freeOrder')" />
      <span class="mo-free-label">{{ $t('manualOrder.freeOrder') }}</span>
      <span class="mo-free-hint">{{ $t('manualOrder.freeOrderHint') }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 手动录单「最终价格」字段（v-model:price 手输价 / v-model:free 本单无偿）。
 * 纯展示 + 双向绑定：价格输入禁用由 free 决定；清空、脏标记、提交与草稿口径全部留在宿主
 * （ManualOrderRight），保证抽件零行为变化。
 */
const price = defineModel<number | null>('price', { default: null })
const free = defineModel<boolean>('free', { default: false })
</script>

<style scoped>
/* 与宿主同款字段骨架（scoped：子组件元素不吃宿主样式，故本地复刻两条最小规则） */
.mo-field { margin-bottom: 20px; }
.mo-field-label {
  font-size: calc(var(--font-scale, 1) * 14px); font-weight: 600;
  color: var(--ink);
  margin-bottom: 8px;
}
.mo-final-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.final-price-hint { font-size: calc(var(--font-scale, 1) * 12px); color: var(--ink3); }
/* #188-9 UI 收尾：「本单无偿 · 不收款」状态标记（替代价格提示位） */
.mo-free-state {
  font-size: calc(var(--font-scale, 1) * 13px); font-weight: 600;
  color: var(--ink2); padding: 2px 8px; border-radius: 4px;
  background: var(--paper2, rgba(0, 0, 0, 0.04));
}
/* #188-9: 「本单无偿」开关行 */
.mo-free-row { display: flex; align-items: center; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
.mo-free-label { font-size: calc(var(--font-scale, 1) * 13px); font-weight: 600; color: var(--ink2); }
.mo-free-hint { font-size: calc(var(--font-scale, 1) * 12px); color: var(--ink3); }
</style>
