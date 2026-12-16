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

    <div v-if="activeTab === 'skeletons'" class="slp-panel" role="tabpanel" data-lab-panel="skeletons">
      <ShowcaseSkeletonComparator />
    </div>
    <div v-else class="slp-panel" role="tabpanel" data-lab-panel="blocks">
      <BlockEditorControlsProto />
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import ShowcaseSkeletonComparator from '../../components/client/showcase-preview/ShowcaseSkeletonComparator.vue'
import BlockEditorControlsProto from '../../components/client/showcase-preview/editor-controls/BlockEditorControlsProto.vue'

const { t } = useI18n()
const activeTab = ref<'skeletons' | 'blocks'>('skeletons')
</script>

<style scoped>
.slp {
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
  border-radius: 8px;
  background: var(--card);
  color: var(--text-primary);
  font-size: 14px;
  font-family: inherit;
  text-decoration: none;
}
.slp-back:hover { border-color: var(--color-primary); }
.slp-back:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.slp-title {
  margin: 0;
  font-family: var(--f-d, inherit);
  font-size: 22px;
  font-weight: 700;
  color: var(--text-primary);
}
/* 醒目隔离提示：淡墨软底 + 虚线描边，任何阶段可见 */
.slp-notice {
  margin: 0;
  padding: 10px 14px;
  border: 1.5px dashed var(--color-primary);
  border-radius: 8px;
  background: var(--color-primary-soft, var(--card));
  color: var(--text-primary);
  font-size: 13.5px;
  line-height: 1.7;
  font-weight: 600;
}

.slp-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 6px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--card);
}
.slp-tab {
  min-height: 44px;
  padding: 0 18px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--text-secondary);
  font-family: inherit;
  font-size: 14px;
  cursor: pointer;
}
.slp-tab:hover { color: var(--text-primary); }
.slp-tab:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.slp-tab.is-active {
  background: var(--color-primary);
  color: #fff;
  font-weight: 600;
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
