<template>
  <!-- REQ-045 Wave 5/6：画师公开页就地编辑抽屉（仅本人非访客视角可见）
       支持营业状态快切 + 草稿编辑（模板/配色/强调色/骨架/积木）+ 电脑/手机预览切换 + 发布历史恢复为草稿。 -->
  <aside class="ose-drawer" :aria-label="t('showcaseEditor.title')">
    <header class="ose-head">
      <div class="ose-head-title">
        <strong>{{ t('showcaseEditor.title') }}</strong>
        <span class="ose-pill" :class="{ 'is-draft': hasDraft || dirty }">
          {{ hasDraft || dirty ? t('showcaseEditor.hasDraft') : t('showcaseEditor.synced') }}
        </span>
      </div>
      <div class="ose-head-controls">
        <div class="ose-viewport" role="group" :aria-label="t('showcaseEditor.viewportLabel')">
          <button
            type="button"
            class="ose-vp-btn"
            :class="{ 'is-on': viewport === 'desktop' }"
            :aria-pressed="viewport === 'desktop'"
            data-viewport="desktop"
            @click="onSelectViewport('desktop')"
          >
            {{ t('showcaseEditor.viewportDesktop') }}
          </button>
          <button
            type="button"
            class="ose-vp-btn"
            :class="{ 'is-on': viewport === 'mobile' }"
            :aria-pressed="viewport === 'mobile'"
            data-viewport="mobile"
            @click="onSelectViewport('mobile')"
          >
            {{ t('showcaseEditor.viewportMobile') }}
          </button>
        </div>
        <button type="button" class="ose-btn" @click="onRequestClose">
          {{ t('showcaseEditor.closeBtn') }}
        </button>
      </div>
    </header>

    <!-- 快捷营业状态切换（直接更新画师接稿状态，立即生效） -->
    <div class="ose-section">
      <div class="ose-label">{{ t('showcaseEditor.statusLabel') }}</div>
      <div class="ose-chips" role="group" :aria-label="t('showcaseEditor.statusLabel')">
        <button
          v-for="item in STATUS_OPTIONS"
          :key="item.value"
          type="button"
          class="ose-chip"
          :class="{ 'is-on': currentStatus === item.value }"
          :disabled="statusSaving"
          @click="onChangeStatus(item.value)"
        >
          {{ t(item.labelKey) }}
        </button>
      </div>
    </div>

    <!-- 模板 / 配色 / 强调色 / 骨架草稿选择（仅本人本地预览，保存草稿不污染线上） -->
    <fieldset class="ose-fields" :disabled="!editable">
      <div class="ose-grid">
        <div class="ose-section">
          <div class="ose-label">{{ t('showcaseEditor.templateLabel') }}</div>
          <div class="ose-chips">
            <button
              v-for="tpl in TEMPLATE_OPTIONS"
              :key="tpl"
              type="button"
              class="ose-chip"
              :class="{ 'is-on': draftTemplateId === tpl }"
              @click="onSelectTemplate(tpl)"
            >
              {{ tpl }}
            </button>
          </div>
        </div>

        <div class="ose-section">
          <div class="ose-label">{{ t('showcaseEditor.paletteLabel') }}</div>
          <div class="ose-chips">
            <button
              v-for="pal in PALETTE_OPTIONS"
              :key="pal"
              type="button"
              class="ose-chip"
              :class="{ 'is-on': draftPaletteId === pal }"
              @click="onSelectPalette(pal)"
            >
              {{ pal }}
            </button>
          </div>
        </div>

        <div class="ose-section">
          <div class="ose-label">{{ t('showcaseEditor.skeletonLabel') }}</div>
          <div class="ose-chips">
            <button
              v-for="sk in SKELETON_OPTIONS"
              :key="sk.id"
              type="button"
              class="ose-chip"
              :class="{ 'is-on': draftSkeleton === sk.id }"
              @click="onSelectSkeleton(sk.id)"
            >
              {{ t(sk.labelKey) }}
            </button>
          </div>
        </div>

        <div class="ose-section">
          <div class="ose-label">{{ t('showcaseEditor.accentLabel') }}</div>
          <div class="ose-chips" role="group" :aria-label="t('showcaseEditor.accentLabel')">
            <button
              type="button"
              class="ose-chip"
              :class="{ 'is-on': draftAccentColor === null }"
              data-accent="default"
              @click="onSelectAccent(null)"
            >
              {{ t('showcaseEditor.accentDefault') }}
            </button>
            <button
              v-for="hex in ACCENT_OPTIONS"
              :key="hex"
              type="button"
              class="ose-swatch"
              :class="{ 'is-on': draftAccentColor?.toLowerCase() === hex.toLowerCase() }"
              :style="{ '--swatch-color': hex }"
              :aria-label="hex"
              :aria-pressed="draftAccentColor?.toLowerCase() === hex.toLowerCase()"
              :data-accent="hex"
              @click="onSelectAccent(hex)"
            />
          </div>
        </div>
      </div>

      <!-- 积木顺序/占宽/显隐编辑（复用无障碍 BlockEditorControlsProto） -->
      <div class="ose-section">
        <div class="ose-label">{{ t('showcaseEditor.blocksLabel') }}</div>
        <BlockEditorControlsProto :initial-blocks="initialEditorBlocks" @change="onBlocksChange" />
      </div>

      <!-- 发布历史快照（恢复为草稿，绝不直接覆盖线上） -->
      <div class="ose-section">
        <button
          type="button"
          class="ose-history-toggle"
          :aria-expanded="historyOpen"
          data-history-toggle
          @click="historyOpen = !historyOpen"
        >
          <span>{{ t('showcaseEditor.historyCount', { n: history.length }) }}</span>
          <span class="ose-chevron" :class="{ 'is-open': historyOpen }" aria-hidden="true">▾</span>
        </button>
        <div class="ose-collapse" :class="{ 'is-open': historyOpen }">
          <div class="ose-collapse-inner">
            <ul v-if="history.length" class="ose-history-list">
              <li v-for="entry in history" :key="entry.id" class="ose-history-item" :data-history-id="entry.id">
                <span class="ose-history-meta">
                  <strong>{{ skeletonLabel(entry.config.skeleton) }}</strong>
                  <span v-if="entry.config.templateId">· {{ entry.config.templateId }}</span>
                  <time v-if="entry.publishedAt" class="ose-history-time">{{ formatHistoryTime(entry.publishedAt) }}</time>
                </span>
                <button
                  type="button"
                  class="ose-btn ose-btn--sm"
                  :disabled="!editable"
                  :data-restore-history="entry.id"
                  @click="onRestoreHistory(entry.id)"
                >
                  {{ t('showcaseEditor.historyRestore') }}
                </button>
              </li>
            </ul>
            <p v-else class="ose-history-empty">{{ t('showcaseEditor.historyEmpty') }}</p>
          </div>
        </div>
      </div>
    </fieldset>

    <div v-if="error" class="ose-alert" role="alert" :data-error-kind="error">
      <span>{{ error === 'conflict' ? t('showcaseEditor.conflictWarning') : t('showcaseEditor.saveFailed') }}</span>
      <button v-if="error === 'load' || error === 'conflict'" type="button" class="ose-btn ose-btn--sm" @click="load">
        {{ t('common.loadRetry') }}
      </button>
    </div>

    <footer class="ose-actions">
      <button type="button" class="ose-btn" :disabled="!editable" @click="onSaveDraft">
        {{ t('showcaseEditor.saveDraft') }}
      </button>
      <button type="button" class="ose-btn ose-btn--primary" :disabled="!editable" @click="onPublish">
        {{ t('showcaseEditor.publish') }}
      </button>
      <button
        v-if="hasDraft || dirty"
        type="button"
        class="ose-btn ose-btn--danger"
        :disabled="!editable"
        @click="onDiscard"
      >
        {{ t('showcaseEditor.discardDraft') }}
      </button>
    </footer>
  </aside>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import { artistApi } from '../../api/index'
import { useShowcaseEditor } from '../../composables/useShowcaseEditor'
import { formatDateTime } from '../../utils/datetime'
import { SHOWCASE_ACCENT_HEXES } from '../../utils/templateTransfer'
import type { ArtistStatus, ShowcaseBlockConfig, ShowcaseConfig, ShowcaseSkeletonId } from '../../api/types'
import BlockEditorControlsProto from './showcase-preview/editor-controls/BlockEditorControlsProto.vue'
import {
  createDefaultBlocks,
  sameBlockConfigs,
  toEditorBlocksFromConfig,
  toShowcaseBlockConfigs,
  type EditorBlock
} from './showcase-preview/editor-controls/blockEditorModel'

const props = defineProps<{
  status: ArtistStatus
  templateId: string
  paletteId: string
  accentColor: string | null
  viewport?: 'desktop' | 'mobile'
}>()

const emit = defineEmits<{
  close: []
  'status-updated': [status: ArtistStatus]
  'preview-change': [draft: ShowcaseConfig | null]
  'viewport-change': [viewport: 'desktop' | 'mobile']
  published: [config: ShowcaseConfig]
  'draft-state': [hasDraft: boolean]
  'dirty-change': [dirty: boolean]
}>()

const { t } = useI18n()

const STATUS_OPTIONS: ReadonlyArray<{ value: ArtistStatus; labelKey: string }> = [
  { value: 'open', labelKey: 'showcaseEditor.statusOpen' },
  { value: 'full', labelKey: 'showcaseEditor.statusFull' },
  { value: 'break', labelKey: 'showcaseEditor.statusBreak' },
  { value: 'hidden', labelKey: 'showcaseEditor.statusHidden' }
]
const TEMPLATE_OPTIONS = ['classic', 'gallery', 'folio', 'atelier'] as const
const PALETTE_OPTIONS = ['paper', 'ink', 'dusk', 'moss'] as const
const ACCENT_OPTIONS = SHOWCASE_ACCENT_HEXES
const SKELETON_OPTIONS: ReadonlyArray<{ id: ShowcaseSkeletonId; labelKey: string }> = [
  { id: 'gallery', labelKey: 'showcasePreview.tabs.gallery' },
  { id: 'brand', labelKey: 'showcasePreview.tabs.brand' },
  { id: 'shop', labelKey: 'showcasePreview.tabs.shop' }
]

const currentStatus = ref<ArtistStatus>(props.status)
const statusSaving = ref(false)
const viewport = ref<'desktop' | 'mobile'>(props.viewport ?? 'desktop')
const historyOpen = ref(false)

watch(() => props.status, next => {
  currentStatus.value = next
})
watch(() => props.viewport, next => {
  if (next && next !== viewport.value) viewport.value = next
})

const editor = useShowcaseEditor(() => ({
  templateId: normalizeTemplate(props.templateId),
  paletteId: props.paletteId || 'paper',
  accentColor: props.accentColor,
  skeleton: 'gallery'
}))
const { config, hasDraft, history, dirty, editable, preview, error, load, update, confirmDiscardChanges, saveDraft, publish, discard, restoreHistory } = editor
const draftTemplateId = computed(() => normalizeTemplate(config.value.templateId || props.templateId))
const draftPaletteId = computed(() => config.value.paletteId || props.paletteId || 'paper')
const draftSkeleton = computed(() => config.value.skeleton)
const draftAccentColor = computed(() => (config.value.accentColor === undefined ? props.accentColor : config.value.accentColor))
const initialEditorBlocks = ref<EditorBlock[]>(createDefaultBlocks())
let latestEditorBlocks: ShowcaseBlockConfig[] = toShowcaseBlockConfigs(initialEditorBlocks.value) as ShowcaseBlockConfig[]
watch(config, value => {
  if (!dirty.value && !sameBlockConfigs(latestEditorBlocks, value.blocks)) {
    const next = toEditorBlocksFromConfig(value.blocks)
    latestEditorBlocks = toShowcaseBlockConfigs(next) as ShowcaseBlockConfig[]
    initialEditorBlocks.value = next
  }
})

function normalizeTemplate(raw: string): string {
  if (raw === 'default') return 'classic'
  if (raw === 'dark-gallery') return 'gallery'
  if (raw === 'single-page') return 'folio'
  return TEMPLATE_OPTIONS.includes(raw as (typeof TEMPLATE_OPTIONS)[number]) ? raw : 'classic'
}

function skeletonLabel(id: ShowcaseSkeletonId): string {
  const matched = SKELETON_OPTIONS.find(item => item.id === id)
  return matched ? t(matched.labelKey) : id
}

function formatHistoryTime(iso: string): string {
  return formatDateTime(iso)
}

watch(preview, value => emit('preview-change', value), { deep: true })
watch(hasDraft, value => emit('draft-state', value))
watch(dirty, value => emit('dirty-change', value))
watch(error, value => {
  if (value === 'save') ElMessage.error(t('showcaseEditor.saveFailed'))
  else if (value === 'publish') ElMessage.error(t('showcaseEditor.publishFailed'))
  else if (value === 'conflict') ElMessage.error(t('showcaseEditor.conflictWarning'))
  else if (value === 'load') ElMessage.error(t('showcaseEditor.saveFailed'))
})

async function onRequestClose(): Promise<void> {
  if (await confirmDiscardChanges()) emit('close')
}

async function onChangeStatus(next: ArtistStatus): Promise<void> {
  if (statusSaving.value || next === currentStatus.value) return
  statusSaving.value = true
  try {
    await artistApi.updateProfile({ status: next })
    currentStatus.value = next
    emit('status-updated', next)
    ElMessage.success(t('showcaseEditor.statusUpdated'))
  } catch {
    ElMessage.error(t('showcaseEditor.saveFailed'))
  } finally {
    statusSaving.value = false
  }
}

function onSelectViewport(next: 'desktop' | 'mobile'): void {
  viewport.value = next
  emit('viewport-change', next)
}

function onSelectTemplate(tpl: string): void {
  update({ templateId: tpl })
}

function onSelectPalette(pal: string): void {
  update({ paletteId: pal })
}

function onSelectSkeleton(sk: ShowcaseSkeletonId): void {
  update({ skeleton: sk })
}

function onSelectAccent(hex: string | null): void {
  update({ accentColor: hex })
}

function onBlocksChange(blocks: readonly EditorBlock[]): void {
  const serialized = toShowcaseBlockConfigs(blocks) as ShowcaseBlockConfig[]
  latestEditorBlocks = serialized
  update({ blocks: serialized })
}

async function onSaveDraft(): Promise<void> {
  await saveDraft()
}

async function onPublish(): Promise<void> {
  const state = await publish()
  if (state?.published) emit('published', state.published)
}

async function onDiscard(): Promise<void> {
  await discard()
}

async function onRestoreHistory(historyId: string): Promise<void> {
  await restoreHistory(historyId)
}

defineExpose({ dirty, confirmDiscardChanges })
</script>

<style scoped>
.ose-fields { display: grid; gap: 16px; padding: 0; margin: 0; border: 0; min-width: 0; }
.ose-drawer {
  margin: 0 auto 12px;
  max-width: 1120px;
  padding: 16px 20px;
  border: 1px solid var(--pal-border, #d8cfc0);
  border-radius: var(--r-l, 12px);
  background: var(--pal-surface, #fffdf8);
  color: var(--pal-text, #1f2429);
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.ose-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
}
.ose-head-title, .ose-head-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 15px;
}
.ose-viewport {
  display: inline-flex;
  padding: 4px;
  gap: 4px;
  border: 1px solid var(--pal-border, #d8cfc0);
  border-radius: var(--r-m, 8px);
  background: var(--pal-bg-alt, #f1eadc);
}
.ose-vp-btn {
  min-height: 32px;
  padding: 4px 12px;
  border: 0;
  border-radius: var(--r-s, 6px);
  background: transparent;
  color: var(--pal-text-dim, #59554d);
  font: inherit;
  font-size: 12.5px;
  cursor: pointer;
  transition: background-color var(--dur-fast, 0.15s) var(--ease-out, ease-out),
    color var(--dur-fast, 0.15s) var(--ease-out, ease-out),
    transform var(--dur-fast, 0.15s) var(--ease-out, ease-out);
}
.ose-vp-btn.is-on {
  background: var(--pal-surface, #fffdf8);
  color: var(--pal-text, #1f2429);
  font-weight: 600;
}
.ose-pill {
  padding: 4px 8px;
  border-radius: var(--r-pill, 999px);
  font-size: 12px;
  background: var(--pal-bg-alt, #f1eadc);
  color: var(--pal-text-dim, #59554d);
}
.ose-pill.is-draft {
  background: var(--zs-t, #fde8df);
  color: var(--zs, #9e2f20);
  font-weight: 600;
}
.ose-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 12px;
}
.ose-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ose-label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--pal-text-dim, #59554d);
}
.ose-chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.ose-chip {
  min-height: 36px;
  padding: 4px 12px;
  border: 1px solid var(--pal-border, #d8cfc0);
  border-radius: var(--r-m, 8px);
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
  transition: border-color var(--dur-fast, 0.15s) var(--ease-out, ease-out),
    background-color var(--dur-fast, 0.15s) var(--ease-out, ease-out),
    transform var(--dur-fast, 0.15s) var(--ease-out, ease-out);
}
.ose-chip:hover:not(:disabled) {
  border-color: var(--color-primary, #33526e);
  transform: translateY(-1px);
}
.ose-chip:active:not(:disabled) {
  transform: scale(0.98);
}
.ose-chip.is-on {
  border-color: var(--color-primary, #33526e);
  background: var(--color-primary, #33526e);
  color: #fff;
  font-weight: 600;
}
.ose-swatch {
  width: 36px;
  height: 36px;
  border: 2px solid var(--pal-border, #d8cfc0);
  border-radius: 50%;
  background: var(--swatch-color);
  cursor: pointer;
  transition: transform var(--dur-fast, 0.15s) var(--ease-out, ease-out),
    box-shadow var(--dur-fast, 0.15s) var(--ease-out, ease-out);
}
.ose-swatch:hover:not(:disabled) { transform: scale(1.08); }
.ose-swatch:active:not(:disabled) { transform: scale(0.95); }
.ose-swatch.is-on {
  border-color: var(--pal-surface, #fffdf8);
  box-shadow: 0 0 0 2px var(--swatch-color);
}
.ose-history-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  min-height: 40px;
  padding: 8px 12px;
  border: 1px solid var(--pal-border, #d8cfc0);
  border-radius: var(--r-m, 8px);
  background: var(--pal-bg-alt, #f1eadc);
  color: inherit;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.ose-chevron {
  display: inline-block;
  transition: transform var(--dur-mid, 0.25s) var(--ease-out, ease-out);
}
.ose-chevron.is-open { transform: rotate(180deg); }
.ose-collapse {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition: grid-template-rows var(--dur-mid, 0.25s) var(--ease-out, ease-out),
    opacity var(--dur-mid, 0.25s) var(--ease-out, ease-out);
}
.ose-collapse.is-open {
  grid-template-rows: 1fr;
  opacity: 1;
}
.ose-collapse-inner { overflow: hidden; }
.ose-history-list {
  list-style: none;
  margin: 0;
  padding: 4px 0 0;
  display: grid;
  gap: 8px;
}
.ose-history-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 12px;
  border: 1px solid var(--pal-border, #d8cfc0);
  border-radius: var(--r-m, 8px);
  background: var(--pal-bg, #faf6ef);
  font-size: 13px;
}
.ose-history-meta {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.ose-history-time {
  color: var(--pal-text-dim, #59554d);
  font-variant-numeric: tabular-nums;
}
.ose-history-empty {
  margin: 8px 0 0;
  font-size: 13px;
  color: var(--pal-text-dim, #59554d);
}
.ose-alert {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
  padding: 12px;
  border-radius: var(--r-m, 8px);
  background: var(--zs-t, #fde8df);
  color: var(--zs, #9e2f20);
  font-size: 13px;
}
.ose-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: flex-end;
  padding-top: 8px;
  border-top: 1px solid var(--pal-border, #d8cfc0);
}
.ose-btn {
  min-height: 40px;
  padding: 8px 16px;
  border: 1px solid var(--pal-border, #d8cfc0);
  border-radius: var(--r-m, 8px);
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 13.5px;
  cursor: pointer;
  transition: background-color var(--dur-fast, 0.15s) var(--ease-out, ease-out),
    border-color var(--dur-fast, 0.15s) var(--ease-out, ease-out),
    transform var(--dur-fast, 0.15s) var(--ease-out, ease-out);
}
.ose-btn:hover:not(:disabled) { transform: translateY(-1px); }
.ose-btn:active:not(:disabled) { transform: scale(0.98); }
.ose-btn--sm { min-height: 36px; padding: 4px 12px; font-size: 12.5px; }
.ose-btn--primary {
  border-color: var(--color-primary, #33526e);
  background: var(--color-primary, #33526e);
  color: #fff;
  font-weight: 600;
}
.ose-btn--danger {
  border-color: var(--zs, #bc3a2b);
  color: var(--zs, #bc3a2b);
}
.ose-btn:disabled, .ose-chip:disabled, .ose-swatch:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.ose-btn:focus-visible, .ose-chip:focus-visible, .ose-swatch:focus-visible,
.ose-vp-btn:focus-visible, .ose-history-toggle:focus-visible {
  outline: 2px solid var(--color-primary, #33526e);
  outline-offset: 2px;
}
@media (prefers-reduced-motion: reduce) {
  .ose-btn, .ose-chip, .ose-swatch, .ose-vp-btn, .ose-chevron, .ose-collapse { transition: none; }
  .ose-btn:hover:not(:disabled), .ose-btn:active:not(:disabled),
  .ose-chip:hover:not(:disabled), .ose-chip:active:not(:disabled),
  .ose-swatch:hover:not(:disabled), .ose-swatch:active:not(:disabled) { transform: none; }
}
:global(html[data-reduce-motion]) .ose-btn,
:global(html[data-reduce-motion]) .ose-chip,
:global(html[data-reduce-motion]) .ose-swatch,
:global(html[data-reduce-motion]) .ose-vp-btn,
:global(html[data-reduce-motion]) .ose-chevron,
:global(html[data-reduce-motion]) .ose-collapse { transition: none; }
:global(html[data-reduce-motion]) .ose-btn:hover:not(:disabled),
:global(html[data-reduce-motion]) .ose-btn:active:not(:disabled),
:global(html[data-reduce-motion]) .ose-chip:hover:not(:disabled),
:global(html[data-reduce-motion]) .ose-chip:active:not(:disabled),
:global(html[data-reduce-motion]) .ose-swatch:hover:not(:disabled),
:global(html[data-reduce-motion]) .ose-swatch:active:not(:disabled) { transform: none; }
</style>
