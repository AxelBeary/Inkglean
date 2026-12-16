<template>
  <!-- I05 (REQ-045 T07): 高级报价折叠摘要——折叠时一眼核对哪些加价正在生效 -->
  <div class="ps-badge">
    <!-- 展开/收起切换（无偿单无折叠区，不渲染按钮免得出现「能点不生效」） -->
    <button
      v-if="!freeOrder"
      type="button"
      class="ps-toggle"
      :aria-expanded="expanded"
      @click="expanded = !expanded"
      @keydown.enter.prevent="expanded = !expanded"
      @keydown.space.prevent="expanded = !expanded"
    >
      <span class="ps-toggle-label">{{ expanded ? t('manualOrder.pricingCollapse') : t('manualOrder.pricingExpand') }}</span>
      <span class="ps-toggle-arrow" :class="{ 'ps-toggle-arrow--open': expanded }" aria-hidden="true">▾</span>
    </button>
    <!-- 无偿单：隐藏高级项（口径同 #188-9 UI 收尾），恒显无偿状态标记 -->
    <div v-if="freeOrder" class="ps-summary">
      <span class="ps-chip ps-chip--free">{{ t('manualOrder.freeOrderState') }}</span>
    </div>
    <!-- 折叠态摘要：生效加价 chip 一览；无任何高级项时给「基础报价」提示 -->
    <div v-else-if="!expanded" class="ps-summary">
      <template v-if="summaryChips.length > 0">
        <span
          v-for="chip in summaryChips" :key="chip.key"
          class="ps-chip" :class="`ps-chip--${chip.tone}`"
        >{{ chip.label }}</span>
      </template>
      <span v-else class="ps-base">{{ t('manualOrder.pricingSummaryBase') }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * PricingSummaryBadge — 手动录单高级报价折叠摘要（REQ-045 I05 / T07）。
 *
 * 纯展示 + 展开/折叠态管理：
 * - 只读宿主传入的选择状态，派生「当前生效的加价因子」标签（用途/加急倍率、普通增项数量与合计、
 *   自定义增项数量与合计）；普通增项合计直接取计价引擎返回的明细行求和，不在前端复算任何价格。
 * - 无偿单（freeOrder）不渲染折叠区与摘要因子，只标示无偿状态（口径同 #188-9 UI 收尾）。
 * - 不接收也不渲染任何内部备注（artistNote/notes）；不参与提交载荷与草稿持久化。
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { PublicStyleAddon, StylePriceResult } from '../../../api/types'
import { formatYuan, yuanToCents } from '../../../utils/money'

/** 摘要消费的自定义增项字段（口径同宿主 useManualOrderPricing 的 CustomAddon） */
interface CustomAddonLite {
  uid: string
  name: string
  priceYuan: number
}

/** 摘要消费的普通增项选择记录（宿主 styleAddonSelections 为其超集，多余字段忽略） */
interface AddonSelLite {
  toggled?: boolean | null
  quantity?: number | null
}

/** 已生效普通增项数量：开关开 或 个数 >0 */
const props = withDefaults(defineProps<{
  /** 本单无偿：隐藏高级项、标示无偿状态 */
  freeOrder?: boolean
  /** 当前尺寸可用的增项配置（摘要从中解析选中因子；由宿主状态机保证与计价一致） */
  usageAddons?: PublicStyleAddon[]
  rushAddons?: PublicStyleAddon[]
  regularAddons?: PublicStyleAddon[]
  selectedUsageId?: number | null
  selectedRushId?: number | null
  addonSelections?: Record<string, AddonSelLite | undefined>
  customAddons?: CustomAddonLite[]
  /** 自定义增项合计（元，可为负） */
  customAddonsTotal?: number
  /** 计价引擎返回的实时报价（普通增项合计取其明细行，前端不复算） */
  stylePricePreview?: StylePriceResult | null
}>(), {
  freeOrder: false,
  usageAddons: () => [],
  rushAddons: () => [],
  regularAddons: () => [],
  selectedUsageId: null,
  selectedRushId: null,
  addonSelections: () => ({}),
  customAddons: () => [],
  customAddonsTotal: 0,
  stylePricePreview: null
})

const expanded = defineModel<boolean>('modelValue', { default: true })

const { t } = useI18n()

/** 已选用途因子（倍率项按「名称 +N%」展示，与 chip 区同口径） */
const usageFactor = computed(() => {
  const a = props.usageAddons.find(x => x.id === props.selectedUsageId)
  return a ? { name: a.name, percent: a.price } : null
})

/** 已选加急因子 */
const rushFactor = computed(() => {
  const a = props.rushAddons.find(x => x.id === props.selectedRushId)
  return a ? { name: a.name, percent: a.price } : null
})

/** 已生效普通增项数量（开关开 或 个数 >0） */
const activeRegularCount = computed(() => {
  let n = 0
  for (const a of props.regularAddons) {
    const sel = props.addonSelections[a.id]
    if (!sel) continue
    if (a.control_type === 'switch' ? !!sel.toggled : (sel.quantity ?? 0) > 0) n++
  }
  return n
})

/** 普通增项合计（分）：直接取计价引擎返回的明细行求和，无报价时仅展示数量 */
const regularAmountCents = computed(() => {
  const p = props.stylePricePreview
  if (!p) return null
  const cents = [...(p.fixedAddonItems || []), ...(p.percentAddonItems || [])]
    .reduce((sum, line) => sum + (line.amountCents ?? 0), 0)
  return cents > 0 ? cents : null
})

/** 摘要 chip 形状（tone 仅作样式分类） */
interface SummaryChip { key: string; tone: 'usage' | 'rush' | 'regular' | 'custom'; label: string }

/** 折叠态摘要：按 用途 → 加急 → 普通增项 → 自定义增项 排列；只含数量/倍率/合计，绝不含内部备注 */
const summaryChips = computed<SummaryChip[]>(() => {
  if (props.freeOrder) return []
  const chips: SummaryChip[] = []
  if (usageFactor.value) {
    chips.push({
      key: 'usage', tone: 'usage',
      label: t('manualOrder.pricingSummaryPercent', { name: usageFactor.value.name, percent: usageFactor.value.percent })
    })
  }
  if (rushFactor.value) {
    chips.push({
      key: 'rush', tone: 'rush',
      label: t('manualOrder.pricingSummaryPercent', { name: rushFactor.value.name, percent: rushFactor.value.percent })
    })
  }
  const n = activeRegularCount.value
  if (n > 0) {
    const cents = regularAmountCents.value
    chips.push(cents != null
      ? { key: 'regular', tone: 'regular', label: t('manualOrder.pricingSummaryRegularAmount', { n, amount: formatYuan(cents) }) }
      : { key: 'regular', tone: 'regular', label: t('manualOrder.pricingSummaryRegularCount', { n }) })
  }
  const c = props.customAddons.length
  if (c > 0) {
    const total = props.customAddonsTotal
    chips.push(total !== 0
      ? { key: 'custom', tone: 'custom', label: t('manualOrder.pricingSummaryCustomAmount', { n: c, amount: formatYuan(yuanToCents(total)) }) }
      : { key: 'custom', tone: 'custom', label: t('manualOrder.pricingSummaryCustomCount', { n: c }) })
  }
  return chips
})
</script>

<style scoped>
/* ─── I05: 高级报价折叠摘要（纸墨 token，触控目标 ≥44px；360px 无横向溢出） ─── */
.ps-badge {
  margin-bottom: 16px;
  display: flex; flex-direction: column; gap: 8px;
  min-width: 0;
}
.ps-toggle {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  width: 100%; min-height: 44px;
  padding: 6px 14px;
  background: var(--paper2);
  border: 1px solid var(--line);
  border-radius: var(--r-m);
  color: var(--ink2);
  font: inherit;
  font-size: calc(var(--font-scale, 1) * 13px); font-weight: 600;
  cursor: pointer;
  transition: border-color var(--dur-fast), color var(--dur-fast);
}
.ps-toggle:hover { border-color: var(--hq); color: var(--ink); }
.ps-toggle:focus-visible { outline: 2px solid var(--hq); outline-offset: 2px; }
.ps-toggle-arrow {
  font-size: calc(var(--font-scale, 1) * 12px);
  transition: transform var(--dur-fast);
}
.ps-toggle-arrow--open { transform: rotate(180deg); }
/* ─── 折叠态摘要行 ─── */
.ps-summary {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
  min-width: 0;
}
.ps-chip {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 3px 10px;
  border-radius: var(--r-pill);
  border: 1px solid var(--line2);
  background: var(--card); color: var(--ink2);
  font-size: calc(var(--font-scale, 1) * 12.5px); font-family: var(--f-b);
  font-variant-numeric: tabular-nums;
}
.ps-chip--usage { border-color: var(--zhe); color: var(--zhe); background: var(--zhe-t); }
.ps-chip--rush { border-color: var(--zs); color: var(--zs); background: var(--zs-t); }
.ps-chip--regular, .ps-chip--custom { border-color: var(--line2); color: var(--ink2); }
.ps-chip--free {
  background: var(--paper2); color: var(--ink2); font-weight: 600;
  border-color: var(--line);
}
.ps-base {
  font-size: calc(var(--font-scale, 1) * 12px); color: var(--ink3);
}
/* 动效尊重系统与应用内的减弱动态偏好 */
@media (prefers-reduced-motion: reduce) {
  .ps-toggle, .ps-toggle-arrow { transition: none; }
}
html[data-reduce-motion] .ps-toggle,
html[data-reduce-motion] .ps-toggle-arrow { transition: none; }
</style>
