<template>
  <!-- 实验室 02：自由收款节点（对齐真实后台 WorkflowPaymentEditor + PaymentBar；纯演示，不发请求） -->
  <div class="pay-arena">
    <div class="pay-box">
      <div class="pay-head">
        <span class="pay-title">{{ $t('forArtists.lab.payTitle') }}</span>
        <button type="button" class="pay-reset" :disabled="isDefault" @click="reset">{{ $t('forArtists.lab.payReset') }}</button>
      </div>
      <p class="pay-hint">{{ $t('forArtists.lab.payHint') }}</p>

      <div ref="trackRef" class="pay-bar" :class="{ 'is-dragging': drag !== null }">
        <div
          v-for="seg in segments"
          :key="seg.idx"
          class="pay-seg"
          :class="{ 'is-final': seg.isFinal, 'is-elastic': seg.idx === elasticIdx, 'is-detach': seg.idx === detachIdx }"
          :style="{ width: `${seg.bp / 100}%`, '--seg-tint': seg.tint }"
          :title="$t('forArtists.lab.payBarAria', { name: seg.name, pct: seg.pct })"
        >
          <span class="pay-seg-name">{{ seg.name }}</span>
          <b class="pay-seg-pct">{{ seg.pct }}%</b>
        </div>
        <div
          v-for="(h, i) in handles"
          :key="`h-${h.leftIdx}-${h.rightIdx}`"
          class="pay-handle"
          role="slider"
          tabindex="0"
          :style="{ left: `${h.at / 100}%` }"
          :aria-label="$t('forArtists.lab.payHandleAria', { left: h.leftName, right: h.rightName })"
          aria-valuemin="5"
          aria-valuemax="95"
          :aria-valuenow="h.leftPct"
          :aria-valuetext="$t('forArtists.lab.payBarAria', { name: h.leftName, pct: h.leftPct })"
          @pointerdown="onPointerDown($event, i)"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerCancel"
          @keydown="onHandleKey($event, i)"
        >
          <i aria-hidden="true"></i>
        </div>
      </div>
      <p class="pay-tip" :class="{ 'is-warn': tipWarn }" role="status">{{ tip }}</p>

      <ol class="pay-nodes">
        <li v-for="(bp, idx) in bps" :key="STAGE_KEYS[idx]" class="pay-node" :class="{ 'is-on': bp != null }">
          <span class="pay-node-name">{{ $t(STAGE_KEYS[idx]) }}</span>
          <span class="pay-node-pct">
            {{ bp == null ? $t('forArtists.lab.payOff') : idx === finalIdx ? $t('forArtists.lab.payFinalTag', { pct: bp / 100 }) : `${bp / 100}%` }}
          </span>
          <button
            type="button"
            role="switch"
            class="pay-switch"
            :aria-checked="bp != null ? 'true' : 'false'"
            :aria-label="$t('forArtists.lab.payToggle', { name: $t(STAGE_KEYS[idx]) })"
            :disabled="idx === finalIdx"
            :title="idx === finalIdx ? $t('forArtists.lab.payFinalLock') : undefined"
            @click="onToggle(idx)"
          >
            <i aria-hidden="true"></i>
          </button>
        </li>
      </ol>
      <p class="pay-note">{{ $t('forArtists.lab.paySnapshotNote') }}</p>
    </div>

    <div class="pay-phone">
      <div class="pay-notch" aria-hidden="true"></div>
      <div class="pay-url">{{ $t('forArtists.lab.phoneUrl') }}</div>
      <p class="pay-phone-title">{{ $t('forArtists.lab.payPhoneTitle') }}</p>
      <ul class="pay-list">
        <li v-for="(row, i) in phoneRows" :key="row.idx" class="pay-row" :class="{ 'is-next': i === 0 }">
          <span class="pay-row-name">
            {{ row.name }}
            <em v-if="i === 0">{{ $t('forArtists.lab.payNextDue') }}</em>
          </span>
          <span class="pay-row-pct">{{ row.pct }}%</span>
          <b class="pay-row-amt">¥{{ row.amount }}</b>
        </li>
      </ul>
      <div class="pay-total">
        <span>{{ $t('forArtists.lab.payTotal') }}</span>
        <b>¥{{ phoneSum }}</b>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  dragPair, finalIndex, keyStep, pxToBp, settleElastic, splitAmounts, toggleNode,
  type DragResult, type NodeBps
} from './labPayMath'

const { t } = useI18n()

/** 与 LabSyncPanel 同一套五段流程（草稿/线稿/铺色/细化/成图交付） */
const STAGE_KEYS = [
  'forArtists.desk.stepDraft',
  'forArtists.desk.stepLine',
  'forArtists.lab.stepColor',
  'forArtists.desk.stepPolish',
  'forArtists.lab.stepDeliver'
] as const
/** 演示总价，与 LabSyncPanel「全额 ¥800」同口径 */
const DEMO_TOTAL = 800
const DEFAULT_BPS: NodeBps = [3000, null, null, null, 7000]

const bps = ref<NodeBps>(DEFAULT_BPS.slice())
const tip = ref('')
const tipWarn = ref(false)

const finalIdx = computed(() => finalIndex(bps.value))
const isDefault = computed(() => bps.value.every((b, i) => b === DEFAULT_BPS[i]))
const payIdx = computed(() => bps.value.flatMap((b, i) => (b == null ? [] : [i])))
const nameOf = (idx: number) => t(STAGE_KEYS[idx])
const fmtPct = (bp: number) => String(Math.round(bp) / 100)

const segments = computed(() => payIdx.value.map((idx, n) => {
  const bp = bps.value[idx] as number
  return {
    idx, bp, name: nameOf(idx), pct: fmtPct(bp), isFinal: idx === finalIdx.value,
    // 非尾款段按序号递减玉色浓度，尾款段用赭色；color-mix 跟随门户明暗主题
    tint: idx === finalIdx.value ? 'var(--color-warning)' : `color-mix(in srgb, var(--portal-jade) ${100 - n * 18}%, var(--portal-ink))`
  }
}))

const handles = computed(() => {
  const out: Array<{ leftIdx: number; rightIdx: number; at: number; leftName: string; rightName: string; leftPct: string }> = []
  let acc = 0
  const ids = payIdx.value
  for (let n = 0; n < ids.length - 1; n += 1) {
    const l = ids[n]
    const r = ids[n + 1]
    acc += bps.value[l] as number
    out.push({ leftIdx: l, rightIdx: r, at: acc, leftName: nameOf(l), rightName: nameOf(r), leftPct: fmtPct(bps.value[l] as number) })
  }
  return out
})

const phoneRows = computed(() => {
  const ids = payIdx.value
  const amounts = splitAmounts(DEMO_TOTAL, ids.map((i) => bps.value[i] as number))
  return ids.map((idx, n) => ({ idx, name: nameOf(idx), pct: fmtPct(bps.value[idx] as number), amount: amounts[n] }))
})
const phoneSum = computed(() => phoneRows.value.reduce((s, r) => s + r.amount, 0))

function say(msg: string, warn = false): void {
  tip.value = msg
  tipWarn.value = warn
}

function reset(): void {
  bps.value = DEFAULT_BPS.slice()
  say('')
}

function onToggle(idx: number): void {
  const res = toggleNode(bps.value, idx, bps.value[idx] == null)
  if (res.error) {
    say(t(res.error === 'finalTooLow' ? 'forArtists.lab.payFinalTooLow' : 'forArtists.lab.payFinalLock'), true)
    return
  }
  bps.value = res.bps
  say('')
}

// ─── 拖拽（口径同 PaymentBar：吸附 1%、弹性区回弹、低于脱离线松手 = 关闭该期收款） ───
const trackRef = ref<HTMLElement | null>(null)
interface DragState { pointerId: number; leftIdx: number; rightIdx: number; startX: number; startL: number; startR: number; w: number; last: DragResult | null }
const drag = ref<DragState | null>(null)
const elasticIdx = ref<number | null>(null)
const detachIdx = ref<number | null>(null)

function sideToIdx(d: DragState, side: 'left' | 'right' | null): number | null {
  return side === 'left' ? d.leftIdx : side === 'right' ? d.rightIdx : null
}

function onPointerDown(e: PointerEvent, hi: number): void {
  const h = handles.value[hi]
  if (!h) return
  e.preventDefault()
  try { (e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId) } catch { /* 无活动指针（合成事件）时忽略 */ }
  drag.value = {
    pointerId: e.pointerId, leftIdx: h.leftIdx, rightIdx: h.rightIdx, startX: e.clientX,
    startL: bps.value[h.leftIdx] as number, startR: bps.value[h.rightIdx] as number,
    w: trackRef.value?.offsetWidth || 600, last: null
  }
}

function onPointerMove(e: PointerEvent): void {
  const d = drag.value
  if (!d || e.pointerId !== d.pointerId) return
  const res = dragPair(d.startL, d.startR, pxToBp(e.clientX - d.startX, d.w), d.rightIdx === finalIdx.value)
  d.last = res
  const next = bps.value.slice()
  next[d.leftIdx] = res.left
  next[d.rightIdx] = res.right
  bps.value = next
  elasticIdx.value = sideToIdx(d, res.elastic)
  detachIdx.value = sideToIdx(d, res.detach)
  if (res.detach) say(t('forArtists.lab.payDetachHint'), true)
  else if (res.elastic) say(t('forArtists.lab.payElasticHint'), true)
  else say('')
}

function endDrag(): void {
  drag.value = null
  elasticIdx.value = null
  detachIdx.value = null
}

function onPointerUp(e: PointerEvent): void {
  const d = drag.value
  if (!d || e.pointerId !== d.pointerId) return
  const res = d.last
  if (res?.detach) {
    // 脱离：丢弃本次拖动，按拖动前的比例关闭该期并入尾款（真后台 onDetach 重新加载后同效）
    const restored = bps.value.slice()
    restored[d.leftIdx] = d.startL
    restored[d.rightIdx] = d.startR
    const gone = sideToIdx(d, res.detach) as number
    bps.value = toggleNode(restored, gone, false).bps
    say(t('forArtists.lab.payDetached', { name: nameOf(gone) }))
  } else if (res?.elastic) {
    const [l, r] = settleElastic(res.left, res.right, res.elastic)
    const next = bps.value.slice()
    next[d.leftIdx] = l
    next[d.rightIdx] = r
    bps.value = next
    say('')
  }
  endDrag()
}

function onPointerCancel(): void {
  // 系统打断（触摸被抢走/捕获丢失）：不提交，回到拖动前（同 PaymentBar.onPointerCancel 的「不提交」口径）
  const d = drag.value
  if (!d) return
  const next = bps.value.slice()
  next[d.leftIdx] = d.startL
  next[d.rightIdx] = d.startR
  bps.value = next
  say('')
  endDrag()
}

function onHandleKey(e: KeyboardEvent, hi: number): void {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
  const h = handles.value[hi]
  if (!h) return
  e.preventDefault()
  const [l, r] = keyStep(bps.value[h.leftIdx] as number, bps.value[h.rightIdx] as number,
    e.key === 'ArrowLeft' ? 'left' : 'right', e.shiftKey ? 500 : 100)
  const next = bps.value.slice()
  next[h.leftIdx] = l
  next[h.rightIdx] = r
  bps.value = next
}

</script>

<style scoped>
.pay-arena { display: grid; grid-template-columns: 1.15fr 0.85fr; gap: 20px; align-items: start; }
.pay-box { padding: 16px; border-radius: var(--r-card); border: 1px solid var(--portal-line); background: var(--portal-paper); min-width: 0; }
.pay-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.pay-title { font-family: var(--font-display); font-size: 15px; font-weight: 600; color: var(--portal-ink); }
.pay-reset { min-height: 32px; padding: 0 12px; border-radius: var(--r-line); border: 1px solid var(--portal-line); background: var(--portal-surface); color: var(--portal-ink-soft); font-family: inherit; font-size: 12px; font-weight: 600; cursor: pointer; transition: opacity var(--dur-fast); }
.pay-reset:disabled { opacity: 0.4; cursor: default; }
.pay-hint { margin-top: 8px; font-size: 12.5px; line-height: 1.7; color: var(--portal-ink-soft); }

/* 比例条：段宽 = 基点；手柄独立绝对定位在段缝上，段本身可裁切文字 */
.pay-bar { position: relative; display: flex; height: 56px; margin-top: 16px; border-radius: var(--r-ctl); border: 1px solid var(--portal-line); background: var(--portal-paper2); touch-action: none; user-select: none; }
.pay-seg { container-type: inline-size; position: relative; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0; min-width: 0; overflow: hidden; background: color-mix(in srgb, var(--seg-tint) 16%, var(--portal-surface)); border-right: 1px solid var(--portal-line); transition: width 0.24s var(--ease-out), opacity var(--dur-fast); }
.pay-seg:first-child { border-radius: var(--r-ctl) 0 0 var(--r-ctl); }
.pay-seg:last-child { border-right: 0; border-radius: 0 var(--r-ctl) var(--r-ctl) 0; }
.pay-seg:only-child { border-radius: var(--r-ctl); }
.pay-bar.is-dragging .pay-seg { transition: opacity var(--dur-fast); }
.pay-seg.is-elastic { opacity: 0.55; }
.pay-seg.is-detach { opacity: 0.35; outline: 2px dashed var(--portal-seal); outline-offset: -4px; }
.pay-seg-name { max-width: 92%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11.5px; color: var(--portal-ink-soft); }
.pay-seg-pct { font-size: 14px; font-variant-numeric: tabular-nums; color: color-mix(in srgb, var(--seg-tint) 72%, var(--portal-ink)); }
/* 段太窄时按实际像素宽收起文字（名字/百分比进 title 与手柄 aria），不再被裁半个字 */
@container (max-width: 80px) { .pay-seg-name { display: none; } }
@container (max-width: 40px) { .pay-seg-pct { opacity: 0; } }
.pay-handle { position: absolute; top: 4px; bottom: 4px; width: 24px; margin-left: -12px; z-index: 2; display: flex; align-items: center; justify-content: center; border-radius: var(--r-line); cursor: col-resize; touch-action: none; outline: none; transition: background-color var(--dur-fast); }
.pay-bar:not(.is-dragging) .pay-handle { transition: left 0.24s var(--ease-out), background-color var(--dur-fast); }
.pay-handle i { width: 4px; height: 24px; border-radius: var(--r-pill); background: var(--portal-ink-soft); opacity: 0.5; transition: opacity var(--dur-fast), transform var(--dur-fast); }
.pay-handle:hover, .pay-handle:focus-visible { background: color-mix(in srgb, var(--portal-jade) 14%, transparent); }
.pay-handle:hover i, .pay-handle:focus-visible i { opacity: 1; transform: scaleY(1.2); }
.pay-handle:focus-visible { box-shadow: 0 0 0 2px var(--portal-jade); }
.pay-tip { min-height: 20px; margin-top: 8px; font-size: 12px; line-height: 20px; color: var(--portal-jade); }
.pay-tip.is-warn { color: var(--portal-seal); }

.pay-nodes { list-style: none; margin-top: 8px; display: grid; gap: 4px; }
.pay-node { display: grid; grid-template-columns: 1fr auto auto; align-items: center; gap: 12px; min-height: 40px; padding: 0 8px 0 12px; border-radius: var(--r-line); font-size: 13px; color: var(--portal-ink-soft); transition: background-color var(--dur-fast), color var(--dur-fast); }
.pay-node.is-on { background: var(--portal-surface); color: var(--portal-ink); }
.pay-node-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pay-node-pct { font-size: 12px; font-variant-numeric: tabular-nums; }
.pay-node.is-on .pay-node-pct { font-weight: 700; }
.pay-switch { position: relative; width: 40px; height: 24px; border-radius: var(--r-pill); border: 0; padding: 0; background: var(--portal-line); cursor: pointer; transition: background-color var(--dur-fast); }
.pay-switch i { position: absolute; top: 4px; left: 4px; width: 16px; height: 16px; border-radius: 50%; background: var(--portal-surface); box-shadow: var(--shadow-card); transition: transform 0.2s var(--ease-out); }
.pay-switch[aria-checked='true'] { background: var(--portal-jade); }
.pay-switch[aria-checked='true'] i { transform: translateX(16px); }
.pay-switch:disabled { opacity: 0.55; cursor: not-allowed; }
.pay-switch:focus-visible { outline: 2px solid var(--portal-jade); outline-offset: 2px; }
.pay-note { margin-top: 12px; padding-top: 12px; border-top: 1px dashed var(--portal-line); font-size: 11.5px; line-height: 1.7; color: var(--portal-ink-soft); }

/* 客户手机：与 LabSyncPanel 的 phone-mock 同一视觉 */
.pay-phone { border-radius: var(--r-card); border: 2px solid var(--portal-line); background: var(--portal-surface); padding: 16px; box-shadow: var(--shadow-card); min-width: 0; }
.pay-notch { width: 64px; height: 4px; border-radius: var(--r-pill); background: var(--portal-line); margin: 0 auto 12px; }
.pay-url { padding: 4px 8px; border-radius: var(--r-line); background: var(--portal-paper2); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: var(--portal-ink-soft); text-align: center; overflow-wrap: anywhere; }
.pay-phone-title { margin-top: 12px; font-size: 13px; font-weight: 700; color: var(--portal-ink); }
.pay-list { list-style: none; margin-top: 8px; display: grid; gap: 4px; }
.pay-row { display: grid; grid-template-columns: 1fr auto auto; align-items: baseline; gap: 8px; padding: 8px; border-radius: var(--r-line); font-size: 12.5px; color: var(--portal-ink-soft); animation: pay-row-in 0.28s var(--ease-out); }
.pay-row.is-next { background: color-mix(in srgb, var(--portal-jade) 10%, transparent); color: var(--portal-ink); }
.pay-row-name { min-width: 0; overflow-wrap: anywhere; }
.pay-row-name em { margin-left: 4px; padding: 0 8px; border-radius: var(--r-pill); font-style: normal; font-size: 11px; font-weight: 700; background: var(--portal-jade); color: var(--portal-paper); white-space: nowrap; }
.pay-row-pct { font-size: 11.5px; font-variant-numeric: tabular-nums; }
.pay-row-amt { font-variant-numeric: tabular-nums; color: var(--portal-ink); }
.pay-total { display: flex; justify-content: space-between; align-items: baseline; margin-top: 8px; padding: 8px 8px 0; border-top: 1px dashed var(--portal-line); font-size: 12.5px; color: var(--portal-ink-soft); }
.pay-total b { font-size: 16px; color: var(--portal-ink); font-variant-numeric: tabular-nums; }
@keyframes pay-row-in { from { opacity: 0; transform: translate3d(0, -4px, 0); } }
@media (max-width: 900px) { .pay-arena { grid-template-columns: 1fr; } }
@media (max-width: 768px) {
  .pay-node { min-height: 44px; }
  .pay-reset { min-height: 44px; }
  .pay-handle { width: 32px; margin-left: -16px; }
  .pay-switch::after { content: ''; position: absolute; inset: -12px -4px; }
}
@media (prefers-reduced-motion: reduce) {
  .pay-seg, .pay-handle, .pay-switch, .pay-switch i, .pay-row, .pay-bar:not(.is-dragging) .pay-handle { transition-duration: 0.01ms; animation: none; }
}
</style>
