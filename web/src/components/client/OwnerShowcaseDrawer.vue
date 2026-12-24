<template>
  <!-- REQ-045 Wave 5：画师公开页就地编辑抽屉（仅本人非访客视角可见）
       支持一键切换接稿状态 + 草稿编辑（模板/配色/骨架/积木），保存草稿绝不改动线上版本，发布后原子生效。 -->
  <aside class="ose-drawer" :aria-label="t('showcaseEditor.title')">
    <header class="ose-head">
      <div class="ose-head-title">
        <strong>{{ t('showcaseEditor.title') }}</strong>
        <span class="ose-pill" :class="{ 'is-draft': hasDraft || dirty }">
          {{ hasDraft || dirty ? t('showcaseEditor.hasDraft') : t('showcaseEditor.synced') }}
        </span>
      </div>
      <button type="button" class="ose-btn" @click="emit('close')">
        {{ t('showcaseEditor.closeBtn') }}
      </button>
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

    <!-- 模板 / 配色 / 骨架草稿选择（仅本人本地预览，保存草稿不污染线上） -->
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
      </div>

      <!-- 积木顺序/占宽/显隐编辑（复用无障碍 BlockEditorControlsProto） -->
      <div class="ose-section">
        <div class="ose-label">{{ t('showcaseEditor.blocksLabel') }}</div>
        <BlockEditorControlsProto :initial-blocks="initialEditorBlocks" @change="onBlocksChange" />
      </div>
    </fieldset>
    <div v-if="error" role="alert">
      {{ t('showcaseEditor.saveFailed') }}
      <button v-if="error === 'load' || error === 'conflict'" type="button" class="ose-btn" @click="load">{{ t('common.loadRetry') }}</button>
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
import type { ArtistStatus, ShowcaseBlockConfig, ShowcaseConfig, ShowcaseSkeletonId } from '../../api/types'
import BlockEditorControlsProto from './showcase-preview/editor-controls/BlockEditorControlsProto.vue'
import {
  createDefaultBlocks,
  toEditorBlocksFromConfig,
  toShowcaseBlockConfigs,
  type EditorBlock
} from './showcase-preview/editor-controls/blockEditorModel'

const props = defineProps<{
  status: ArtistStatus
  templateId: string
  paletteId: string
  accentColor: string | null
}>()

const emit = defineEmits<{
  close: []
  'status-updated': [status: ArtistStatus]
  'preview-change': [draft: ShowcaseConfig | null]
  published: [config: ShowcaseConfig]
  'draft-state': [hasDraft: boolean]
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
const SKELETON_OPTIONS: ReadonlyArray<{ id: ShowcaseSkeletonId; labelKey: string }> = [
  { id: 'gallery', labelKey: 'showcasePreview.tabs.gallery' },
  { id: 'brand', labelKey: 'showcasePreview.tabs.brand' },
  { id: 'shop', labelKey: 'showcasePreview.tabs.shop' }
]

const currentStatus = ref<ArtistStatus>(props.status)
const statusSaving = ref(false)

const editor = useShowcaseEditor(() => ({
  templateId: normalizeTemplate(props.templateId),
  paletteId: props.paletteId || 'paper',
  accentColor: props.accentColor,
  skeleton: 'gallery'
}))
const { config, hasDraft, dirty, editable, preview, error, load, update, saveDraft, publish, discard } = editor
const draftTemplateId = computed(() => normalizeTemplate(config.value.templateId || props.templateId))
const draftPaletteId = computed(() => config.value.paletteId || props.paletteId || 'paper')
const draftSkeleton = computed(() => config.value.skeleton)
const initialEditorBlocks = ref<EditorBlock[]>(createDefaultBlocks())
watch(config, value => {
  if (!dirty.value) initialEditorBlocks.value = toEditorBlocksFromConfig(value.blocks)
})

function normalizeTemplate(raw: string): string {
  if (raw === 'default') return 'classic'
  if (raw === 'dark-gallery') return 'gallery'
  if (raw === 'single-page') return 'folio'
  return TEMPLATE_OPTIONS.includes(raw as (typeof TEMPLATE_OPTIONS)[number]) ? raw : 'classic'
}

watch(preview, value => emit('preview-change', value), { deep: true })
watch(hasDraft, value => emit('draft-state', value))
watch(error, value => {
  if (value === 'save') ElMessage.error(t('showcaseEditor.saveFailed'))
  else if (value === 'publish') ElMessage.error(t('showcaseEditor.publishFailed'))
  else if (value === 'conflict') ElMessage.error(t('showcaseEditor.saveFailed'))
  else if (value === 'load') ElMessage.error(t('showcaseEditor.saveFailed'))
})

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

function onSelectTemplate(tpl: string): void {
  update({ templateId: tpl })
}

function onSelectPalette(pal: string): void {
  update({ paletteId: pal })
}

function onSelectSkeleton(sk: ShowcaseSkeletonId): void {
  update({ skeleton: sk })
}

function onBlocksChange(blocks: readonly EditorBlock[]): void {
  update({ blocks: toShowcaseBlockConfigs(blocks) as ShowcaseBlockConfig[] })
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
.ose-head-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 15px;
}
.ose-pill {
  padding: 4px 8px;
  border-radius: var(--r-pill, 999px);
  font-size: 12px;
  background: var(--pal-bg-alt, #f1eadc);
  color: var(--pal-text-dim, #59554d);
}
.ose-pill.is-draft {
  background: #fde8df;
  color: #9e2f20;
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
}
.ose-chip.is-on {
  border-color: var(--color-primary, #33526e);
  background: var(--color-primary, #33526e);
  color: #fff;
  font-weight: 600;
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
}
.ose-btn--primary {
  border-color: var(--color-primary, #33526e);
  background: var(--color-primary, #33526e);
  color: #fff;
  font-weight: 600;
}
.ose-btn--danger {
  border-color: #bc3a2b;
  color: #bc3a2b;
}
.ose-btn:disabled, .ose-chip:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
</style>
