<template>
  <!-- REQ-045 W6-Tools：本地试样实验室页。醒目提示「只预览不改动」，双页签挂载
       已验证的骨架对比器与积木编辑器原型；页签按钮 ≥44px、键盘 Tab/Enter 可达。 -->
  <section class="slp" aria-labelledby="slp-title">
    <header class="slp-head">
      <router-link to="/dashboard" class="slp-back">{{ t('showcaseLab.backToWorkbench') }}</router-link>
      <h1 id="slp-title" class="slp-title">{{ t('menu.showcaseLab') }}</h1>
      <p class="slp-notice" role="note">{{ t('showcaseLab.notice') }}</p>
    </header>

    <div class="slp-tabs" role="tablist" :aria-label="t('showcaseLab.tabsLabel')">
      <button
        type="button"
        role="tab"
        class="slp-tab"
        :class="{ 'is-active': activeTab === 'skeletons' }"
        :aria-selected="activeTab === 'skeletons' ? 'true' : 'false'"
        :tabindex="activeTab === 'skeletons' ? 0 : -1"
        @click="activeTab = 'skeletons'"
      >
        {{ t('showcaseLab.tabSkeletons') }}
      </button>
      <button
        type="button"
        role="tab"
        class="slp-tab"
        :class="{ 'is-active': activeTab === 'blocks' }"
        :aria-selected="activeTab === 'blocks' ? 'true' : 'false'"
        :tabindex="activeTab === 'blocks' ? 0 : -1"
        @click="activeTab = 'blocks'"
      >
        {{ t('showcaseLab.tabBlocks') }}
      </button>
    </div>

    <div class="slp-sync" role="region" :aria-label="t('showcaseEditor.title')">
      <span class="slp-sync-badge" :class="{ 'is-draft': hasDraft || dirty }">
        {{ hasDraft || dirty ? t('showcaseEditor.hasDraft') : t('showcaseEditor.synced') }}
      </span>
      <div class="slp-sync-actions">
        <button type="button" class="slp-action" :disabled="!editable" @click="onSaveDraft">
          {{ t('showcaseEditor.saveDraft') }}
        </button>
        <button type="button" class="slp-action slp-action--primary" :disabled="!editable" @click="onPublish">
          {{ t('showcaseEditor.publish') }}
        </button>
        <button v-if="hasDraft || dirty" type="button" class="slp-action slp-action--danger" :disabled="!editable" @click="onDiscard">
          {{ t('showcaseEditor.discardDraft') }}
        </button>
      </div>
    </div>

    <div v-if="error" class="slp-alert" role="alert">
      <span>{{ error === 'conflict' ? t('showcaseEditor.conflictWarning') : t('showcaseEditor.saveFailed') }}</span>
      <button v-if="error === 'load' || error === 'conflict'" type="button" class="slp-action" @click="load">{{ t('common.loadRetry') }}</button>
    </div>
    <fieldset :disabled="!editable" class="slp-fields">
      <div v-show="activeTab === 'skeletons'" class="slp-panel" role="tabpanel" data-lab-panel="skeletons">
        <ShowcaseSkeletonComparator :model-value="config.skeleton" @update:model-value="update({ skeleton: $event })" />
      </div>
      <div v-show="activeTab === 'blocks'" class="slp-panel" role="tabpanel" data-lab-panel="blocks">
        <BlockEditorControlsProto :initial-blocks="editorBlocks" @change="onBlocksChange" />
      </div>
    </fieldset>
  </section>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useShowcaseEditor } from '../../composables/useShowcaseEditor'
import ShowcaseSkeletonComparator from '../../components/client/showcase-preview/ShowcaseSkeletonComparator.vue'
import BlockEditorControlsProto from '../../components/client/showcase-preview/editor-controls/BlockEditorControlsProto.vue'
import {
  createDefaultBlocks,
  sameBlockConfigs,
  toEditorBlocksFromConfig,
  toShowcaseBlockConfigs,
  type EditorBlock,
  type SerializedShowcaseBlock
} from '../../components/client/showcase-preview/editor-controls/blockEditorModel'

const { t } = useI18n()
const activeTab = ref<'skeletons' | 'blocks'>('skeletons')
const editor = useShowcaseEditor()
const { config, hasDraft, dirty, editable, error, load, update, saveDraft, publish, discard } = editor
const editorBlocks = ref<EditorBlock[]>(createDefaultBlocks())
let latestEditorBlocks: SerializedShowcaseBlock[] = toShowcaseBlockConfigs(editorBlocks.value)

watch(config, value => {
  if (!dirty.value && !sameBlockConfigs(latestEditorBlocks, value.blocks)) {
    const next = toEditorBlocksFromConfig(value.blocks)
    latestEditorBlocks = toShowcaseBlockConfigs(next)
    editorBlocks.value = next
  }
})

function onBlocksChange(blocks: readonly EditorBlock[]): void {
  const serialized = toShowcaseBlockConfigs(blocks)
  latestEditorBlocks = serialized
  update({ blocks: serialized as import('../../api/types').ShowcaseConfig['blocks'] })
}

async function onSaveDraft(): Promise<void> {
  await saveDraft()
}

async function onPublish(): Promise<void> {
  await publish()
}

async function onDiscard(): Promise<void> {
  await discard()
}
</script>

<style scoped>
.slp-fields { padding: 0; margin: 0; border: 0; min-width: 0; }
/* 桥接画师纸墨 token 到子组件消费的 --pal-* 命名空间，
   消除墨黑主题下的纯白胶囊工具条与浅色主题下标签白字白底问题 */
.slp {
  --pal-bg: var(--paper);
  --pal-bg-alt: var(--paper2);
  --pal-surface: var(--card);
  --pal-text: var(--ink);
  --pal-text-dim: var(--ink2);
  --pal-border: var(--line);
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}
.slp-head {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.slp-back {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 8px 16px;
  border: 1px solid var(--line);
  border-radius: var(--r-m);
  background: var(--card);
  color: var(--ink);
  font-size: 14px;
  font-family: inherit;
  text-decoration: none;
}
.slp-back:hover { border-color: var(--hq); }
.slp-back:focus-visible { outline: 2px solid var(--hq); outline-offset: 2px; }
.slp-title {
  margin: 0;
  font-family: var(--f-d, inherit);
  font-size: 22px;
  font-weight: 700;
  color: var(--ink);
}
/* 醒目隔离提示：淡墨软底 + 虚线描边，任何阶段可见 */
.slp-notice {
  margin: 0;
  padding: 12px 16px;
  border: 1.5px dashed var(--hq);
  border-radius: var(--r-m);
  background: var(--hq-t);
  color: var(--ink);
  font-size: 13.5px;
  line-height: 1.7;
  font-weight: 600;
}

.slp-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px;
  border: 1px solid var(--line);
  border-radius: var(--r-m);
  background: var(--paper2);
}
.slp-tab {
  min-height: 44px;
  padding: 0 16px;
  border: none;
  border-radius: var(--r-m);
  background: transparent;
  color: var(--ink2);
  font-family: inherit;
  font-size: 14px;
  cursor: pointer;
}
.slp-tab:hover { color: var(--ink); }
.slp-tab:focus-visible { outline: 2px solid var(--hq); outline-offset: 2px; }
.slp-tab.is-active {
  background: var(--hq);
  color: var(--paper);
  font-weight: 600;
}

.slp-sync {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 16px;
  padding: 12px 16px;
  border: 1px solid var(--line);
  border-radius: var(--r-m);
  background: var(--card);
}
.slp-sync-badge {
  font-size: 13px;
  color: var(--ink2);
}
.slp-sync-badge.is-draft {
  color: var(--zs);
  font-weight: 600;
}
.slp-sync-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.slp-action {
  min-height: 40px;
  padding: 8px 16px;
  border: 1px solid var(--line);
  border-radius: var(--r-m);
  background: var(--paper2);
  color: var(--ink);
  font-family: inherit;
  font-size: 13.5px;
  cursor: pointer;
}
.slp-action--primary {
  border-color: var(--hq);
  background: var(--hq);
  color: var(--paper);
  font-weight: 600;
}
.slp-action--danger {
  border-color: var(--zs);
  color: var(--zs);
}
.slp-action:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.slp-panel { min-width: 0; }

@media (max-width: 600px) {
  .slp-back { align-self: stretch; justify-content: center; }
  .slp-tab { flex: 1 1 45%; }
}
@media (prefers-reduced-motion: reduce) {
  .slp-tab { transition: none; }
}
</style>
