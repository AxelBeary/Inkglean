<template>
  <!-- 真实画师后台 5 大互动体验馆薄壳（每块独立成件，单文件远低于 800 行上限） -->
  <section id="lab" class="fa-sec fa-lab-sec" aria-labelledby="lab-title">
    <div class="fa-narrow">
      <div class="portal-reveal">
        <p class="fa-eyebrow">{{ $t('forArtists.lab.eyebrow') }}</p>
        <h2 id="lab-title" class="fa-h2">{{ $t('forArtists.lab.title') }}</h2>
        <p class="fa-sub">{{ $t('forArtists.lab.sub') }}</p>
      </div>

      <div class="lab-shell portal-reveal" style="--reveal-delay: 60ms">
        <div class="lab-tabs" role="tablist" :aria-label="$t('forArtists.lab.title')">
          <div ref="tabGroupRef" class="lab-tab-group">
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
              @click="selectTab(tab.id)"
              @keydown="onTabKeydown(idx, $event)"
            >
              <b>{{ tab.num }}</b>
              <span>{{ $t(tab.labelKey) }}</span>
            </button>
          </div>
          <span class="lab-live-pill"><i aria-hidden="true"></i>{{ $t('forArtists.lab.allLive') }}</span>
        </div>

        <!-- 切页丝滑（2026-12-08）：四块面板高 345~518px 不等，原先硬切 + 下方整页跳动。
             现在外壳高度跟随内容做补间（ResizeObserver 量内层），面板按 key 淡出淡入；
             面板内部自身变高（如排期切月历）同样走补间。 -->
        <div class="lab-body" :style="bodyStyle" @transitionend.self="onBodyTransitionEnd">
          <div ref="bodyInnerRef" class="lab-body-inner">
            <Transition name="lab-swap" mode="out-in">
              <div
                :id="`lab-panel-${activeTab}`"
                :key="activeTab"
                class="lab-panel"
                role="tabpanel"
                :aria-labelledby="`lab-tab-${activeTab}`"
              >
                <LabSyncPanel v-if="activeTab === 'sync'" />
                <LabPayPanel v-else-if="activeTab === 'pay'" />
                <LabQueuePanel v-else-if="activeTab === 'queue'" />
                <LabCalcPanel v-else-if="activeTab === 'calc'" />
                <LabThemePanel v-else />
              </div>
            </Transition>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import LabSyncPanel from './LabSyncPanel.vue'
import LabPayPanel from './LabPayPanel.vue'
import LabQueuePanel from './LabQueuePanel.vue'
import LabCalcPanel from './LabCalcPanel.vue'
import LabThemePanel from './LabThemePanel.vue'

type LabTabId = 'sync' | 'pay' | 'queue' | 'calc' | 'settings'
const activeTab = ref<LabTabId>('sync')

const TABS: Array<{ id: LabTabId; num: string; labelKey: string }> = [
  { id: 'sync', num: '01', labelKey: 'forArtists.lab.tabSync' },
  { id: 'pay', num: '02', labelKey: 'forArtists.lab.tabPay' },
  { id: 'queue', num: '03', labelKey: 'forArtists.lab.tabQueue' },
  { id: 'calc', num: '04', labelKey: 'forArtists.lab.tabCalc' },
  { id: 'settings', num: '05', labelKey: 'forArtists.lab.tabSettings' }
]

/** 外壳高度补间：null = 自然高度（首帧/不支持 RO 时），数字 = 当前锁定的像素高 */
const bodyInnerRef = ref<HTMLElement | null>(null)
const bodyH = ref<number | null>(null)
const bodyStyle = computed(() => (bodyH.value == null ? undefined : { height: `${bodyH.value}px` }))
let bodyRo: ResizeObserver | null = null

function measureBody(): void {
  const inner = bodyInnerRef.value
  if (!inner) return
  // .lab-body 自带上下内边距，外壳高 = 内层高 + padding（box-sizing: border-box）
  const body = inner.parentElement
  if (!body) return
  const cs = getComputedStyle(body)
  const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom)
  const next = Math.ceil(inner.getBoundingClientRect().height + pad)
  if (next > 0 && next !== bodyH.value) bodyH.value = next
}

function onBodyTransitionEnd(): void {
  // 补间结束再量一次：期间若有字体/图片晚到，最终高度以实测为准
  measureBody()
}

onMounted(() => {
  if (typeof ResizeObserver === 'undefined' || !bodyInnerRef.value) return
  measureBody()
  bodyRo = new ResizeObserver(() => measureBody())
  bodyRo.observe(bodyInnerRef.value)
})
onUnmounted(() => {
  bodyRo?.disconnect()
  bodyRo = null
})

function onTabKeydown(idx: number, event: KeyboardEvent): void {
  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
  event.preventDefault()
  const next = (idx + (event.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length
  const nextTab = TABS[next]
  if (!nextTab) return
  selectTab(nextTab.id)
  document.getElementById(`lab-tab-${nextTab.id}`)?.focus({ preventScroll: true })
}

/** 窄屏标签条横向可滚：选中项被裁一半时把它滑进可视区（只动标签条自身 scrollLeft，不牵动整页纵向滚动） */
const tabGroupRef = ref<HTMLElement | null>(null)
function selectTab(id: LabTabId): void {
  activeTab.value = id
  const group = tabGroupRef.value
  const btn = document.getElementById(`lab-tab-${id}`)
  if (!group || !btn || group.scrollWidth <= group.clientWidth) return
  const pad = 16
  const left = btn.offsetLeft // .lab-tab-group 设了 position: relative，offsetLeft 即相对标签条
  const right = left + btn.offsetWidth
  let target = group.scrollLeft
  if (left - pad < group.scrollLeft) target = left - pad
  else if (right + pad > group.scrollLeft + group.clientWidth) target = right + pad - group.clientWidth
  if (target === group.scrollLeft) return
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  group.scrollTo({ left: Math.max(0, target), behavior: reduce ? 'auto' : 'smooth' })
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
  position: relative;
  display: flex;
  gap: 8px;
  overflow-x: auto;
  max-width: 100%;
  scrollbar-width: none;
  overscroll-behavior-x: contain;
}
.lab-tab-group::-webkit-scrollbar { display: none; }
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
/* 窄屏：「全部已上线」小签单独占一行太占地，收起（纯装饰信息）；须写在 .lab-live-pill 定义之后才压得住 */
@media (max-width: 640px) {
  .lab-tabs { padding: 8px 12px; }
  .lab-live-pill { display: none; }
}
.lab-body {
  box-sizing: border-box;
  padding: clamp(16px, 3vw, 28px);
  overflow: hidden;
  transition: height 0.38s var(--ease-out);
}
/* 面板换页：旧页 120ms 速退，新页 280ms 轻浮现；与外壳高度补间同时进行 */
.lab-swap-leave-active { transition: opacity 0.12s var(--ease-out), transform 0.12s var(--ease-out); }
.lab-swap-enter-active { transition: opacity 0.28s var(--ease-out), transform 0.32s var(--ease-out); }
.lab-swap-leave-to { opacity: 0; transform: translate3d(0, -4px, 0); }
.lab-swap-enter-from { opacity: 0; transform: translate3d(0, 8px, 0); }
@media (max-width: 768px) { .lab-tab { min-height: 44px; } }
@media (prefers-reduced-motion: reduce) {
  .lab-body,
  .lab-swap-leave-active,
  .lab-swap-enter-active { transition-duration: 0.01ms; }
}
</style>
