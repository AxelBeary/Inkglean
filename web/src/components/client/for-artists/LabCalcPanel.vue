<template>
  <!-- 实验室 03：SPEC-PRICE-2 真实画风/尺寸/增项/用途/加急自动算价器 -->
  <div class="calc-grid">
    <div>
      <div class="calc-sec">
        <span class="calc-label">{{ $t('forArtists.lab.calcStep1') }}</span>
        <div class="calc-pills">
          <button
            v-for="st in STYLES"
            :key="st.id"
            type="button"
            class="c-pill"
            :class="{ 'is-on': calcStyle === st.id }"
            @click="selectCalcStyle(st.id)"
          >
            {{ $t(st.nameKey) }}
          </button>
        </div>
      </div>

      <div class="calc-sec">
        <span class="calc-label">{{ $t('forArtists.lab.calcStep2') }}</span>
        <div class="calc-pills">
          <button
            v-for="(sz, idx) in activeStyleObj.sizes"
            :key="sz.nameKey"
            type="button"
            class="c-pill"
            :class="{ 'is-on': calcSizeIdx === idx }"
            @click="calcSizeIdx = idx"
          >
            {{ $t(sz.nameKey) }} · ¥{{ sz.price }}
          </button>
        </div>
      </div>

      <div class="calc-sec">
        <span class="calc-label">{{ $t('forArtists.lab.calcStep3') }}</span>
        <div class="addon-row">
          <span>{{ $t('forArtists.lab.addonCostume') }}</span>
          <button type="button" class="c-pill c-pill--sm" :class="{ 'is-on': calcCostume }" @click="calcCostume = !calcCostume">
            {{ calcCostume ? $t('forArtists.lab.selected') : $t('forArtists.lab.unselected') }}
          </button>
        </div>
        <div class="addon-row">
          <span>{{ $t('forArtists.lab.addonBg') }}</span>
          <button type="button" class="c-pill c-pill--sm" :class="{ 'is-on': calcBg }" @click="calcBg = !calcBg">
            {{ calcBg ? $t('forArtists.lab.selected') : $t('forArtists.lab.unselected') }}
          </button>
        </div>
        <div class="addon-row">
          <span>{{ $t('forArtists.lab.addonExtra') }}</span>
          <div class="qty-ctrl">
            <button type="button" :disabled="calcExtraQty <= 0" :aria-label="$t('forArtists.lab.qtyDec')" @click="calcExtraQty--">−</button>
            <b class="qty-num">{{ calcExtraQty }}</b>
            <button type="button" :disabled="calcExtraQty >= 5" :aria-label="$t('forArtists.lab.qtyInc')" @click="calcExtraQty++">+</button>
          </div>
        </div>
      </div>

      <div class="calc-sec calc-sec--last">
        <span class="calc-label">{{ $t('forArtists.lab.calcStep4') }}</span>
        <div class="calc-mult-groups">
          <div class="calc-pills" role="group" :aria-label="$t('forArtists.lab.usageGroup')">
            <button type="button" class="c-pill" :class="{ 'is-on': calcUsage === 1 }" @click="calcUsage = 1">{{ $t('forArtists.lab.usagePersonal') }}</button>
            <button type="button" class="c-pill" :class="{ 'is-on': calcUsage === 2 }" @click="calcUsage = 2">{{ $t('forArtists.lab.usageCommercial') }}</button>
          </div>
          <div class="calc-pills" role="group" :aria-label="$t('forArtists.lab.rushGroup')">
            <button type="button" class="c-pill" :class="{ 'is-on': calcRush === 1 }" @click="calcRush = 1">{{ $t('forArtists.lab.rushNormal') }}</button>
            <button type="button" class="c-pill" :class="{ 'is-on': calcRush === 1.5 }" @click="calcRush = 1.5">{{ $t('forArtists.lab.rushFast') }}</button>
          </div>
        </div>
      </div>
    </div>

    <div class="quote-card">
      <div class="quote-total-row">
        <div>
          <span class="quote-caption">{{ $t('forArtists.lab.quoteCaption') }}</span>
          <div class="quote-title">{{ $t(activeStyleObj.nameKey) }} · {{ $t(activeSizeObj.nameKey) }}</div>
        </div>
        <span class="quote-price">¥{{ calcResult.finalPrice }}</span>
      </div>
      <div class="quote-lines">
        <div class="quote-line">
          <span>{{ $t('forArtists.lab.quoteBase') }}</span>
          <b>¥{{ calcResult.base }}</b>
        </div>
        <div v-if="calcResult.fixCostume" class="quote-line">
          <span>{{ $t('forArtists.lab.addonCostumeShort') }}</span>
          <b>+¥{{ calcResult.fixCostume }}</b>
        </div>
        <div v-if="calcResult.pctBg" class="quote-line">
          <span>{{ $t('forArtists.lab.addonBgShort') }}</span>
          <b>+¥{{ calcResult.pctBg }}</b>
        </div>
        <div v-if="calcResult.fixQty" class="quote-line">
          <span>{{ $t('forArtists.lab.addonExtraShort', { n: calcExtraQty }) }}</span>
          <b>+¥{{ calcResult.fixQty }}</b>
        </div>
        <div v-if="calcUsage > 1" class="quote-line">
          <span>{{ $t('forArtists.lab.usageCommercial') }}</span>
          <b>×{{ calcUsage }}</b>
        </div>
        <div v-if="calcRush > 1" class="quote-line">
          <span>{{ $t('forArtists.lab.rushFast') }}</span>
          <b>×{{ calcRush }}</b>
        </div>
      </div>
      <p class="quote-note">{{ $t('forArtists.lab.quoteFormulaNote') }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

const STYLES = [
  {
    id: 'cel',
    nameKey: 'forArtists.lab.styleCel',
    sizes: [
      { nameKey: 'forArtists.lab.sizeHead', price: 220 },
      { nameKey: 'forArtists.lab.sizeHalf', price: 420 },
      { nameKey: 'forArtists.lab.sizeFull', price: 780 }
    ]
  },
  {
    id: 'thick',
    nameKey: 'forArtists.lab.styleThick',
    sizes: [
      { nameKey: 'forArtists.lab.sizeHead', price: 340 },
      { nameKey: 'forArtists.lab.sizeHalf', price: 660 },
      { nameKey: 'forArtists.lab.sizeIllust', price: 1280 }
    ]
  },
  {
    id: 'chibi',
    nameKey: 'forArtists.lab.styleChibi',
    sizes: [
      { nameKey: 'forArtists.lab.sizeChibi1', price: 120 },
      { nameKey: 'forArtists.lab.sizeChibi2', price: 220 },
      { nameKey: 'forArtists.lab.sizeEmote', price: 360 }
    ]
  }
] as const

const calcStyle = ref<'cel' | 'thick' | 'chibi'>('cel')
const calcSizeIdx = ref(1)
const calcCostume = ref(false)
const calcBg = ref(false)
const calcExtraQty = ref(0)
const calcUsage = ref<1 | 2>(1)
const calcRush = ref<1 | 1.5>(1)

const activeStyleObj = computed(() => STYLES.find((s) => s.id === calcStyle.value) ?? STYLES[0])
const activeSizeObj = computed(() => activeStyleObj.value.sizes[calcSizeIdx.value] ?? activeStyleObj.value.sizes[0])

function selectCalcStyle(id: 'cel' | 'thick' | 'chibi'): void {
  calcStyle.value = id
  calcSizeIdx.value = 1
}

const calcResult = computed(() => {
  const base = activeSizeObj.value.price
  const fixCostume = calcCostume.value ? 80 : 0
  const fixQty = calcExtraQty.value * 180
  const pctBg = calcBg.value ? Math.round(base * 0.2) : 0
  const finalPrice = Math.round((base + fixCostume + fixQty + pctBg) * calcUsage.value * calcRush.value)
  return { base, fixCostume, fixQty, pctBg, finalPrice }
})
</script>

<style scoped>
.calc-grid { display: grid; grid-template-columns: 1.2fr 0.8fr; gap: 20px; align-items: start; }
.calc-sec { margin-bottom: 16px; }
.calc-sec--last { margin-bottom: 0; }
.calc-label { display: block; font-size: 12px; font-weight: 600; color: var(--portal-ink-soft); margin-bottom: 8px; }
.calc-pills { display: flex; flex-wrap: wrap; gap: 8px; }
.calc-mult-groups { display: flex; flex-direction: column; gap: 8px; }
.c-pill { min-height: 36px; padding: 0 12px; border-radius: var(--r-ctl); border: 1px solid var(--portal-line); background: var(--portal-paper); color: var(--portal-ink-soft); font-family: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; transition: background-color var(--dur-fast), color var(--dur-fast), border-color var(--dur-fast); }
.c-pill--sm { min-height: 32px; }
.c-pill.is-on { background: var(--portal-ink); color: var(--portal-paper); border-color: var(--portal-ink); }
.addon-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 12px; border-radius: var(--r-ctl); border: 1px solid var(--portal-line); background: var(--portal-paper); margin-bottom: 8px; font-size: 13px; }
.qty-ctrl { display: inline-flex; align-items: center; gap: 8px; }
.qty-ctrl button { width: 28px; height: 28px; border-radius: var(--r-line); border: 1px solid var(--portal-line); background: var(--portal-surface); color: var(--portal-ink); font-weight: 700; cursor: pointer; }
.qty-num { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; min-width: 20px; text-align: center; }
.quote-card { padding: 20px; border-radius: var(--r-card); border: 1px solid color-mix(in srgb, var(--portal-jade) 36%, var(--portal-line)); background: var(--portal-paper); }
.quote-total-row { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; padding-bottom: 12px; border-bottom: 1px dashed var(--portal-line); }
.quote-caption { font-size: 12px; color: var(--portal-ink-soft); }
.quote-title { font-family: var(--font-display); font-size: 15px; font-weight: 600; margin-top: 4px; }
.quote-price { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-variant-numeric: tabular-nums; font-size: 28px; font-weight: 700; color: var(--portal-seal); }
.quote-lines { display: grid; gap: 8px; margin-top: 12px; font-size: 12.5px; color: var(--portal-ink-soft); }
.quote-line { display: flex; justify-content: space-between; gap: 8px; }
.quote-note { margin-top: 16px; padding-top: 12px; border-top: 1px solid var(--portal-line); font-size: 12px; color: var(--portal-ink-soft); line-height: 1.65; }
@media (max-width: 900px) { .calc-grid { grid-template-columns: 1fr; } }
@media (max-width: 768px) { .c-pill { min-height: 44px; } }
</style>
