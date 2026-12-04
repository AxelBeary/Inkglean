<template>
  <!-- 真实画师后台 4 大互动体验馆薄壳（每块独立成件，单文件远低于 800 行上限） -->
  <section id="lab" class="fa-sec fa-lab-sec" aria-labelledby="lab-title">
    <div class="fa-narrow">
      <div class="portal-reveal">
        <p class="fa-eyebrow">{{ $t('forArtists.lab.eyebrow') }}</p>
        <h2 id="lab-title" class="fa-h2">{{ $t('forArtists.lab.title') }}</h2>
        <p class="fa-sub">{{ $t('forArtists.lab.sub') }}</p>
      </div>

      <div class="lab-shell portal-reveal" style="--reveal-delay: 60ms">
        <div class="lab-tabs" role="tablist" :aria-label="$t('forArtists.lab.title')">
          <div class="lab-tab-group">
            <button
              v-for="(tab, idx) in TABS"
              :id="`lab-tab-${tab.id}`"
              :key="tab.id"
              type="button"
              role="tab"
              class="lab-tab"
              :class="{ 'is-active': activeTab === tab.id }"
              :aria-selected="activeTab === tab.id ? 'true' : 'false'"
              :aria-controls="`lab-panel-${tab.id}`"
              :tabindex="activeTab === tab.id ? 0 : -1"
              @click="activeTab = tab.id"
              @keydown="onTabKeydown(idx, $event)"
            >
              <b>{{ tab.num }}</b>
              <span>{{ $t(tab.labelKey) }}</span>
            </button>
          </div>
          <span class="lab-live-pill"><i aria-hidden="true"></i>{{ $t('forArtists.lab.allLive') }}</span>
        </div>

        <div class="lab-body">
          <div
            :id="`lab-panel-${activeTab}`"
            class="lab-panel"
            role="tabpanel"
            :aria-labelledby="`lab-tab-${activeTab}`"
          >
            <LabSyncPanel v-if="activeTab === 'sync'" />
            <LabQueuePanel v-else-if="activeTab === 'queue'" />
            <LabCalcPanel v-else-if="activeTab === 'calc'" />
            <LabThemePanel v-else />
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import LabSyncPanel from './LabSyncPanel.vue'
import LabQueuePanel from './LabQueuePanel.vue'
import LabCalcPanel from './LabCalcPanel.vue'
import LabThemePanel from './LabThemePanel.vue'

type LabTabId = 'sync' | 'queue' | 'calc' | 'settings'
const activeTab = ref<LabTabId>('sync')

const TABS: Array<{ id: LabTabId; num: string; labelKey: string }> = [
  { id: 'sync', num: '01', labelKey: 'forArtists.lab.tabSync' },
  { id: 'queue', num: '02', labelKey: 'forArtists.lab.tabQueue' },
  { id: 'calc', num: '03', labelKey: 'forArtists.lab.tabCalc' },
  { id: 'settings', num: '04', labelKey: 'forArtists.lab.tabSettings' }
]

function onTabKeydown(idx: number, event: KeyboardEvent): void {
  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
  event.preventDefault()
  const next = (idx + (event.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length
  const nextTab = TABS[next]
  if (!nextTab) return
  activeTab.value = nextTab.id
  document.getElementById(`lab-tab-${nextTab.id}`)?.focus()
}
</script>

<style scoped>
.fa-lab-sec {
  padding: clamp(48px, 6vw, 84px) 0;
  border-bottom: 1px solid var(--portal-line);
  scroll-margin-top: calc(var(--portal-head-h) + 16px);
}
.fa-narrow {
  max-width: var(--portal-narrow);
  margin: 0 auto;
  padding: 0 clamp(16px, 4vw, 40px);
  width: 100%;
  box-sizing: border-box;
}
.fa-eyebrow {
  font-size: 11px;
  letter-spacing: 0.34em;
  text-transform: uppercase;
  color: var(--portal-seal);
  font-weight: 600;
}
.fa-h2 {
  margin-top: 12px;
  font-family: var(--font-display);
  font-size: clamp(1.4rem, 2.5vw, 2rem);
  line-height: 1.34;
  font-weight: 600;
  color: var(--portal-ink);
  text-wrap: balance;
}
.fa-sub {
  margin-top: 8px;
  font-size: 13.5px;
  line-height: 1.75;
  color: var(--portal-ink-soft);
  max-width: 52ch;
}
.lab-shell {
  margin-top: 28px;
  border-radius: var(--r-card);
  border: 1px solid var(--portal-line);
  background: var(--portal-surface);
  box-shadow: var(--shadow-pop);
  overflow: hidden;
}
.lab-tabs {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--portal-line);
  background: var(--portal-paper2);
}
.lab-tab-group {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  max-width: 100%;
}
.lab-tab {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding: 0 16px;
  border: 1px solid transparent;
  border-radius: var(--r-ctl);
  background: transparent;
  color: var(--portal-ink-soft);
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color var(--dur-fast), color var(--dur-fast), border-color var(--dur-fast);
}
.lab-tab:hover { color: var(--portal-ink); }
.lab-tab.is-active {
  background: var(--portal-surface);
  color: var(--portal-ink);
  border-color: var(--portal-line);
  box-shadow: var(--shadow-card);
}
.lab-tab b {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  color: var(--portal-seal);
}
.lab-live-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--portal-jade);
  font-weight: 600;
}
.lab-live-pill i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-success);
}
.lab-body {
  padding: clamp(16px, 3vw, 28px);
}
.lab-panel {
  animation: lab-fade 0.3s var(--ease-out);
}
@keyframes lab-fade {
  from { opacity: 0; transform: translate3d(0, 8px, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}
@media (max-width: 768px) { .lab-tab { min-height: 44px; } }
@media (prefers-reduced-motion: reduce) { .lab-panel { animation: none; } }
</style>
