<template>
  <!-- 算价器 · 客户视角（自原 LabCalcPanel 搬入；读写共享 CalcState，画师侧配置在这里即时生效） -->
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
            :class="{ 'is-on': s.style === st.id }"
            @click="s.style = st.id"
          >
            {{ $t(st.nameKey) }}
          </button>
        </div>
      </div>

      <div class="calc-sec">
        <span class="calc-label">{{ $t('forArtists.lab.calcStep2') }}</span>
        <div class="calc-pills">
          <button
            v-for="sz in sizes"
            :key="sz.id"
            type="button"
            class="c-pill c-pill--size"
            :class="{ 'is-on': s.sizeId === sz.id, 'is-show': s.sizeState[sz.id] === 'show' }"
            :disabled="s.sizeState[sz.id] !== 'open'"
            @click="s.sizeId = sz.id"
          >
            {{ $t(sz.nameKey) }} · ¥{{ sz.price }}
            <em v-if="s.sizeState[sz.id] === 'show'" class="show-tag">{{ $t('forArtists.lab.calcShowcaseTag') }}</em>
          </button>
        </div>
      </div>

      <div class="calc-sec">
        <span class="calc-label">{{ $t('forArtists.lab.calcStep3') }}</span>
        <div v-if="on('costume')" class="addon-row" data-addon="costume">
          <span>{{ $t('forArtists.lab.addonCostume', { price: price('costume') }) }}</span>
          <button type="button" class="c-pill c-pill--sm" :class="{ 'is-on': s.costume }" @click="s.costume = !s.costume">
            {{ s.costume ? $t('forArtists.lab.selected') : $t('forArtists.lab.unselected') }}
          </button>
        </div>
        <div v-if="on('bg')" class="addon-row" data-addon="bg">
          <span>{{ $t('forArtists.lab.addonBg', { pct: price('bg') }) }}</span>
          <button type="button" class="c-pill c-pill--sm" :class="{ 'is-on': s.bg }" @click="s.bg = !s.bg">
            {{ s.bg ? $t('forArtists.lab.selected') : $t('forArtists.lab.unselected') }}
          </button>
        </div>
        <div v-if="on('extra')" class="addon-row" data-addon="extra">
          <span>{{ $t('forArtists.lab.addonExtra', { price: price('extra') }) }}</span>
          <div class="qty-ctrl">
            <button type="button" :disabled="s.extraQty <= 0" :aria-label="$t('forArtists.lab.qtyDec')" @click="s.extraQty--">−</button>
            <b class="qty-num">{{ s.extraQty }}</b>
            <button type="button" :disabled="s.extraQty >= EXTRA_MAX" :aria-label="$t('forArtists.lab.qtyInc')" @click="s.extraQty++">+</button>
          </div>
        </div>
        <p v-if="!on('costume') && !on('bg') && !on('extra')" class="calc-empty">{{ $t('forArtists.lab.calcNoAddon') }}</p>
      </div>

      <div class="calc-sec calc-sec--last">
        <span class="calc-label">{{ $t('forArtists.lab.calcStep4') }}</span>
        <div class="calc-mult-groups">
          <div class="calc-pills" role="group" :aria-label="$t('forArtists.lab.usageGroup')">
            <button type="button" class="c-pill" :class="{ 'is-on': s.usage === 1 }" @click="s.usage = 1">{{ $t('forArtists.lab.usagePersonal') }}</button>
            <button type="button" class="c-pill" :class="{ 'is-on': s.usage === 2 }" @click="s.usage = 2">{{ $t('forArtists.lab.usageCommercial') }}</button>
          </div>
          <div class="calc-pills" role="group" :aria-label="$t('forArtists.lab.rushGroup')">
            <button type="button" class="c-pill" :class="{ 'is-on': s.rush === 1 }" @click="s.rush = 1">{{ $t('forArtists.lab.rushNormal') }}</button>
            <button type="button" class="c-pill" :class="{ 'is-on': s.rush === 1.5 }" @click="s.rush = 1.5">{{ $t('forArtists.lab.rushFast') }}</button>
          </div>
        </div>
      </div>
    </div>

    <div class="quote-card">
      <div class="quote-total-row">
        <div>
          <span class="quote-caption">{{ $t('forArtists.lab.quoteCaption') }}</span>
          <div class="quote-title">{{ $t(styleOf(s.style).nameKey) }} · {{ $t(size.nameKey) }}</div>
        </div>
        <span class="quote-price">¥{{ q.finalPrice }}</span>
      </div>
      <div class="quote-lines">
        <div class="quote-line">
          <span>{{ $t('forArtists.lab.quoteBase') }}</span>
          <b>¥{{ q.base }}</b>
        </div>
        <div v-if="q.costume" class="quote-line">
          <span>{{ $t('forArtists.lab.addonCostumeShort') }}</span>
          <b>+¥{{ q.costume }}</b>
        </div>
        <div v-if="q.bgAmt" class="quote-line">
          <span>{{ $t('forArtists.lab.addonBgShort') }}</span>
          <b>+¥{{ q.bgAmt }}</b>
        </div>
        <div v-if="q.extra" class="quote-line">
          <span>{{ $t('forArtists.lab.addonExtraShort', { n: s.extraQty }) }}</span>
          <b>+¥{{ q.extra }}</b>
        </div>
        <div v-if="s.usage > 1" class="quote-line">
          <span>{{ $t('forArtists.lab.usageCommercial') }}</span>
          <b>×{{ s.usage }}</b>
        </div>
        <div v-if="s.rush > 1" class="quote-line">
          <span>{{ $t('forArtists.lab.rushFast') }}</span>
          <b>×{{ s.rush }}</b>
        </div>
      </div>
      <p class="quote-note">{{ $t('forArtists.lab.quoteFormulaNote') }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, inject } from 'vue'
import {
  ADDONS, CALC_KEY, STYLES, addonPrice, createCalcState, currentQuote, isEnabled, styleOf, visibleSizes,
  type AddonId
} from './labCalcModel'

const s = inject(CALC_KEY, () => createCalcState(), true)
const EXTRA_MAX = ADDONS.find((a) => a.id === 'extra')?.max ?? 5

const sizes = computed(() => visibleSizes(s))
const size = computed(() => styleOf(s.style).sizes.find((z) => z.id === s.sizeId) ?? styleOf(s.style).sizes[0])
const q = computed(() => currentQuote(s))
const on = (a: AddonId) => isEnabled(s, size.value.id, a)
const price = (a: AddonId) => addonPrice(s, size.value.id, a)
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
.c-pill:disabled { cursor: not-allowed; }
.c-pill.is-show { opacity: 0.6; border-style: dashed; }
.show-tag { margin-left: 4px; font-style: normal; font-size: 11px; font-weight: 600; color: var(--color-warning); }
.calc-empty { font-size: 12px; color: var(--portal-ink-soft); }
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
