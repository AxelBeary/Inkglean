<template>
  <!-- REQ-045 I10：橱窗积木编辑器原型（T15/T18 键盘与触屏等价入口）。
       不依赖拖拽——每张卡片的全部操作都有等价的按钮（触屏 ≥44px）与键盘路径
       （Tab 聚焦按钮 / 卡片上 Alt+↑ Alt+↓ 调序并保留焦点）。 -->
  <section class="be" :aria-label="t('editorControlsProto.label')">
    <!-- aria-live 播报区：每次操作后更新最新位置/状态（焦点保留由 refocusCard 负责） -->
    <p class="sr-only" role="status" aria-live="polite">{{ liveMsg }}</p>

    <div class="be-toolbar">
      <label class="be-insert-label" :for="insertSelectId">{{ t('editorControlsProto.insertTypeLabel') }}</label>
      <select :id="insertSelectId" v-model="insertType" class="be-select">
        <option v-for="spec in BLOCK_TYPES" :key="spec.type" :value="spec.type">{{ t(spec.titleKey) }}</option>
      </select>
      <button
        type="button"
        class="be-btn be-btn--add"
        :aria-label="t('editorControlsProto.addBlockAria', { type: t(insertTypeTitleKey) })"
        @click="onInsertBelow(blocks.length - 1)"
      >
        <span aria-hidden="true">＋</span><span>{{ t('editorControlsProto.addBlock') }}</span>
      </button>
      <div class="be-toolbar-actions">
        <button
          type="button"
          class="be-btn be-btn--undo"
          :disabled="!canUndo"
          @click="onUndo"
        >
          {{ t('editorControlsProto.undo') }}
        </button>
        <button
          type="button"
          class="be-btn be-btn--redo"
          :disabled="!canRedo"
          @click="onRedo"
        >
          {{ t('editorControlsProto.redo') }}
        </button>
      </div>
      <span class="be-count">{{ t('editorControlsProto.blockCount', { n: blocks.length }) }}</span>
    </div>

    <p class="be-hint">{{ t('editorControlsProto.keyboardHint') }}</p>
    <p v-if="blocks.length === 0" class="be-empty" role="status">{{ t('editorControlsProto.emptyHint') }}</p>

    <TransitionGroup tag="ol" name="be-flip" class="be-list">
      <li
        v-for="(block, index) in blocks"
        :key="block.id"
        :ref="(el) => setCardRef(block.id, el)"
        class="be-card"
        :class="{
          'be-card--hidden': block.hidden,
          'be-card--dragging': draggingId === block.id,
          'be-card--drop-target': dragOverId === block.id && draggingId !== block.id
        }"
        draggable="true"
        tabindex="0"
        :aria-label="t('editorControlsProto.cardLabel', { pos: index + 1, title: t(block.titleKey) })"
        @keydown="onCardKeydown(block, index, $event)"
        @dragstart="onDragStart(block.id, $event)"
        @dragover.prevent="onDragOver(block.id)"
        @dragleave="onDragLeave(block.id, $event)"
        @drop.prevent="onDrop(index)"
        @dragend="onDragEnd"
      >
        <div class="be-card-head">
          <span class="be-drag-grip" aria-hidden="true">⋮⋮</span>
          <span class="be-card-pos" aria-hidden="true">{{ index + 1 }}</span>
          <span class="be-card-title">{{ t(block.titleKey) }}</span>
          <span v-if="block.hidden" class="be-badge">{{ t('editorControlsProto.hiddenBadge') }}</span>
          <span class="be-badge" :class="block.span === 'full' ? 'be-badge--full' : 'be-badge--half'">
            {{ t(block.span === 'full' ? 'editorControlsProto.spanFull' : 'editorControlsProto.spanHalf') }}
          </span>
        </div>

        <div class="be-actions">
          <button
            type="button"
            class="be-btn be-btn--up"
            :disabled="index === 0"
            :aria-label="t('editorControlsProto.moveUpAria', { title: t(block.titleKey) })"
            @click="moveCard(block, index, -1, { refocus: false })"
          >
            <span aria-hidden="true">↑</span><span>{{ t('editorControlsProto.moveUp') }}</span>
          </button>
          <button
            type="button"
            class="be-btn be-btn--down"
            :disabled="index === blocks.length - 1"
            :aria-label="t('editorControlsProto.moveDownAria', { title: t(block.titleKey) })"
            @click="moveCard(block, index, 1, { refocus: false })"
          >
            <span aria-hidden="true">↓</span><span>{{ t('editorControlsProto.moveDown') }}</span>
          </button>
          <button
            type="button"
            class="be-btn be-btn--span"
            :aria-label="t(block.span === 'half' ? 'editorControlsProto.toggleSpanAriaToFull' : 'editorControlsProto.toggleSpanAriaToHalf', { title: t(block.titleKey) })"
            @click="onToggleSpan(block, index)"
          >
            <span>{{ t(block.span === 'half' ? 'editorControlsProto.toggleSpanToFull' : 'editorControlsProto.toggleSpanToHalf') }}</span>
          </button>
          <button
            type="button"
            class="be-btn be-btn--hidden"
            :aria-label="t(block.hidden ? 'editorControlsProto.showAria' : 'editorControlsProto.hideAria', { title: t(block.titleKey) })"
            @click="onToggleHidden(block, index)"
          >
            <span>{{ t(block.hidden ? 'editorControlsProto.show' : 'editorControlsProto.hide') }}</span>
          </button>
          <button
            type="button"
            class="be-btn be-btn--insert"
            :aria-label="t('editorControlsProto.insertBelowAria', { title: t(block.titleKey), type: t(insertTypeTitleKey) })"
            @click="onInsertBelow(index)"
          >
            <span aria-hidden="true">＋</span><span>{{ t('editorControlsProto.insertBelow') }}</span>
          </button>
          <button
            type="button"
            class="be-btn be-btn--remove"
            :aria-label="t('editorControlsProto.removeAria', { title: t(block.titleKey) })"
            @click="onRemove(block, index)"
          >
            <span>{{ t('editorControlsProto.remove') }}</span>
          </button>
        </div>
      </li>
    </TransitionGroup>
  </section>
</template>

<script setup lang="ts">
// 状态引擎与历史栈全部走 blockEditorModel 的纯函数；本组件只做「事件 → 纯函数 →
// 历史栈 → aria-live 播报」的粘合，不持有可变业务规则，方便后续替换真实拖拽实现。
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ComponentPublicInstance } from 'vue'
import {
  BLOCK_TYPES,
  commitBlocks,
  createBlockHistory,
  createDefaultBlocks,
  insertBlock,
  moveBlock,
  redoBlocks,
  removeBlock,
  toggleHidden,
  toggleSpan,
  undoBlocks
} from './blockEditorModel'
import type { BlockHistory, EditorBlock } from './blockEditorModel'

const props = defineProps<{ initialBlocks?: readonly EditorBlock[] }>()
const emit = defineEmits<{ change: [blocks: readonly EditorBlock[]] }>()

const { t } = useI18n()

const insertSelectId = 'be-insert-type'
const insertType = ref<string>(BLOCK_TYPES[0].type)
const history = ref<BlockHistory>(createBlockHistory(props.initialBlocks ?? createDefaultBlocks()))
const liveMsg = ref('')

const blocks = computed<readonly EditorBlock[]>(() => history.value.present)
const canUndo = computed(() => history.value.past.length > 0)
const canRedo = computed(() => history.value.future.length > 0)
/** 插入按钮 aria-label 里的类型名：跟随下拉选择（找不到注册项时退回首项） */
const insertTypeTitleKey = computed(
  () => (BLOCK_TYPES.find(s => s.type === insertType.value) ?? BLOCK_TYPES[0]).titleKey
)

// 外部数据源变化 → 整体重置（原型口径：不保留跨数据源的撤销历史）
watch(
  () => props.initialBlocks,
  v => {
    history.value = createBlockHistory(v ?? createDefaultBlocks())
    liveMsg.value = ''
  }
)

function applyHistory(nextHistory: BlockHistory): void {
  history.value = nextHistory
  emit('change', nextHistory.present)
}

function announce(key: string, params: Record<string, string | number>): void {
  liveMsg.value = t(key, params)
}

/* ── 卡片 DOM 登记：键盘调序后把焦点送回原卡（Alt+↑/↓ 的焦点保留契约） ── */
const cardEls = new Map<string, HTMLElement>()

function setCardRef(id: string, el: Element | ComponentPublicInstance | null): void {
  if (el instanceof HTMLElement) cardEls.set(id, el)
  else cardEls.delete(id)
}

async function refocusCard(id: string): Promise<void> {
  await nextTick()
  cardEls.get(id)?.focus()
}

onBeforeUnmount(() => {
  cardEls.clear()
})

/* ── 调序（按钮与 Alt+↑/↓ 共用同一条纯函数路径 → 结果完全一致） ── */
function moveCard(block: EditorBlock, index: number, delta: number, opts: { refocus: boolean }): void {
  const next = moveBlock(blocks.value, index, delta)
  if (next === blocks.value) {
    // 边界空操作：不进撤销栈，只播报位置已达顶/底
    announce(delta < 0 ? 'editorControlsProto.announce.top' : 'editorControlsProto.announce.bottom', {
      title: t(block.titleKey)
    })
    return
  }
  applyHistory(commitBlocks(history.value, next))
  announce(delta < 0 ? 'editorControlsProto.announce.movedUp' : 'editorControlsProto.announce.movedDown', {
    title: t(block.titleKey),
    pos: index + delta + 1
  })
  if (opts.refocus) void refocusCard(block.id)
}

function onCardKeydown(block: EditorBlock, index: number, e: KeyboardEvent): void {
  // 只认纯 Alt+方向键：Ctrl/⌘/Shift 组合留给浏览器与读屏原生行为
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
  if (e.key === 'ArrowUp') {
    e.preventDefault()
    moveCard(block, index, -1, { refocus: true })
  } else if (e.key === 'ArrowDown') {
    e.preventDefault()
    moveCard(block, index, 1, { refocus: true })
  }
}

function onToggleSpan(block: EditorBlock, index: number): void {
  const next = toggleSpan(blocks.value, index)
  if (next === blocks.value) return
  applyHistory(commitBlocks(history.value, next))
  announce(block.span === 'half' ? 'editorControlsProto.announce.spanFull' : 'editorControlsProto.announce.spanHalf', {
    title: t(block.titleKey)
  })
}

function onToggleHidden(block: EditorBlock, index: number): void {
  const next = toggleHidden(blocks.value, index)
  if (next === blocks.value) return
  applyHistory(commitBlocks(history.value, next))
  announce(block.hidden ? 'editorControlsProto.announce.shown' : 'editorControlsProto.announce.hidden', {
    title: t(block.titleKey)
  })
}

function onInsertBelow(index: number): void {
  const spec = BLOCK_TYPES.find(s => s.type === insertType.value)
  if (!spec) return
  const next = insertBlock(blocks.value, spec.type, index)
  if (next === blocks.value) return
  applyHistory(commitBlocks(history.value, next))
  announce('editorControlsProto.announce.inserted', { type: t(spec.titleKey), pos: index + 2 })
}

function onRemove(block: EditorBlock, index: number): void {
  const next = removeBlock(blocks.value, index)
  if (next === blocks.value) return
  applyHistory(commitBlocks(history.value, next))
  announce('editorControlsProto.announce.removed', { title: t(block.titleKey) })
}

const draggingId = ref<string | null>(null)
const dragOverId = ref<string | null>(null)

function onDragStart(id: string, event: DragEvent): void {
  draggingId.value = id
  dragOverId.value = null
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', id)
  }
}

function onDragOver(id: string): void {
  if (draggingId.value && draggingId.value !== id) dragOverId.value = id
}

function onDragLeave(id: string, event?: DragEvent): void {
  const current = event?.currentTarget
  const related = event?.relatedTarget
  if (current instanceof HTMLElement && related instanceof Node && current.contains(related)) return
  if (dragOverId.value === id) dragOverId.value = null
}

function onDrop(targetIndex: number): void {
  const sourceId = draggingId.value
  draggingId.value = null
  dragOverId.value = null
  if (!sourceId) return
  const fromIndex = blocks.value.findIndex(b => b.id === sourceId)
  if (fromIndex < 0 || fromIndex === targetIndex) return
  const block = blocks.value[fromIndex]
  if (!block) return
  moveCard(block, fromIndex, targetIndex - fromIndex, { refocus: false })
}

function onDragEnd(): void {
  draggingId.value = null
  dragOverId.value = null
}

function onUndo(): void {
  if (!canUndo.value) return
  applyHistory(undoBlocks(history.value))
  liveMsg.value = t('editorControlsProto.announce.undo', { n: blocks.value.length })
}

function onRedo(): void {
  if (!canRedo.value) return
  applyHistory(redoBlocks(history.value))
  liveMsg.value = t('editorControlsProto.announce.redo', { n: blocks.value.length })
}
</script>

<style scoped>
/* 配色走全局 --pal-*（亮暗随 html.dark 自动切，无需门户作用域类）；
   强调/焦点环用 --color-primary；间距字号走 --sp-* 与 --fs-*；
   圆角用 var(--r-*, fallback)——嵌入门户页时拾取门户 token，独立挂载退回同值。 */
.be {
  display: flex;
  flex-direction: column;
  gap: var(--sp-3);
  padding: var(--sp-4);
  border: 1px solid var(--pal-border);
  border-radius: var(--r-card, 12px);
  background: var(--pal-surface);
  color: var(--pal-text);
  font-family: inherit;
}

/* 键盘焦点环：仅 :focus-visible，鼠标用户看不见（同 fa-page / artist-scope 清单口径） */
.be button:focus-visible,
.be select:focus-visible,
.be .be-card:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.be-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-2) var(--sp-3);
  min-width: 0;
}
.be-insert-label { font-size: var(--fs-aux); color: var(--pal-text-dim); }
.be-select {
  min-height: 44px;
  padding: 0 var(--sp-2);
  border: 1px solid var(--pal-border);
  border-radius: var(--r-ctl, 8px);
  background: var(--pal-surface);
  color: var(--pal-text);
  font-family: inherit;
  font-size: var(--fs-aux);
  cursor: pointer;
}
.be-toolbar-actions { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
.be-count { margin-left: auto; font-size: var(--fs-aux); color: var(--pal-text-dim); }

.be-hint { margin: 0; font-size: var(--fs-aux); color: var(--pal-text-dim); }
.be-empty {
  margin: 0;
  padding: var(--sp-3);
  border: 1px dashed var(--pal-border);
  border-radius: var(--r-ctl, 8px);
  font-size: var(--fs-aux);
  color: var(--pal-text-dim);
  text-align: center;
}

.be-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  gap: var(--sp-3);
}
.be-card {
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
  padding: var(--sp-3);
  border: 1px solid var(--pal-border);
  border-radius: var(--r-ctl, 8px);
  background: var(--pal-bg);
  min-width: 0;
}
.be-card--hidden { opacity: 0.55; }
.be-card--dragging { opacity: 0.45; }
.be-card--drop-target {
  border-color: var(--color-primary);
  box-shadow: 0 0 0 2px var(--color-primary-soft);
}
.be-drag-grip {
  cursor: grab;
  color: var(--pal-text-dim);
  font-size: 14px;
  letter-spacing: -1px;
  user-select: none;
}
.be-card--dragging .be-drag-grip { cursor: grabbing; }

.be-card-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-2);
  min-width: 0;
}
.be-card-pos {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  flex: 0 0 auto;
  border-radius: 50%;
  background: var(--pal-bg-alt);
  color: var(--pal-text-dim);
  font-size: var(--fs-eyebrow);
  font-variant-numeric: tabular-nums;
}
.be-card-title { font-size: var(--fs-body); font-weight: 600; overflow-wrap: anywhere; }
.be-badge {
  padding: 2px var(--sp-2);
  border-radius: 999px;
  background: var(--pal-bg-alt);
  color: var(--pal-text-dim);
  font-size: var(--fs-eyebrow);
  white-space: nowrap;
}
.be-badge--full { background: var(--color-primary-soft); color: var(--color-primary); }

.be-actions { display: flex; flex-wrap: wrap; gap: var(--sp-2); }
.be-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--sp-1);
  /* 触控红线：所有操作按钮 ≥44×44px（T18），窄屏随 flex-wrap 换行不溢出 */
  min-height: 44px;
  min-width: 44px;
  padding: 0 var(--sp-3);
  border: 1px solid var(--pal-border);
  border-radius: var(--r-ctl, 8px);
  background: var(--pal-surface);
  color: var(--pal-text);
  font-family: inherit;
  font-size: var(--fs-aux);
  font-weight: 600;
  cursor: pointer;
  transition: background var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out),
    transform var(--dur-fast) var(--ease-out);
}
.be-btn:hover:not(:disabled) { background: var(--bg-hover); border-color: var(--pal-text-dim); }
.be-btn:active:not(:disabled) { transform: scale(0.97); }
.be-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.be-btn--remove { border-color: var(--color-danger); color: var(--color-danger); }

/* 60fps Vue FLIP 积木重排 / 插入 / 移除动效（仅合成层 transform + opacity） */
.be-flip-move,
.be-flip-enter-active,
.be-flip-leave-active {
  transition: transform var(--dur-mid, 0.25s) var(--ease-out, cubic-bezier(.22, 1, .36, 1)),
    opacity var(--dur-mid, 0.25s) var(--ease-out, cubic-bezier(.22, 1, .36, 1));
}
.be-flip-enter-from,
.be-flip-leave-to {
  opacity: 0;
  transform: translateY(-6px) scale(0.98);
}

/* 减少动效：系统偏好与应用内开关（html[data-reduce-motion]）任一成立都归零 */
@media (prefers-reduced-motion: reduce) {
  .be-btn,
  .be-card,
  .be-flip-move,
  .be-flip-enter-active,
  .be-flip-leave-active { transition: none; }
}
:global(html[data-reduce-motion]) .be-btn,
:global(html[data-reduce-motion]) .be-card,
:global(html[data-reduce-motion]) .be-flip-move,
:global(html[data-reduce-motion]) .be-flip-enter-active,
:global(html[data-reduce-motion]) .be-flip-leave-active { transition: none; }

/* 360px 窄屏：工具栏与卡片动作行已 flex-wrap；这里只收间距防挤压溢出 */
@media (max-width: 360px) {
  .be { padding: var(--sp-3); gap: var(--sp-2); }
  .be-list { gap: var(--sp-2); }
  .be-count { margin-left: 0; width: 100%; }
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}
</style>
