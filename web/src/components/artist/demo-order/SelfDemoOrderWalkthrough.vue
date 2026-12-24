<template>
  <!-- REQ-045 I13 · 不污染真实订单的自助演练单：纯内存走通 选款→下单回执→接单→推进→买家查单。
       零网络请求、零真实存储写入（状态只活在组件生命周期内）；模板零硬编码中文，全部走 selfDemoOrder 词条。
       可达性：全部交互走原生 button（键盘/触屏可达，min-height 44px）；档位组 role=radiogroup 支持方向键；
       尊重 prefers-reduced-motion；360/390/1440 自适应（clamp 栅格，无固定宽度断言）。 -->
  <section class="demo-order" aria-labelledby="demo-order-title">
    <!-- 常驻演练模式横幅：任何阶段都醒目标记 + 退出按钮 -->
    <div class="demo-banner">
      <p class="demo-banner-badge">{{ t('selfDemoOrder.modeBadge') }}</p>
      <button type="button" class="demo-btn demo-btn-exit" @click="onExit">
        {{ t('selfDemoOrder.exit') }}
      </button>
    </div>
    <p v-if="justExited" class="demo-exit-note" role="status">{{ t('selfDemoOrder.exitDone') }}</p>

    <div class="demo-head">
      <h2 id="demo-order-title" class="demo-title">{{ t('selfDemoOrder.title') }}</h2>
      <p class="demo-sub">{{ t('selfDemoOrder.subtitle') }}</p>
    </div>

    <!-- 5 步进度条（纯展示，当前步高亮） -->
    <ol class="demo-steps" :aria-label="t('selfDemoOrder.stepsLabel')">
      <li
        v-for="(stepKey, idx) in STEP_KEYS"
        :key="stepKey"
        class="demo-step"
        :class="{ 'is-current': idx === stepIndex, 'is-done': idx < stepIndex }"
        :aria-current="idx === stepIndex ? 'step' : undefined"
      >
        <span class="demo-step-num" aria-hidden="true">{{ idx < stepIndex ? '✓' : idx + 1 }}</span>
        <span class="demo-step-name">{{ t(stepKey) }}</span>
      </li>
    </ol>

    <!-- 阶段一：选款填需求（买家视角） -->
    <div v-if="phase === 'select'" class="demo-panel">
      <p class="demo-hint">{{ t('selfDemoOrder.selectHint') }}</p>
      <div
        ref="sizeGroupRef"
        class="demo-sizes"
        role="radiogroup"
        :aria-label="t('selfDemoOrder.sizeLabel')"
        @keydown="onSizeKeydown"
      >
        <button
          v-for="size in sizeOptions"
          :key="size.id"
          type="button"
          role="radio"
          class="demo-size"
          :class="{ 'is-on': selectedSizeId === size.id }"
          :data-demo-size="size.id"
          :aria-checked="selectedSizeId === size.id ? 'true' : 'false'"
          :tabindex="sizeTabIndex(size.id)"
          @click="onSizeClick(size.id)"
        >
          <span class="demo-size-name">{{ resolveLabel(size) }}</span>
          <b class="demo-size-price">{{ t('selfDemoOrder.priceDisplay', { amount: size.price }) }}</b>
        </button>
      </div>
      <label class="demo-field">
        <span class="demo-field-label">{{ t('selfDemoOrder.briefLabel') }}</span>
        <textarea
          v-model="brief"
          class="demo-brief"
          rows="3"
          :placeholder="t('selfDemoOrder.briefPlaceholder')"
        ></textarea>
      </label>
      <p v-if="sizeRequiredVisible" class="demo-error" role="alert">
        {{ t('selfDemoOrder.sizeRequired') }}
      </p>
      <button type="button" class="demo-btn demo-btn-primary" @click="onSubmit">
        {{ t('selfDemoOrder.submitBtn') }}
      </button>
    </div>

    <!-- 阶段二：下单回执（演示单号 + 隔离边界说明） -->
    <div v-else-if="phase === 'submitted'" class="demo-panel">
      <h3 class="demo-panel-title">{{ t('selfDemoOrder.receiptTitle') }}</h3>
      <dl class="demo-receipt">
        <div class="demo-receipt-row">
          <dt>{{ t('selfDemoOrder.receiptOrderNoLabel') }}</dt>
          <dd class="demo-order-no">{{ receipt?.orderNo }}</dd>
        </div>
        <div class="demo-receipt-row">
          <dt>{{ t('selfDemoOrder.receiptSizeLabel') }}</dt>
          <dd>{{ resolveLabel(selectedSize) }}</dd>
        </div>
        <div v-if="receipt?.brief" class="demo-receipt-row">
          <dt>{{ t('selfDemoOrder.receiptBriefLabel') }}</dt>
          <dd class="demo-receipt-brief">{{ receipt.brief }}</dd>
        </div>
      </dl>
      <p class="demo-demo-note">{{ t('selfDemoOrder.receiptDemoNote') }}</p>
      <p class="demo-boundary">{{ t('selfDemoOrder.boundary') }}</p>
      <p class="demo-hint">{{ t('selfDemoOrder.acceptHint') }}</p>
      <button type="button" class="demo-btn demo-btn-primary" @click="onAccept">
        {{ t('selfDemoOrder.acceptBtn') }}
      </button>
    </div>

    <!-- 阶段三：画师接单 -->
    <div v-else-if="phase === 'accepted'" class="demo-panel">
      <h3 class="demo-panel-title">{{ t('selfDemoOrder.acceptedTitle') }}</h3>
      <p class="demo-hint">{{ t('selfDemoOrder.acceptedHint') }}</p>
      <p class="demo-boundary">{{ t('selfDemoOrder.boundary') }}</p>
      <button type="button" class="demo-btn demo-btn-primary" @click="onStartProgress">
        {{ t('selfDemoOrder.startProgressBtn') }}
      </button>
    </div>

    <!-- 阶段四：推进制作节点（画师视角） -->
    <div v-else-if="phase === 'progress'" class="demo-panel">
      <p class="demo-hint">{{ t('selfDemoOrder.progressHint') }}</p>
      <ol class="demo-stages" :aria-label="t('selfDemoOrder.stagesLabel')">
        <li
          v-for="(stage, idx) in stageOptions"
          :key="stage.id"
          class="demo-stage"
          :class="stageClass(idx)"
        >
          <span class="demo-stage-dot" aria-hidden="true"></span>
          <span>{{ resolveLabel(stage) }}</span>
        </li>
      </ol>
      <p class="demo-stage-live" role="status">
        {{
          currentStageIndex < 0
            ? t('selfDemoOrder.trackNotStarted')
            : isProgressComplete
              ? t('selfDemoOrder.progressDone')
              : t('selfDemoOrder.currentStage', { name: resolveLabel(currentStageOption) })
        }}
      </p>
      <div class="demo-actions">
        <button
          type="button"
          class="demo-btn demo-btn-primary"
          :disabled="isProgressComplete"
          @click="onAdvance"
        >
          {{ t('selfDemoOrder.progressBtn') }}
        </button>
        <button type="button" class="demo-btn" @click="onGoTrack">
          {{ t('selfDemoOrder.trackEntryBtn') }}
        </button>
      </div>
    </div>

    <!-- 阶段五：买家视角查单 -->
    <div v-else class="demo-panel">
      <h3 class="demo-panel-title">{{ t('selfDemoOrder.trackTitle') }}</h3>
      <p class="demo-order-no-line">{{ t('selfDemoOrder.trackOrderNo', { no: receipt?.orderNo ?? '' }) }}</p>
      <p v-if="receipt?.brief" class="demo-receipt-brief">{{ receipt.brief }}</p>
      <ol class="demo-stages" :aria-label="t('selfDemoOrder.stagesLabel')">
        <li
          v-for="(stage, idx) in stageOptions"
          :key="stage.id"
          class="demo-stage"
          :class="stageClass(idx)"
        >
          <span class="demo-stage-dot" aria-hidden="true"></span>
          <span>{{ resolveLabel(stage) }}</span>
        </li>
      </ol>
      <p class="demo-stage-live" role="status">
        {{
          currentStageIndex >= 0
            ? t('selfDemoOrder.currentStage', { name: resolveLabel(currentStageOption) })
            : t('selfDemoOrder.trackNotStarted')
        }}
      </p>
      <p class="demo-boundary">{{ t('selfDemoOrder.boundary') }}</p>
      <p class="demo-finish">{{ t('selfDemoOrder.trackFinish') }}</p>
      <button type="button" class="demo-btn demo-btn-primary" @click="onExit">
        {{ t('selfDemoOrder.restartBtn') }}
      </button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  DEMO_SIZE_OPTIONS,
  DEMO_STAGE_OPTIONS,
  createDemoOrderModel,
  type DemoSizeOption,
  type DemoStageOption
} from './demoOrderModel'

const props = defineProps<{
  customSizes?: readonly DemoSizeOption[]
  customStages?: readonly DemoStageOption[]
}>()

const { t } = useI18n()

const sizeOptions = computed<readonly DemoSizeOption[]>(() =>
  props.customSizes && props.customSizes.length > 0 ? props.customSizes : DEMO_SIZE_OPTIONS
)
const stageOptions = computed<readonly DemoStageOption[]>(() =>
  props.customStages && props.customStages.length > 0 ? props.customStages : DEMO_STAGE_OPTIONS
)

// 纯内存演示状态：不接 api、不进 store、不落任何存储
const demo = createDemoOrderModel({
  sizes: () => sizeOptions.value,
  stages: () => stageOptions.value
})
const { phase, selectedSizeId, brief, receipt, currentStageIndex, selectedSize, isProgressComplete } = demo

watch(sizeOptions, (list) => {
  if (phase.value === 'select' && selectedSizeId.value && !list.some(s => s.id === selectedSizeId.value)) {
    selectedSizeId.value = null
  }
})

watch(stageOptions, (list) => {
  if (currentStageIndex.value >= list.length) {
    currentStageIndex.value = list.length - 1
  }
})

function resolveLabel(item: { label?: string; labelKey?: string } | null | undefined): string {
  if (!item) return ''
  return item.label ?? (item.labelKey ? t(item.labelKey) : '')
}

/** 选款未选就点提交的软提示；任何选择/提交动作都会清掉 */
const sizeRequiredVisible = ref(false)
/** 退出后 aria-live 确认条；重新开始选款即隐藏 */
const justExited = ref(false)
/** 档位组引用：方向键换选后把焦点挪到新按钮（roving tabindex 的后半程） */
const sizeGroupRef = ref<HTMLElement | null>(null)

const STEP_KEYS = [
  'selfDemoOrder.stepSelect',
  'selfDemoOrder.stepSubmitted',
  'selfDemoOrder.stepAccepted',
  'selfDemoOrder.stepProgress',
  'selfDemoOrder.stepTrack'
] as const

const stepIndex = computed<number>(() => {
  switch (phase.value) {
    case 'select': return 0
    case 'submitted': return 1
    case 'accepted': return 2
    case 'progress': return 3
    default: return 4
  }
})

/** 当前节点对象；-1（未开始）时给第一个节点占位，仅用于 currentStage 文案兜底 */
const currentStageOption = computed<DemoStageOption>(() => {
  const list = stageOptions.value
  const idx = currentStageIndex.value
  return list[idx >= 0 && idx < list.length ? idx : 0] ?? DEMO_STAGE_OPTIONS[0]
})

/** roving tabindex：选中项可聚焦，未选任何项时第一个可聚焦，其余移出 Tab 序 */
function sizeTabIndex(id: string): number {
  if (selectedSizeId.value === id) return 0
  if (selectedSizeId.value == null && sizeOptions.value[0]?.id === id) return 0
  return -1
}

function onSizeClick(id: string): void {
  demo.selectSize(id)
  sizeRequiredVisible.value = false
  justExited.value = false
}

/** 方向键换选档位（↑↓←→ 环绕），并把焦点移到新按钮 */
function onSizeKeydown(e: KeyboardEvent): void {
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowDown' && e.key !== 'ArrowLeft' && e.key !== 'ArrowUp') return
  e.preventDefault()
  const ids = sizeOptions.value.map(s => s.id)
  const cur = selectedSizeId.value ?? ids[0]
  if (cur == null) return
  const curIdx = ids.indexOf(cur)
  const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1
  const next = ids[(curIdx + delta + ids.length) % ids.length]
  if (next == null || next === cur) return
  onSizeClick(next)
  sizeGroupRef.value
    ?.querySelector<HTMLButtonElement>(`[data-demo-size="${next}"]`)
    ?.focus({ preventScroll: true })
}

function onSubmit(): void {
  justExited.value = false
  if (!demo.submit()) {
    sizeRequiredVisible.value = true
    return
  }
  sizeRequiredVisible.value = false
}

function onAccept(): void {
  demo.accept()
}

function onStartProgress(): void {
  demo.startProgress()
}

function onAdvance(): void {
  demo.advance()
}

function onGoTrack(): void {
  demo.goTrack()
}

function onExit(): void {
  demo.exitAndReset()
  sizeRequiredVisible.value = false
  justExited.value = true
}

/** 节点三态：已过 = done、当前 = current、未来 = pending（未开始时全部 pending） */
function stageClass(idx: number): 'is-done' | 'is-current' | 'is-pending' {
  const cur = currentStageIndex.value
  if (idx < cur) return 'is-done'
  if (idx === cur) return 'is-current'
  return 'is-pending'
}
</script>

<style scoped>
.demo-order {
  max-width: 720px;
  margin: 0 auto;
  padding: clamp(16px, 4vw, 32px);
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* ── 常驻演练模式横幅 ── */
.demo-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
  padding: 10px 14px;
  border: 1.5px solid var(--th);
  border-radius: var(--r-m);
  background: var(--th-t);
}
.demo-banner-badge {
  margin: 0;
  font-size: calc(var(--font-scale, 1) * 13px);
  font-weight: 700;
  color: var(--th);
  letter-spacing: 0.02em;
}
.demo-exit-note {
  margin: 0;
  padding: 8px 14px;
  font-size: calc(var(--font-scale, 1) * 12.5px);
  color: var(--ink2);
  border: 1px dashed var(--line);
  border-radius: var(--r-s);
  background: var(--paper2);
}

/* ── 标题与 5 步进度条 ── */
.demo-head { display: flex; flex-direction: column; gap: 4px; }
.demo-title {
  margin: 0;
  font-family: var(--f-d);
  font-size: calc(var(--font-scale, 1) * 20px);
  font-weight: 700;
  color: var(--ink);
}
.demo-sub {
  margin: 0;
  font-size: calc(var(--font-scale, 1) * 13px);
  line-height: 1.7;
  color: var(--ink3);
}
.demo-steps {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.demo-step {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 12px 4px 6px;
  border: 1px solid var(--line);
  border-radius: var(--r-pill);
  font-size: calc(var(--font-scale, 1) * 12px);
  color: var(--ink3);
  background: var(--paper2);
  transition: border-color var(--dur-fast), color var(--dur-fast), background-color var(--dur-fast);
}
.demo-step-num {
  display: inline-grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--line);
  color: var(--ink2);
  font-size: 11px;
  font-weight: 700;
}
.demo-step.is-done { border-color: var(--sl); color: var(--sl); }
.demo-step.is-done .demo-step-num { background: var(--sl-t); color: var(--sl); }
.demo-step.is-current { border-color: var(--hq); color: var(--hq); font-weight: 600; }
.demo-step.is-current .demo-step-num { background: var(--hq); color: var(--paper); }

/* ── 阶段面板 ── */
.demo-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: clamp(14px, 3vw, 24px);
  border: 1px solid var(--line);
  border-radius: var(--r-l);
  background: var(--card);
  box-shadow: var(--shadow-card);
}
.demo-panel-title {
  margin: 0;
  font-family: var(--f-d);
  font-size: calc(var(--font-scale, 1) * 16px);
  font-weight: 700;
  color: var(--ink);
}
.demo-hint {
  margin: 0;
  font-size: calc(var(--font-scale, 1) * 13px);
  line-height: 1.7;
  color: var(--ink3);
}

/* 档位选择（radiogroup）：卡片式 radio 按钮 */
.demo-sizes {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 10px;
}
.demo-size {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  min-height: 64px;
  padding: 12px 10px;
  border: 1.5px solid var(--line);
  border-radius: var(--r-m);
  background: var(--paper2);
  font-family: inherit;
  cursor: pointer;
  transition: border-color var(--dur-fast), background-color var(--dur-fast), box-shadow var(--dur-fast);
}
.demo-size:hover { border-color: var(--hq); }
.demo-size:focus-visible {
  outline: 2px solid var(--hq);
  outline-offset: 2px;
}
.demo-size.is-on {
  border-color: var(--hq);
  background: var(--hq-t);
  box-shadow: var(--shadow-card);
}
.demo-size-name {
  font-size: calc(var(--font-scale, 1) * 14px);
  font-weight: 600;
  color: var(--ink);
}
.demo-size-price {
  font-size: calc(var(--font-scale, 1) * 12px);
  color: var(--ink2);
  font-variant-numeric: tabular-nums;
}

/* 需求描述 */
.demo-field { display: flex; flex-direction: column; gap: 6px; }
.demo-field-label {
  font-size: calc(var(--font-scale, 1) * 12.5px);
  font-weight: 600;
  color: var(--ink2);
}
.demo-brief {
  padding: 10px 12px;
  border: 1px solid var(--line2);
  border-radius: var(--r-m);
  background: var(--card);
  color: var(--ink);
  font-family: inherit;
  font-size: calc(var(--font-scale, 1) * 13px);
  line-height: 1.7;
  resize: vertical;
}
.demo-brief:focus-visible {
  outline: 2px solid var(--hq);
  outline-offset: 1px;
}
.demo-error {
  margin: 0;
  padding: 8px 12px;
  font-size: calc(var(--font-scale, 1) * 12.5px);
  color: var(--zs);
  border: 1px solid var(--zs);
  border-radius: var(--r-s);
  background: var(--zs-t);
}

/* 回执 */
.demo-receipt {
  margin: 0;
  padding: 4px 14px;
  border: 1px dashed var(--line2);
  border-radius: var(--r-m);
  background: var(--paper2);
  display: flex;
  flex-direction: column;
}
.demo-receipt-row {
  display: flex;
  gap: 12px;
  padding: 8px 0;
  border-bottom: 1px dashed var(--line);
  font-size: calc(var(--font-scale, 1) * 13px);
}
.demo-receipt-row:last-child { border-bottom: none; }
.demo-receipt dt {
  min-width: 5.5em;
  color: var(--ink4);
  font-weight: 600;
}
.demo-receipt dd { margin: 0; color: var(--ink); flex: 1; }
.demo-order-no {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-weight: 700;
  color: var(--zs);
  letter-spacing: 0.03em;
  word-break: break-all;
}
.demo-order-no-line {
  margin: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: calc(var(--font-scale, 1) * 13.5px);
  font-weight: 700;
  color: var(--zs);
  word-break: break-all;
}
.demo-receipt-brief {
  margin: 0;
  font-size: calc(var(--font-scale, 1) * 13px);
  line-height: 1.7;
  color: var(--ink2);
}
.demo-demo-note {
  margin: 0;
  padding: 8px 12px;
  font-size: calc(var(--font-scale, 1) * 12.5px);
  color: var(--th);
  border: 1px solid var(--th);
  border-radius: var(--r-s);
  background: var(--th-t);
}
.demo-boundary {
  margin: 0;
  font-size: calc(var(--font-scale, 1) * 12px);
  font-weight: 600;
  color: var(--ink3);
}

/* 制作节点时间线（progress 与 track 两视图共用样式） */
.demo-stages {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.demo-stage {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: var(--r-m);
  background: var(--paper2);
  font-size: calc(var(--font-scale, 1) * 13.5px);
  color: var(--ink4);
  transition: border-color var(--dur-mid), color var(--dur-mid), background-color var(--dur-mid);
}
.demo-stage-dot {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 2px solid var(--line2);
  background: var(--paper2);
  flex: none;
}
.demo-stage.is-done { color: var(--sl); }
.demo-stage.is-done .demo-stage-dot { border-color: var(--sl); background: var(--sl); }
.demo-stage.is-current {
  color: var(--ink);
  font-weight: 600;
  border-color: var(--hq);
  background: var(--hq-t);
}
.demo-stage.is-current .demo-stage-dot { border-color: var(--hq); background: var(--hq-t2); }
.demo-stage-live {
  margin: 0;
  font-size: calc(var(--font-scale, 1) * 13px);
  color: var(--ink2);
}
.demo-finish {
  margin: 0;
  padding: 10px 12px;
  font-size: calc(var(--font-scale, 1) * 13.5px);
  line-height: 1.7;
  font-weight: 600;
  color: var(--sl);
  border: 1px solid var(--sl);
  border-radius: var(--r-m);
  background: var(--sl-t);
}

/* ── 按钮：可点击目标 ≥44px（键盘/触屏红线） ── */
.demo-btn {
  min-height: 44px;
  min-width: 44px;
  padding: 0 18px;
  border: 1px solid var(--line2);
  border-radius: var(--r-m);
  background: var(--card);
  color: var(--ink);
  font-family: inherit;
  font-size: calc(var(--font-scale, 1) * 14px);
  font-weight: 600;
  cursor: pointer;
  align-self: flex-start;
  transition: border-color var(--dur-fast), background-color var(--dur-fast), transform var(--dur-fast);
}
.demo-btn:hover { border-color: var(--hq); }
.demo-btn:focus-visible {
  outline: 2px solid var(--hq);
  outline-offset: 2px;
}
.demo-btn:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}
.demo-btn-primary {
  border-color: var(--hq);
  background: var(--hq);
  color: var(--paper);
}
.demo-btn-primary:hover { background: var(--hq-d); border-color: var(--hq-d); }
.demo-btn-exit {
  border-color: var(--th);
  background: var(--card);
  color: var(--th);
}
.demo-btn-exit:hover { background: var(--th-t); }
.demo-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

/* 窄屏（360/390）：横幅、步骤条、按钮铺得更满 */
@media (max-width: 420px) {
  .demo-banner { align-items: stretch; flex-direction: column; }
  .demo-btn-exit { align-self: stretch; }
  .demo-steps { gap: 6px; }
  .demo-step { padding: 4px 10px 4px 5px; }
  .demo-sizes { grid-template-columns: repeat(auto-fit, minmax(96px, 1fr)); }
  .demo-actions { flex-direction: column; align-items: stretch; }
  .demo-actions .demo-btn { align-self: stretch; }
  .demo-panel .demo-btn { align-self: stretch; }
}

/* 减少动效：所有过渡压平（触屏用户偏好/系统开关都生效） */
@media (prefers-reduced-motion: reduce) {
  .demo-step,
  .demo-size,
  .demo-stage,
  .demo-btn {
    transition: none;
  }
}
</style>
