<template>
  <!-- 实验室 02：QueueBoard 真拖拽排期 + 正式/缓冲区 + 三视图 -->
  <div>
    <div class="qb-bar">
      <span class="qb-plaque"><i aria-hidden="true"></i>{{ $t('forArtists.lab.qbPlaque') }}</span>
      <div class="sub-tabs" role="tablist" :aria-label="$t('forArtists.lab.tabQueue')">
        <button
          v-for="v in QB_VIEWS"
          :key="v.id"
          type="button"
          role="tab"
          class="sub-tab"
          :class="{ 'is-active': qbView === v.id }"
          :aria-selected="qbView === v.id ? 'true' : 'false'"
          @click="qbView = v.id"
        >
          {{ $t(v.labelKey) }}
        </button>
      </div>
    </div>

    <div v-if="qbView === 'board'">
      <div class="zone-bar">
        <div class="zone-pills">
          <button type="button" class="zone-pill" :class="{ 'is-active': qbZone === 'formal' }" @click="qbZone = 'formal'">
            {{ $t('forArtists.lab.zoneFormal', { n: formalList.length }) }}
          </button>
          <button type="button" class="zone-pill" :class="{ 'is-active': qbZone === 'buffer' }" @click="qbZone = 'buffer'">
            {{ $t('forArtists.lab.zoneBuffer', { n: bufferList.length }) }}
          </button>
        </div>
        <span class="zone-hint">{{ $t('forArtists.lab.dragHint') }}</span>
      </div>

      <div v-if="activeQueueList.length > 0" class="q-list">
        <div
          v-for="(item, i) in activeQueueList"
          :key="item.id"
          class="q-item"
          :class="{
            'is-draggable': qbZone === 'formal',
            'is-dragging': dragFrom === i,
            'is-over': dragOver === i
          }"
          :draggable="qbZone === 'formal'"
          @dragstart="onDragStart(i, $event)"
          @dragend="onDragEnd"
          @dragover.prevent="dragOver = i"
          @dragleave="onDragLeave(i, $event)"
          @drop.prevent="onDrop(i)"
        >
          <span v-if="qbZone === 'formal'" class="q-grip" aria-hidden="true">⋮⋮</span>
          <span class="q-idx">#{{ String(i + 1).padStart(2, '0') }}</span>
          <div class="q-info">
            <b>{{ $t(item.titleKey) }}</b>
            <span>{{ $t(item.metaKey) }}</span>
          </div>
          <div class="q-acts">
            <template v-if="qbZone === 'formal'">
              <button type="button" class="q-btn" :disabled="i === 0" :aria-label="$t('forArtists.lab.moveUp')" @click="moveFormal(i, -1)">↑</button>
              <button type="button" class="q-btn" :disabled="i === formalList.length - 1" :aria-label="$t('forArtists.lab.moveDown')" @click="moveFormal(i, 1)">↓</button>
            </template>
            <button v-else type="button" class="q-btn q-btn--deliver" @click="promoteBuffer(i)">
              {{ $t('forArtists.lab.promoteBtn') }}
            </button>
          </div>
        </div>
      </div>
      <p v-else class="q-empty" role="status">{{ $t('forArtists.lab.bufferEmpty') }}</p>

      <div v-if="undoNotice" class="undo-toast" role="status">
        <span>{{ undoNotice }}</span>
        <button v-if="prevFormalOrder" type="button" @click="undoReorder">{{ $t('forArtists.lab.undoBtn') }}</button>
      </div>
    </div>

    <div v-else-if="qbView === 'calendar'">
      <p class="qb-view-note">{{ $t('forArtists.lab.calNote') }}</p>
      <div class="cal-grid">
        <div
          v-for="day in CAL_DAYS"
          :key="day"
          class="cal-day"
          :class="{ 'is-ddl': day === 14 || day === 20, 'has-dot': day % 2 === 0 && day !== 14 && day !== 20 }"
        >
          12/{{ day }}
        </div>
      </div>
    </div>

    <div v-else>
      <p class="qb-view-note">{{ $t('forArtists.lab.tlNote') }}</p>
      <div class="tl-rows">
        <div class="tl-row">
          <span>{{ $t('forArtists.desk.order1') }}</span>
          <div class="tl-track"><div class="tl-bar tl-bar--jade" style="left: 6%; width: 44%">12-02 → 12-14</div></div>
        </div>
        <div class="tl-row">
          <span>{{ $t('forArtists.desk.order2') }}</span>
          <div class="tl-track"><div class="tl-bar tl-bar--seal" style="left: 28%; width: 42%">12-08 → 12-20</div></div>
        </div>
        <div class="tl-row">
          <span>{{ $t('forArtists.desk.order3') }}</span>
          <div class="tl-track"><div class="tl-bar tl-bar--ochre" style="left: 58%; width: 32%">12-16 → 12-26</div></div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const QB_VIEWS = [
  { id: 'board', labelKey: 'forArtists.lab.qbViewBoard' },
  { id: 'calendar', labelKey: 'forArtists.lab.qbViewCalendar' },
  { id: 'timeline', labelKey: 'forArtists.lab.qbViewTimeline' }
] as const
const qbView = ref<'board' | 'calendar' | 'timeline'>('board')
const qbZone = ref<'formal' | 'buffer'>('formal')
const CAL_DAYS = Array.from({ length: 14 }, (_, i) => i + 8)

interface QueueDemoItem { id: string; titleKey: string; metaKey: string }
const formalList = reactive<QueueDemoItem[]>([
  { id: 'a', titleKey: 'forArtists.lab.qItem1Title', metaKey: 'forArtists.lab.qItem1Meta' },
  { id: 'b', titleKey: 'forArtists.lab.qItem2Title', metaKey: 'forArtists.lab.qItem2Meta' },
  { id: 'c', titleKey: 'forArtists.lab.qItem3Title', metaKey: 'forArtists.lab.qItem3Meta' }
])
const bufferList = reactive<QueueDemoItem[]>([
  { id: 'd', titleKey: 'forArtists.lab.qItem4Title', metaKey: 'forArtists.lab.qItem4Meta' }
])
const activeQueueList = computed(() => (qbZone.value === 'formal' ? formalList : bufferList))

const dragFrom = ref(-1)
const dragOver = ref(-1)
const prevFormalOrder = ref<QueueDemoItem[] | null>(null)
const undoNotice = ref('')

function reorderFormal(from: number, to: number): void {
  prevFormalOrder.value = [...formalList]
  const [moved] = formalList.splice(from, 1)
  if (!moved) return
  formalList.splice(to, 0, moved)
  undoNotice.value = t('forArtists.lab.reorderDone', { pos: to + 1 })
}

function moveFormal(index: number, delta: number): void {
  const target = index + delta
  if (target < 0 || target >= formalList.length) return
  reorderFormal(index, target)
}

function onDragStart(index: number, event?: DragEvent): void {
  if (qbZone.value !== 'formal') return
  dragFrom.value = index
  if (event?.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', String(index))
  }
}

function onDragEnd(): void {
  dragFrom.value = -1
  dragOver.value = -1
}

function onDragLeave(index: number, event?: DragEvent): void {
  const current = event?.currentTarget as HTMLElement | null | undefined
  const related = event?.relatedTarget as Node | null | undefined
  if (current && related && current.contains(related)) return
  if (dragOver.value === index) dragOver.value = -1
}

watch([qbZone, qbView], () => {
  onDragEnd()
})

function onDrop(target: number): void {
  if (qbZone.value === 'formal' && dragFrom.value >= 0 && dragFrom.value !== target) {
    reorderFormal(dragFrom.value, target)
  }
  onDragEnd()
}

function promoteBuffer(index: number): void {
  const [item] = bufferList.splice(index, 1)
  if (!item) return
  formalList.push(item)
  qbZone.value = 'formal'
  prevFormalOrder.value = null
  undoNotice.value = t('forArtists.lab.promoteDone', { pos: formalList.length })
}

function undoReorder(): void {
  if (!prevFormalOrder.value) return
  formalList.splice(0, formalList.length, ...prevFormalOrder.value)
  prevFormalOrder.value = null
  undoNotice.value = ''
}
</script>

<style scoped>
.qb-bar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; margin-bottom: 16px; }
.qb-plaque { display: inline-flex; align-items: center; gap: 8px; padding: 8px 12px; border-radius: var(--r-ctl); background: color-mix(in srgb, var(--color-success) 10%, var(--portal-paper)); border: 1px solid color-mix(in srgb, var(--color-success) 35%, transparent); color: var(--color-success); font-size: 12.5px; font-weight: 600; }
.qb-plaque i { width: 7px; height: 7px; border-radius: 50%; background: var(--color-success); }
.sub-tabs { display: inline-flex; gap: 4px; padding: 4px; border-radius: var(--r-ctl); background: var(--portal-paper2); border: 1px solid var(--portal-line); }
.sub-tab { min-height: 32px; padding: 0 12px; border: 0; border-radius: var(--r-line); background: transparent; color: var(--portal-ink-soft); font-family: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; }
.sub-tab.is-active { background: var(--portal-surface); color: var(--portal-ink); box-shadow: var(--shadow-card); }
.zone-bar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
.zone-pills { display: flex; gap: 8px; }
.zone-pill { min-height: 32px; padding: 0 12px; border-radius: var(--r-pill); border: 1px solid var(--portal-line); background: var(--portal-paper); color: var(--portal-ink-soft); font-family: inherit; font-size: 12px; font-weight: 600; cursor: pointer; }
.zone-pill.is-active { background: var(--portal-ink); color: var(--portal-paper); border-color: var(--portal-ink); }
.zone-hint, .qb-view-note { font-size: 12px; color: var(--portal-ink-soft); margin-bottom: 12px; }
.q-list { display: grid; gap: 8px; }
.q-item { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 16px; border-radius: var(--r-ctl); border: 1px solid var(--portal-line); background: var(--portal-paper); transition: border-color var(--dur-fast), opacity var(--dur-fast); }
.q-item.is-draggable { cursor: grab; }
.q-empty { padding: 20px 16px; border-radius: var(--r-ctl); border: 1px dashed var(--portal-line); background: var(--portal-paper); text-align: center; font-size: 12.5px; color: var(--portal-ink-soft); }
.q-item.is-dragging { opacity: 0.45; }
.q-item.is-over { border-color: var(--portal-seal); }
.q-grip { color: var(--portal-ink-soft); user-select: none; }
.q-idx { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: var(--portal-seal); font-weight: 700; width: 28px; }
.q-info { flex: 1; min-width: 0; }
.q-info b { font-size: 13.5px; color: var(--portal-ink); }
.q-info span { display: block; font-size: 12px; color: var(--portal-ink-soft); margin-top: 4px; }
.q-acts { display: flex; gap: 8px; }
.q-btn { min-width: 36px; height: 36px; padding: 0 8px; border-radius: var(--r-line); border: 1px solid var(--portal-line); background: var(--portal-surface); color: var(--portal-ink); font-family: inherit; font-size: 12px; font-weight: 600; cursor: pointer; }
.q-btn:disabled { opacity: 0.35; cursor: not-allowed; }
.q-btn--deliver { color: var(--color-success); border-color: color-mix(in srgb, var(--color-success) 45%, transparent); }
.undo-toast { margin-top: 12px; padding: 12px 16px; border-radius: var(--r-ctl); background: var(--portal-ink); color: var(--portal-paper); display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 12.5px; }
.undo-toast button { border: 0; background: transparent; color: var(--portal-seal); font-family: inherit; font-weight: 700; cursor: pointer; }
.cal-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 8px; }
.cal-day { padding: 8px 4px; border-radius: var(--r-line); border: 1px solid var(--portal-line); background: var(--portal-paper); text-align: center; font-size: 12px; color: var(--portal-ink-soft); }
.cal-day.has-dot::after { content: ''; display: block; width: 6px; height: 6px; margin: 4px auto 0; border-radius: 50%; background: var(--color-success); }
.cal-day.is-ddl { border-color: var(--portal-seal); color: var(--portal-seal); font-weight: 700; }
.tl-rows { display: grid; gap: 12px; }
.tl-row { display: grid; grid-template-columns: 112px 1fr; align-items: center; gap: 12px; font-size: 12.5px; }
.tl-track { position: relative; height: 28px; border-radius: var(--r-line); background: var(--portal-paper); border: 1px solid var(--portal-line); }
.tl-bar { position: absolute; top: 4px; bottom: 4px; border-radius: var(--r-line); display: flex; align-items: center; padding: 0 8px; font-size: 11px; color: var(--portal-paper); font-weight: 600; }
.tl-bar--jade { background: var(--portal-jade); }
.tl-bar--seal { background: var(--portal-seal); }
.tl-bar--ochre { background: var(--color-warning); }
@media (max-width: 768px) { .q-btn { min-height: 44px; } }
</style>
