<template>
  <!-- 18 个真实画师随手小工具（1:1 对应 ToolsHome.vue & constants/toolbox.ts 四格分类 + 2 个彩蛋体验） -->
  <section class="fa-sec fa-tb-sec" aria-labelledby="toolbox-title">
    <div class="fa-narrow">
      <div class="portal-reveal">
        <p class="fa-eyebrow">{{ $t('forArtists.toolbox.eyebrow') }}</p>
        <h2 id="toolbox-title" class="fa-h2">{{ $t('forArtists.toolbox.title') }}</h2>
        <p class="fa-sub">{{ $t('forArtists.toolbox.sub') }}</p>
      </div>

      <div class="toolbox-grid portal-reveal" style="--reveal-delay: 60ms">
        <div class="tb-card">
          <div class="tb-head">
            <h3>{{ $t('forArtists.toolbox.catMoney') }}</h3>
            <span>{{ $t('forArtists.toolbox.count6') }}</span>
          </div>
          <div class="tb-tags">
            <span v-for="k in MONEY_KEYS" :key="k" class="tb-tag">{{ $t(k) }}</span>
          </div>
        </div>

        <div class="tb-card">
          <div class="tb-head">
            <h3>{{ $t('forArtists.toolbox.catDelivery') }}</h3>
            <span>{{ $t('forArtists.toolbox.count6') }}</span>
          </div>
          <div class="tb-tags">
            <span v-for="k in DELIVERY_KEYS" :key="k" class="tb-tag">{{ $t(k) }}</span>
            <button type="button" class="tb-tag tb-tag--play" @click="showReceipt = !showReceipt">
              {{ $t('forArtists.toolbox.playReceipt') }}
            </button>
          </div>
          <div v-if="showReceipt" class="tb-easter">
            <p class="receipt-mono">{{ $t('forArtists.toolbox.receiptLine1') }}</p>
            <p class="receipt-mono">{{ $t('forArtists.toolbox.receiptLine2') }}</p>
            <p class="receipt-mono">{{ $t('forArtists.toolbox.receiptLine3') }}</p>
          </div>
        </div>

        <div class="tb-card">
          <div class="tb-head">
            <h3>{{ $t('forArtists.toolbox.catClients') }}</h3>
            <span>{{ $t('forArtists.toolbox.count3') }}</span>
          </div>
          <div class="tb-tags">
            <span v-for="k in CLIENT_KEYS" :key="k" class="tb-tag">{{ $t(k) }}</span>
          </div>
        </div>

        <div class="tb-card">
          <div class="tb-head">
            <h3>{{ $t('forArtists.toolbox.catEfficiency') }}</h3>
            <span>{{ $t('forArtists.toolbox.count3') }}</span>
          </div>
          <div class="tb-tags">
            <span v-for="k in EFFICIENCY_KEYS" :key="k" class="tb-tag">{{ $t(k) }}</span>
            <button type="button" class="tb-tag tb-tag--play" @click="rollFood">
              {{ $t('forArtists.toolbox.playFood') }}
            </button>
          </div>
          <div v-if="pickedFood" class="tb-easter" role="status">
            {{ $t('forArtists.toolbox.foodResult', { food: pickedFood }) }}
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const MONEY_KEYS = [
  'menu.standaloneIncome',
  'menu.toolsExport',
  'menu.priceCalc',
  'menu.quote',
  'menu.priceCard',
  'menu.deposit'
] as const

const DELIVERY_KEYS = [
  'menu.watermark',
  'menu.puzzle',
  'menu.scheduleShare',
  'menu.imageResize',
  'menu.deliveryChecklist'
] as const

const CLIENT_KEYS = [
  'menu.clientTags',
  'menu.returningClients',
  'menu.socialReply'
] as const

const EFFICIENCY_KEYS = [
  'menu.quickNote',
  'menu.deadlineAdvice'
] as const

const FOOD_KEYS = [
  'forArtists.toolbox.food1',
  'forArtists.toolbox.food2',
  'forArtists.toolbox.food3',
  'forArtists.toolbox.food4',
  'forArtists.toolbox.food5'
] as const

const showReceipt = ref(false)
const foodIdx = ref(-1)
/** #145-29: 只存索引，译文在渲染时取——切语言后彩蛋结果跟着变 */
const pickedFood = computed(() => (foodIdx.value >= 0 ? t(FOOD_KEYS[foodIdx.value]) : ''))

function rollFood(): void {
  foodIdx.value = (foodIdx.value + 1) % FOOD_KEYS.length
}
</script>

<style scoped>
.fa-tb-sec {
  padding: clamp(48px, 6vw, 84px) 0;
  border-bottom: 1px solid var(--portal-line);
}
.fa-narrow {
  max-width: var(--portal-narrow);
  margin: 0 auto;
  padding: 0 clamp(16px, 4vw, 40px);
  width: 100%;
  box-sizing: border-box;
}
.fa-eyebrow {
  font-size: 11px;
  letter-spacing: 0.34em;
  text-transform: uppercase;
  color: var(--portal-seal);
  font-weight: 600;
}
.fa-h2 {
  margin-top: 12px;
  font-family: var(--font-display);
  font-size: clamp(1.4rem, 2.5vw, 2rem);
  line-height: 1.34;
  font-weight: 600;
  color: var(--portal-ink);
  text-wrap: balance;
}
.fa-sub {
  margin-top: 8px;
  font-size: 13.5px;
  line-height: 1.75;
  color: var(--portal-ink-soft);
  max-width: 52ch;
}
.toolbox-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  margin-top: 28px;
}
.tb-card {
  padding: 20px;
  border-radius: var(--r-card);
  border: 1px solid var(--portal-line);
  background: var(--portal-surface);
  box-shadow: var(--shadow-card);
}
.tb-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 12px;
}
.tb-head h3 {
  font-family: var(--font-display);
  font-size: 16px;
  font-weight: 600;
  color: var(--portal-ink);
}
.tb-head span {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  color: var(--portal-ink-soft);
}
.tb-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.tb-tag {
  display: inline-flex;
  align-items: center;
  padding: 4px 12px;
  min-height: 32px;
  border-radius: var(--r-line);
  border: 1px solid var(--portal-line);
  background: var(--portal-paper);
  font-family: inherit;
  font-size: 12.5px;
  color: var(--portal-ink-soft);
}
.tb-tag--play {
  border-color: color-mix(in srgb, var(--portal-jade) 45%, var(--portal-line));
  background: color-mix(in srgb, var(--portal-jade) 10%, var(--portal-paper));
  color: var(--portal-jade);
  font-weight: 600;
  cursor: pointer;
  transition: background-color var(--dur-fast), color var(--dur-fast);
}
.tb-tag--play:hover {
  background: var(--portal-jade);
  color: var(--portal-paper);
}
.tb-easter {
  margin-top: 12px;
  padding: 12px;
  border-radius: var(--r-ctl);
  border: 1px dashed var(--portal-line);
  background: var(--portal-paper);
  font-size: 12.5px;
  color: var(--portal-ink);
  line-height: 1.7;
}
.receipt-mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
}
@media (max-width: 768px) {
  .toolbox-grid { grid-template-columns: 1fr; }
  .tb-tag--play { min-height: 44px; }
}
</style>
