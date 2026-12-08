<template>
  <!-- 算价器 · 画师视角：增项库胶囊拖到尺寸行启用 / 尺寸三态 / 本尺寸差异价（对齐 ArtStyleManager + StyleCard + AddonSettingsDialog） -->
  <div class="ca">
    <div class="ca-styles">
      <button
        v-for="st in STYLES"
        :key="st.id"
        type="button"
        class="ca-style"
        :class="{ 'is-on': s.style === st.id }"
        @click="s.style = st.id"
      >
        {{ $t(st.nameKey) }}
      </button>
    </div>

    <div
      class="ca-pool"
      :class="{ 'is-drop': dropOn === 'pool' }"
      @dragover.prevent="dropOn = drag?.from ? 'pool' : null"
      @dragleave="dropOn = null"
      @drop.prevent="onDropPool"
    >
      <span class="ca-label">{{ $t('forArtists.lab.calcPoolTitle') }}</span>
      <div class="ca-chips">
        <span
          v-for="a in ADDONS"
          :key="a.id"
          class="ca-chip ca-chip--pool"
          draggable="true"
          :data-addon="a.id"
          @dragstart="onDragStart($event, a.id, null)"
          @dragend="onDragEnd"
        >{{ $t(a.shortKey) }}</span>
      </div>
      <p class="ca-hint">{{ $t('forArtists.lab.calcPoolHint') }}</p>
    </div>

    <ul class="ca-sizes">
      <li
        v-for="(sz, si) in sizes"
        :key="sz.id"
        class="ca-size"
        :class="{ 'is-drop': dropOn === sz.id, [`is-${s.sizeState[sz.id]}`]: true }"
        :data-size="sz.id"
        @dragover.prevent="dropOn = sz.id"
        @dragleave.self="dropOn = null"
        @drop.prevent="onDropSize(sz.id)"
      >
        <div class="ca-size-head">
          <b>{{ $t(sz.nameKey) }}</b>
          <span class="ca-price">¥{{ sz.price }}</span>
          <div class="ca-tri" role="radiogroup" :aria-label="$t('forArtists.lab.calcSizeStateAria', { name: $t(sz.nameKey) })">
            <button
              v-for="opt in TRI"
              :key="opt.id"
              type="button"
              role="radio"
              class="ca-tri-btn"
              :class="{ 'is-on': s.sizeState[sz.id] === opt.id }"
              :aria-checked="s.sizeState[sz.id] === opt.id ? 'true' : 'false'"
              :data-state="opt.id"
              @click="setState(sz.id, opt.id)"
            >
              {{ $t(opt.labelKey) }}
            </button>
          </div>
        </div>
        <div class="ca-chips">
          <span
            v-for="a in enabledOf(sz.id)"
            :key="a.id"
            class="ca-chip"
            :class="{ 'is-diff': hasDiff(sz.id, a.id) }"
            draggable="true"
            :data-addon="a.id"
            @dragstart="onDragStart($event, a.id, sz.id)"
            @dragend="onDragEnd"
          >
            {{ $t(a.shortKey) }}<template v-if="a.kind !== 'percent'"> ¥{{ addonPrice(s, sz.id, a.id) }}</template>
            <em v-if="hasDiff(sz.id, a.id)">{{ $t('forArtists.lab.calcDiffTag') }}</em>
            <button
              type="button"
              class="ca-chip-x"
              :aria-label="$t('forArtists.lab.calcRemoveAddon', { size: $t(sz.nameKey), addon: $t(a.shortKey) })"
              @click="toggle(sz.id, a.id, false)"
            >×</button>
          </span>
          <button
            v-if="si === 0 && isEnabled(s, sz.id, DIFF_DEMO.addon)"
            type="button"
            class="ca-diff"
            @click="toggleDiff(sz.id)"
          >
            {{ hasDiff(sz.id, DIFF_DEMO.addon) ? $t('forArtists.lab.calcDiffClear') : $t('forArtists.lab.calcDiffSet', { price: DIFF_DEMO.price }) }}
          </button>
          <button
            type="button"
            class="ca-add"
            :aria-expanded="menuFor === sz.id ? 'true' : 'false'"
            @click="menuFor = menuFor === sz.id ? null : sz.id"
          >
            {{ $t('forArtists.lab.calcAddMenu') }}
          </button>
        </div>
        <div v-if="menuFor === sz.id" class="ca-menu">
          <label v-for="a in ADDONS" :key="a.id" class="ca-menu-item">
            <input
              type="checkbox"
              :checked="isEnabled(s, sz.id, a.id)"
              :data-addon="a.id"
              @change="toggle(sz.id, a.id, ($event.target as HTMLInputElement).checked)"
            />
            <span>{{ $t(a.shortKey) }}</span>
          </label>
        </div>
      </li>
    </ul>
    <p class="ca-note">{{ $t('forArtists.lab.calcPriorityHint') }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  ADDONS, CALC_KEY, DIFF_DEMO, STYLES, addonPrice, createCalcState, isEnabled, styleOf,
  type AddonId, type SizeState
} from './labCalcModel'

const { t } = useI18n()
const s = inject(CALC_KEY, () => createCalcState(), true)

const TRI: Array<{ id: SizeState; labelKey: string }> = [
  { id: 'open', labelKey: 'forArtists.lab.calcSizeOpen' },
  { id: 'show', labelKey: 'forArtists.lab.calcSizeShow' },
  { id: 'off', labelKey: 'forArtists.lab.calcSizeOff' }
]

const sizes = computed(() => styleOf(s.style).sizes)
const menuFor = ref<string | null>(null)
const enabledOf = (sizeId: string) => ADDONS.filter((a) => isEnabled(s, sizeId, a.id))
const hasDiff = (sizeId: string, a: AddonId) => s.override[`${sizeId}:${a}`] != null

function setState(sizeId: string, st: SizeState): void {
  if (s.sizeState[sizeId] === st) return
  const openLeft = sizes.value.filter((z) => z.id !== sizeId && s.sizeState[z.id] === 'open').length
  if (st !== 'open' && openLeft === 0) {
    s.notice = t('forArtists.lab.calcLastOpen')
    return
  }
  s.sizeState[sizeId] = st
}

function toggle(sizeId: string, a: AddonId, on: boolean): void {
  const cur = s.enabled[sizeId] ?? []
  if (on === cur.includes(a)) return
  // 保持增项库顺序，客户侧行序稳定
  s.enabled[sizeId] = on ? ADDONS.map((x) => x.id).filter((id) => id === a || cur.includes(id)) : cur.filter((id) => id !== a)
}

function toggleDiff(sizeId: string): void {
  const key = `${sizeId}:${DIFF_DEMO.addon}`
  if (s.override[key] != null) delete s.override[key]
  else s.override[key] = DIFF_DEMO.price
}

// ─── HTML5 拖放（桌面）；手机/键盘走每行「+ 增项」菜单与胶囊 × ───
const drag = ref<{ addon: AddonId; from: string | null } | null>(null)
const dropOn = ref<string | null>(null)

function onDragStart(e: DragEvent, addon: AddonId, from: string | null): void {
  drag.value = { addon, from }
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', addon) // Firefox 不 setData 不触发拖拽
  }
}
function onDragEnd(): void {
  drag.value = null
  dropOn.value = null
}
function onDropSize(sizeId: string): void {
  const d = drag.value
  if (d) {
    if (d.from && d.from !== sizeId) toggle(d.from, d.addon, false)
    toggle(sizeId, d.addon, true)
  }
  onDragEnd()
}
function onDropPool(): void {
  const d = drag.value
  if (d?.from) toggle(d.from, d.addon, false)
  onDragEnd()
}
</script>

<style scoped>
.ca { display: grid; gap: 12px; }
.ca-styles { display: flex; flex-wrap: wrap; gap: 8px; }
.ca-style { min-height: 32px; padding: 0 12px; border-radius: var(--r-ctl); border: 1px solid var(--portal-line); background: var(--portal-paper); color: var(--portal-ink-soft); font-family: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; }
.ca-style.is-on { background: var(--portal-ink); color: var(--portal-paper); border-color: var(--portal-ink); }
.ca-pool { padding: 12px; border-radius: var(--r-ctl); border: 1px dashed var(--portal-line); background: var(--portal-paper2); transition: border-color var(--dur-fast), background-color var(--dur-fast); }
.ca-pool.is-drop, .ca-size.is-drop { border-color: var(--portal-jade); background: color-mix(in srgb, var(--portal-jade) 8%, var(--portal-paper)); }
.ca-label { display: block; margin-bottom: 8px; font-size: 12px; font-weight: 600; color: var(--portal-ink-soft); }
.ca-hint, .ca-note { margin-top: 8px; font-size: 11.5px; line-height: 1.6; color: var(--portal-ink-soft); }
.ca-chips { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.ca-chip { display: inline-flex; align-items: center; gap: 4px; min-height: 28px; padding: 0 4px 0 12px; border-radius: var(--r-pill); border: 1px solid color-mix(in srgb, var(--portal-jade) 40%, var(--portal-line)); background: color-mix(in srgb, var(--portal-jade) 10%, var(--portal-surface)); color: var(--portal-ink); font-size: 12px; font-weight: 600; cursor: grab; user-select: none; }
.ca-chip--pool { padding: 0 12px; }
.ca-chip:active { cursor: grabbing; }
.ca-chip em { font-style: normal; font-size: 11px; color: var(--color-warning); }
.ca-chip.is-diff { border-color: color-mix(in srgb, var(--color-warning) 50%, var(--portal-line)); }
.ca-chip-x { width: 20px; height: 20px; border: 0; border-radius: 50%; background: transparent; color: var(--portal-ink-soft); font-family: inherit; font-size: 14px; line-height: 1; cursor: pointer; }
.ca-chip-x:hover { background: color-mix(in srgb, var(--portal-seal) 14%, transparent); color: var(--portal-seal); }
.ca-sizes { list-style: none; display: grid; gap: 8px; }
.ca-size { padding: 12px; border-radius: var(--r-ctl); border: 1px solid var(--portal-line); background: var(--portal-paper); transition: border-color var(--dur-fast), background-color var(--dur-fast), opacity var(--dur-fast); }
.ca-size.is-off { opacity: 0.55; }
.ca-size-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin-bottom: 8px; font-size: 13px; }
.ca-price { font-variant-numeric: tabular-nums; color: var(--portal-ink-soft); }
.ca-tri { display: inline-flex; gap: 4px; margin-left: auto; padding: 4px; border-radius: var(--r-ctl); background: var(--portal-paper2); border: 1px solid var(--portal-line); }
.ca-tri-btn { min-height: 28px; padding: 0 8px; border: 0; border-radius: var(--r-line); background: transparent; color: var(--portal-ink-soft); font-family: inherit; font-size: 12px; font-weight: 600; cursor: pointer; }
.ca-tri-btn.is-on { background: var(--portal-surface); color: var(--portal-ink); box-shadow: var(--shadow-card); }
.ca-tri-btn.is-on[data-state='show'] { color: var(--color-warning); }
.ca-tri-btn.is-on[data-state='off'] { color: var(--portal-seal); }
.ca-add, .ca-diff { min-height: 28px; padding: 0 12px; border-radius: var(--r-pill); border: 1px dashed var(--portal-line); background: transparent; color: var(--portal-ink-soft); font-family: inherit; font-size: 12px; font-weight: 600; cursor: pointer; }
.ca-diff { border-color: color-mix(in srgb, var(--color-warning) 50%, var(--portal-line)); color: var(--color-warning); }
.ca-menu { display: flex; flex-wrap: wrap; gap: 4px 16px; margin-top: 8px; padding: 8px 12px; border-radius: var(--r-line); background: var(--portal-surface); border: 1px solid var(--portal-line); }
.ca-menu-item { display: inline-flex; align-items: center; gap: 4px; min-height: 32px; font-size: 12.5px; color: var(--portal-ink); cursor: pointer; }
.ca-menu-item input { accent-color: var(--portal-jade); }
@media (max-width: 768px) {
  .ca-style, .ca-tri-btn, .ca-add, .ca-diff, .ca-menu-item { min-height: 44px; }
  .ca-chip-x { width: 32px; height: 32px; }
  .ca-tri { margin-left: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .ca-pool, .ca-size { transition-duration: 0.01ms; }
}
</style>
