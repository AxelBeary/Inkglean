<template>
  <!-- 实验室 01：画师后台 OrderDetail ⇄ 客户手机查单页 TrackOrder 双屏实时同步 -->
  <div class="sync-arena">
    <div class="sync-box">
      <div class="sync-head">
        <span class="sync-title">{{ $t('forArtists.lab.syncOrderTitle') }}</span>
        <span class="chip-ddl">{{ $t('forArtists.lab.syncDdl') }}</span>
      </div>

      <ol class="v-timeline">
        <li
          v-for="(stageKey, idx) in STAGE_KEYS"
          :key="stageKey"
          class="v-step"
          :class="{ 'is-done': idx < curStage, 'is-now': idx === curStage }"
        >
          <span>{{ $t(stageKey) }}</span>
          <span class="v-step-tag">
            {{ idx < curStage ? $t('forArtists.lab.stepDone') : idx === curStage ? $t('forArtists.lab.stepNow') : $t('forArtists.lab.stepWait') }}
          </span>
        </li>
      </ol>

      <div class="od-actions">
        <button type="button" class="od-btn od-btn--primary" @click="advanceStage">
          {{ curStage < STAGE_KEYS.length - 1
            ? $t('forArtists.lab.advanceTo', { next: $t(STAGE_KEYS[curStage + 1]) })
            : $t('forArtists.lab.resetStage') }}
        </button>
        <button
          type="button"
          class="od-btn od-btn--warn"
          :disabled="curStage === 0 || curStage === STAGE_KEYS.length - 1"
          @click="backStage"
        >
          {{ $t('forArtists.lab.stageBack') }}
        </button>
        <button type="button" class="od-btn od-btn--pay" @click="togglePayTail">
          {{ tailPaid ? $t('forArtists.lab.paidUndo') : $t('forArtists.lab.payTail') }}
        </button>
        <button type="button" class="od-btn od-btn--danger" @click="toggleSlideCancel">
          {{ $t('forArtists.lab.cancelBtn') }}
        </button>
      </div>

      <div v-if="slideCancelOpen" class="slide-cancel">
        <span>{{ $t('forArtists.lab.slideHint') }}</span>
        <input
          v-model.number="slideVal"
          type="range"
          min="0"
          max="100"
          :aria-label="$t('forArtists.lab.slideHint')"
          @input="onSlideCancel"
          @change="onSlideRelease"
          @pointerup="onSlideRelease"
        />
        <button type="button" class="slide-kb-btn" @click="confirmSlideCancel">
          {{ $t('forArtists.lab.slideKbConfirm') }}
        </button>
      </div>
      <p v-if="cancelNotice" class="sync-notice" role="status">{{ cancelNotice }}</p>

      <LabSpeechCard
        :stage-idx="curStage"
        :stage-name="$t(STAGE_KEYS[curStage])"
        :paid="tailPaid ? DEMO_TOTAL : DEMO_DEPOSIT"
        :unpaid="tailPaid ? 0 : DEMO_TOTAL - DEMO_DEPOSIT"
        :total="DEMO_TOTAL"
      />
    </div>

    <div class="phone-mock" :class="{ 'is-flash': phoneFlash }">
      <div class="phone-notch" aria-hidden="true"></div>
      <div class="phone-url">{{ $t('forArtists.lab.phoneUrl') }}</div>
      <span class="phone-stage-badge">
        {{ $t('forArtists.lab.phoneStage', { stage: $t(STAGE_KEYS[curStage]) }) }}
      </span>
      <div class="phone-progress" aria-hidden="true">
        <i :style="{ width: `${Math.round(((curStage + 1) / STAGE_KEYS.length) * 100)}%` }"></i>
      </div>
      <div class="phone-meta">
        <div class="phone-meta-row">
          <span>{{ $t('forArtists.lab.phoneProgressLabel') }}</span>
          <b>{{ curStage + 1 }} / {{ STAGE_KEYS.length }}</b>
        </div>
        <div class="phone-meta-row">
          <span>{{ $t('forArtists.lab.phonePayLabel') }}</span>
          <b :class="tailPaid ? 'txt-open' : 'txt-ochre'">
            {{ tailPaid ? $t('forArtists.lab.phonePaidAll') : $t('forArtists.lab.phonePaidPart') }}
          </b>
        </div>
        <div class="phone-meta-row">
          <span>{{ $t('forArtists.lab.phoneSyncLabel') }}</span>
          <b>{{ $t('forArtists.lab.phoneSyncNow') }}</b>
        </div>
      </div>
      <button
        type="button"
        class="phone-dl-btn"
        :class="{ 'is-locked': dlLocked }"
        :disabled="curStage < STAGE_KEYS.length - 1 || dlLocked"
        @click="triggerOneTimeDownload"
      >
        {{ dlLocked
          ? $t('forArtists.lab.phoneDlLocked')
          : curStage === STAGE_KEYS.length - 1
            ? $t('forArtists.lab.phoneDlReady')
            : $t('forArtists.lab.phoneDlWait') }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import LabSpeechCard from './LabSpeechCard.vue'

const { t } = useI18n()

const STAGE_KEYS = [
  'forArtists.desk.stepDraft',
  'forArtists.desk.stepLine',
  'forArtists.lab.stepColor',
  'forArtists.desk.stepPolish',
  'forArtists.lab.stepDeliver'
] as const
/** 演示金额口径：与「收款节点」面板默认 30/70 × ¥800 一致（phonePaidPart 词条同数） */
const DEMO_TOTAL = 800
const DEMO_DEPOSIT = 300

const curStage = ref(1)
const tailPaid = ref(false)
const dlLocked = ref(false)
const phoneFlash = ref(false)
const slideCancelOpen = ref(false)
const slideVal = ref(0)
const cancelNotice = ref('')

let pulseRaf = 0
let pulseTimer: number | undefined

function clearPulse(): void {
  if (pulseRaf) {
    window.cancelAnimationFrame(pulseRaf)
    pulseRaf = 0
  }
  if (pulseTimer !== undefined) {
    window.clearTimeout(pulseTimer)
    pulseTimer = undefined
  }
}

function pulsePhone(): void {
  clearPulse()
  phoneFlash.value = false
  let syncDone = false
  const id = window.requestAnimationFrame(() => {
    pulseRaf = 0
    syncDone = true
    phoneFlash.value = true
    pulseTimer = window.setTimeout(() => {
      phoneFlash.value = false
      pulseTimer = undefined
    }, 420)
  })
  if (!syncDone) pulseRaf = id
}

function advanceStage(): void {
  cancelNotice.value = ''
  curStage.value = curStage.value < STAGE_KEYS.length - 1 ? curStage.value + 1 : 1
  if (curStage.value < STAGE_KEYS.length - 1) dlLocked.value = false
  pulsePhone()
}

function backStage(): void {
  if (curStage.value > 0 && curStage.value < STAGE_KEYS.length - 1) {
    cancelNotice.value = ''
    curStage.value -= 1
    dlLocked.value = false
    pulsePhone()
  }
}

function togglePayTail(): void {
  cancelNotice.value = ''
  tailPaid.value = !tailPaid.value
  pulsePhone()
}

function triggerOneTimeDownload(): void {
  if (curStage.value === STAGE_KEYS.length - 1 && !dlLocked.value) {
    dlLocked.value = true
    pulsePhone()
  }
}

function toggleSlideCancel(): void {
  slideCancelOpen.value = !slideCancelOpen.value
  slideVal.value = 0
}

function confirmSlideCancel(): void {
  cancelNotice.value = t('forArtists.lab.slideConfirmed')
  slideVal.value = 0
  slideCancelOpen.value = false
}

function onSlideCancel(): void {
  if (slideVal.value >= 98) confirmSlideCancel()
}

function onSlideRelease(): void {
  if (slideVal.value < 98) slideVal.value = 0
}

onUnmounted(() => {
  clearPulse()
})
</script>

<style scoped>
.sync-arena { display: grid; grid-template-columns: 1.15fr 0.85fr; gap: 20px; align-items: start; }
.sync-box { padding: 16px; border-radius: var(--r-card); border: 1px solid var(--portal-line); background: var(--portal-paper); }
.sync-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 16px; }
.sync-title { font-family: var(--font-display); font-size: 15px; font-weight: 600; color: var(--portal-ink); }
.chip-ddl { padding: 4px 8px; border-radius: var(--r-line); font-size: 11.5px; font-weight: 600; background: color-mix(in srgb, var(--portal-jade) 12%, transparent); color: var(--portal-jade); }
.v-timeline { list-style: none; position: relative; padding-left: 20px; display: grid; gap: 12px; }
.v-timeline::before { content: ''; position: absolute; left: 4px; top: 4px; bottom: 4px; width: 2px; background: var(--portal-line); }
.v-step { position: relative; display: flex; align-items: center; justify-content: space-between; font-size: 13px; color: var(--portal-ink-soft); }
.v-step::before { content: ''; position: absolute; left: -20px; width: 10px; height: 10px; border-radius: 50%; background: var(--portal-paper); border: 2px solid var(--portal-line); transition: background-color var(--dur-fast), border-color var(--dur-fast); }
.v-step.is-done::before { background: var(--portal-jade); border-color: var(--portal-jade); }
.v-step.is-now { color: var(--portal-ink); font-weight: 700; }
.v-step.is-now::before { background: var(--portal-seal); border-color: var(--portal-seal); }
.v-step-tag { font-size: 11.5px; }
.od-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; padding-top: 16px; border-top: 1px dashed var(--portal-line); }
.od-btn { min-height: 36px; padding: 0 12px; border-radius: var(--r-line); border: 1px solid var(--portal-line); background: var(--portal-surface); color: var(--portal-ink); font-family: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; transition: background-color var(--dur-fast), opacity var(--dur-fast); }
.od-btn:disabled { opacity: 0.4; cursor: not-allowed; }
.od-btn--primary { background: var(--portal-jade); border-color: var(--portal-jade); color: var(--portal-paper); }
.od-btn--pay { background: var(--portal-ink); border-color: var(--portal-ink); color: var(--portal-paper); }
.od-btn--warn { border-color: color-mix(in srgb, var(--color-warning) 50%, transparent); color: var(--color-warning); }
.od-btn--danger { border-color: color-mix(in srgb, var(--portal-seal) 50%, transparent); color: var(--portal-seal); margin-left: auto; }
.slide-cancel { margin-top: 12px; padding: 8px 12px; border-radius: var(--r-ctl); border: 1px solid color-mix(in srgb, var(--portal-seal) 38%, transparent); background: color-mix(in srgb, var(--portal-seal) 8%, transparent); display: flex; flex-wrap: wrap; align-items: center; gap: 12px; font-size: 12px; color: var(--portal-seal); }
.slide-cancel input { flex: 1; min-width: 120px; accent-color: var(--portal-seal); }
.slide-kb-btn { min-height: 32px; padding: 0 12px; border-radius: var(--r-line); border: 1px solid color-mix(in srgb, var(--portal-seal) 50%, transparent); background: var(--portal-surface); color: var(--portal-seal); font-family: inherit; font-size: 12px; font-weight: 600; cursor: pointer; }
.sync-notice { margin-top: 8px; font-size: 12px; color: var(--portal-seal); }
.phone-mock { border-radius: var(--r-card); border: 2px solid var(--portal-line); background: var(--portal-surface); padding: 16px; box-shadow: var(--shadow-card); transition: box-shadow 0.3s var(--ease-out); }
.phone-mock.is-flash { box-shadow: 0 0 0 3px color-mix(in srgb, var(--portal-jade) 32%, transparent), var(--shadow-pop); }
.phone-notch { width: 64px; height: 4px; border-radius: var(--r-pill); background: var(--portal-line); margin: 0 auto 12px; }
.phone-url { padding: 4px 8px; border-radius: var(--r-line); background: var(--portal-paper2); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: var(--portal-ink-soft); text-align: center; margin-bottom: 12px; }
.phone-stage-badge { display: inline-flex; align-items: center; padding: 4px 12px; border-radius: var(--r-pill); font-size: 12px; font-weight: 700; background: color-mix(in srgb, var(--portal-jade) 12%, transparent); color: var(--portal-jade); }
.phone-progress { margin-top: 12px; height: 8px; border-radius: var(--r-pill); background: var(--portal-paper2); overflow: hidden; }
.phone-progress i { display: block; height: 100%; background: var(--portal-jade); transition: width 0.4s var(--ease-out); }
.phone-meta { margin-top: 12px; display: grid; gap: 8px; font-size: 12.5px; color: var(--portal-ink-soft); }
/* 右值允许折行并右对齐：390 宽下「已写入订单，刷新即见最新状态」原先单行溢出被裁 */
.phone-meta-row { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; padding-bottom: 8px; border-bottom: 1px dashed var(--portal-line); }
.phone-meta-row > :first-child { flex: 0 0 auto; }
.phone-meta-row > :last-child { min-width: 0; text-align: right; overflow-wrap: anywhere; }
.txt-open { color: var(--color-success); }
.txt-ochre { color: var(--color-warning); }
.phone-dl-btn { margin-top: 12px; width: 100%; min-height: 44px; border: 0; border-radius: var(--r-ctl); background: var(--color-success); color: var(--portal-paper); font-family: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
.phone-dl-btn:disabled { background: var(--portal-paper2); color: var(--portal-ink-soft); cursor: not-allowed; }
.phone-dl-btn.is-locked { background: var(--portal-ink); color: var(--portal-paper); }
@media (max-width: 900px) { .sync-arena { grid-template-columns: 1fr; } }
@media (max-width: 768px) { .od-btn { min-height: 44px; } }
@media (prefers-reduced-motion: reduce) { .phone-progress i, .phone-mock { transition-duration: 0.01ms; } }
</style>
