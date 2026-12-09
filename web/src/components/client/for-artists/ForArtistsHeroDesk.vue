<template>
  <!-- 首屏右侧：对照真实 Dashboard.vue（悄悄话 + 两态挂牌 open⇄break + 排期只读摘要预览） -->
  <div class="desk-preview">
    <div class="quiet-note">
      <span>{{ $t('forArtists.desk.quietText') }}</span>
      <span class="quiet-tag">{{ $t('forArtists.desk.quietTag') }}</span>
    </div>

    <div class="desk-top-row">
      <div class="desk-greet">
        <p class="desk-greet-title">{{ $t('forArtists.desk.greetTitle') }}</p>
        <p class="desk-greet-desc">{{ $t('forArtists.desk.greetDesc') }}</p>
      </div>
      <button
        type="button"
        class="desk-plaque"
        :data-st="currentPlaque.st"
        @click="cyclePlaque"
      >
        <span class="plaque-label">{{ $t('forArtists.desk.plaqueLabel') }}</span>
        <span class="plaque-val">
          <i aria-hidden="true"></i>
          {{ $t(currentPlaque.textKey) }}
        </span>
      </button>
    </div>

    <div class="desk-scroll">
      <div class="desk-card-head">
        <span>{{ $t('forArtists.desk.scrollTitle') }}</span>
        <span class="desk-card-hint">{{ $t('forArtists.desk.scrollHint') }}</span>
      </div>
      <div class="scroll-bars">
        <button
          v-for="(order, i) in orders"
          :key="order.id"
          type="button"
          class="scroll-bar-btn"
          :class="{ 'is-selected': selectedOrderIdx === i }"
          :aria-pressed="selectedOrderIdx === i ? 'true' : 'false'"
          @click="selectOrder(i)"
        >
          <span class="scroll-name">{{ $t(order.nameKey) }}</span>
          <span class="scroll-track" aria-hidden="true">
            <span
              class="scroll-fill"
              :class="`scroll-fill--${order.tone}`"
              :style="{ width: `${Math.round(((order.step + 1) / STEP_KEYS.length) * 100)}%` }"
            ></span>
          </span>
          <span class="scroll-step">{{ $t(STEP_KEYS[order.step]) }}</span>
        </button>
      </div>
    </div>

    <div class="desk-sync-tip" role="status" aria-live="polite">
      <span>{{ syncTip }}</span>
      <span class="desk-live">{{ $t('forArtists.desk.liveTag') }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const PLAQUES = [
  { st: 'open', textKey: 'forArtists.desk.plaqueOpen', tipKey: 'forArtists.desk.plaqueOpenTip' },
  { st: 'break', textKey: 'forArtists.desk.plaqueBreak', tipKey: 'forArtists.desk.plaqueBreakTip' }
] as const

const STEP_KEYS = [
  'common.orderStatus.pending',
  'forArtists.desk.stepDraft',
  'forArtists.desk.stepLine',
  'forArtists.desk.stepPolish',
  'common.orderStatus.delivered'
] as const

const plaqueIdx = ref(0)
const selectedOrderIdx = ref<number | null>(null)
/**
 * #145-29: 提示行只存「来源」（默认 / 挂牌 / 某条订单），译后字符串在渲染时计算。
 * 旧实现把 t() 结果存进 state，切语言后这句会停在旧语言。
 */
const tipSource = ref<'plaque' | number | null>(null)

const orders = reactive([
  { id: 1, nameKey: 'forArtists.desk.order1', step: 3, tone: 'jade', due: '12-14' },
  { id: 2, nameKey: 'forArtists.desk.order2', step: 2, tone: 'seal', due: '12-20' },
  { id: 3, nameKey: 'forArtists.desk.order3', step: 0, tone: 'ochre', due: '12-26' }
])

const currentPlaque = computed(() => PLAQUES[plaqueIdx.value])
const syncTip = computed(() => {
  if (tipSource.value === 'plaque') return t(PLAQUES[plaqueIdx.value].tipKey)
  if (typeof tipSource.value === 'number') {
    const o = orders[tipSource.value]
    if (o) {
      return t('forArtists.desk.orderSummaryTip', {
        name: t(o.nameKey),
        stage: t(STEP_KEYS[o.step]),
        due: o.due
      })
    }
  }
  return t('forArtists.desk.defaultTip')
})

function cyclePlaque(): void {
  plaqueIdx.value = (plaqueIdx.value + 1) % PLAQUES.length
  selectedOrderIdx.value = null
  tipSource.value = 'plaque'
}

function selectOrder(idx: number): void {
  const o = orders[idx]
  if (!o) return
  selectedOrderIdx.value = idx
  tipSource.value = idx
}
</script>

<style scoped>
.desk-preview {
  border-radius: var(--r-card);
  border: 1px solid var(--portal-line);
  background: var(--portal-surface);
  box-shadow: var(--shadow-pop);
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  animation: desk-float 8s ease-in-out infinite;
}
@keyframes desk-float {
  0%, 100% { transform: translate3d(0, 0, 0); }
  50% { transform: translate3d(0, -4px, 0); }
}
.quiet-note {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 12px;
  border-radius: var(--r-ctl);
  background: var(--portal-paper);
  border: 1px dashed var(--portal-line);
  font-size: 12px;
  font-style: italic;
  color: var(--portal-ink-soft);
}
.quiet-tag {
  font-style: normal;
  font-size: 11px;
  white-space: nowrap;
  flex: 0 0 auto;
}
.desk-top-row {
  display: grid;
  grid-template-columns: 1.3fr 1fr;
  gap: 12px;
}
.desk-greet {
  padding: 12px 16px;
  border-radius: var(--r-ctl);
  background: var(--portal-paper);
  border: 1px solid var(--portal-line);
}
.desk-greet-title {
  font-family: var(--font-display);
  font-size: 15px;
  font-weight: 600;
  color: var(--portal-ink);
}
.desk-greet-desc {
  margin-top: 4px;
  font-size: 11.5px;
  color: var(--portal-ink-soft);
  line-height: 1.55;
}
.desk-plaque {
  padding: 12px;
  border-radius: var(--r-ctl);
  border: 1px solid color-mix(in srgb, var(--color-success) 38%, var(--portal-line));
  background: color-mix(in srgb, var(--color-success) 10%, var(--portal-paper));
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 8px;
  text-align: left;
  cursor: pointer;
  font-family: inherit;
  transition: background-color var(--dur-fast), border-color var(--dur-fast), transform 0.12s;
}
.desk-plaque:active { transform: scale(0.97); }
.desk-plaque[data-st='full'] {
  border-color: color-mix(in srgb, var(--color-warning) 38%, var(--portal-line));
  background: color-mix(in srgb, var(--color-warning) 10%, var(--portal-paper));
}
.desk-plaque[data-st='break'] {
  border-color: var(--portal-line);
  background: var(--portal-paper2);
}
.plaque-label {
  font-size: 11px;
  color: var(--portal-ink-soft);
  letter-spacing: 0.08em;
}
.plaque-val {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 700;
  color: var(--color-success);
}
.desk-plaque[data-st='full'] .plaque-val { color: var(--color-warning); }
.desk-plaque[data-st='break'] .plaque-val { color: var(--portal-ink-soft); }
.plaque-val i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: currentColor;
  flex: 0 0 auto;
}
.desk-scroll {
  padding: 12px 16px;
  border-radius: var(--r-ctl);
  border: 1px solid var(--portal-line);
  background: var(--portal-paper);
}
.desk-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-family: var(--font-display);
  font-size: 13px;
  font-weight: 600;
  color: var(--portal-ink);
  margin-bottom: 8px;
}
.desk-card-hint {
  font-family: var(--font-body);
  font-size: 11px;
  color: var(--portal-jade);
  font-weight: 600;
}
.scroll-bars {
  display: grid;
  gap: 8px;
}
.scroll-bar-btn {
  width: 100%;
  min-height: 36px;
  border: 1px solid transparent;
  border-radius: var(--r-line);
  background: transparent;
  padding: 4px 8px;
  display: grid;
  grid-template-columns: 84px 1fr 56px;
  align-items: center;
  gap: 8px;
  font-family: inherit;
  font-size: 12px;
  color: var(--portal-ink-soft);
  text-align: left;
  cursor: pointer;
  transition: background-color var(--dur-fast), border-color var(--dur-fast), color var(--dur-fast);
}
.scroll-bar-btn:hover {
  background: var(--portal-surface);
  border-color: var(--portal-line);
  color: var(--portal-ink);
}
.scroll-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.scroll-track {
  display: block;
  height: 6px;
  border-radius: var(--r-line);
  background: color-mix(in srgb, var(--portal-ink) 10%, transparent);
  overflow: hidden;
}
.scroll-fill {
  display: block;
  height: 100%;
  border-radius: var(--r-line);
  transition: width 0.36s var(--ease-out);
}
.scroll-fill--jade { background: var(--portal-jade); }
.scroll-fill--seal { background: var(--portal-seal); }
.scroll-fill--ochre { background: var(--color-warning); }
.scroll-step {
  text-align: right;
  font-weight: 600;
  white-space: nowrap;
}
.desk-sync-tip {
  padding: 8px 12px;
  border-radius: var(--r-ctl);
  font-size: 12px;
  background: color-mix(in srgb, var(--portal-jade) 9%, var(--portal-paper));
  border: 1px solid color-mix(in srgb, var(--portal-jade) 28%, var(--portal-line));
  color: var(--portal-jade);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.desk-live {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  font-weight: 700;
  flex: 0 0 auto;
}
@media (max-width: 768px) {
  .desk-top-row { grid-template-columns: 1fr; }
  .scroll-bar-btn { min-height: 44px; }
}
@media (prefers-reduced-motion: reduce) {
  .desk-preview,
  .scroll-fill {
    animation: none;
    transition-duration: 0.01ms;
  }
}
</style>
