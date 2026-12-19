<template>
  <!-- Dashboard prefs 驱动（自定义首页批一骨架 + 批二血肉）：
       13 个板块（基础 10 + 可选 incomeChart/incomeMonth/ddlSoon）按 prefs.order 顺序渲染，
       prefs.hidden 中的不渲染（可选板块默认藏库，自愿添加才上首页）；width=full 横跨整行，
       half 按顺序自动流进两列（保留 3fr/2fr 比例）；≤960px 单列堆叠。
       density（0/3/5）经 maxRows 作用于 todo/guestbook/activity/ddlSoon 列表板块。
       批二消费：prefs.scheduleStyle → 排期四款式；prefs.greetStyle → 问候卡四款式。
       系统控制优先（拍板纪律）：820-L 留言总闸、announcement 无数据不渲染——用户自定义压不过。 -->
  <div class="dashboard">
    <!-- B7：画师「悄悄话」——仪表盘顶部一行斜体小字，一天最多一句。
         没内容时组件内部渲染空（v-if），**这里不留空行、不占位**；
         1.2s 后淡入、可点「知道了」收起（口径见组件头注释）。 -->
    <QuietNote :slug="store.subdomain" />

    <!-- REQ-045 I04：标准模式首屏薄纸条（完整模式隐藏）——
         有单：目的地 + 下一步优先动作；无单：记一单 / 橱窗 / 分享三入口。
         首载未拿到 stats 前不按 0 渲染空态，改用轻量骨架占位，消除假空态闪现。 -->
    <StandardHomeStrip
      v-if="isStandardMode && stats !== null"
      class="wb-strip-slot"
      :active-count="stats.activeCount ?? 0"
      :pending-count="stats.pendingCount ?? 0"
      :showcase-path="stripShowcasePath"
    />
    <div v-else-if="isStandardMode && statsLoading" class="wb-strip-slot dash-strip-skeleton" aria-hidden="true"></div>

    <!-- 偏好未就绪前不首渲：否则先按默认布局（含 bars 卷轴）渲染一轮，
         偏好到达后再卸载换款——用户可见闪动，且排期数据白拉两次 -->
    <div v-if="prefsReady" class="dash-grid">
      <!-- 开箱独占首行，尊重隐藏偏好。完成或关闭后不留下空的 panel。 -->
      <OnboardingCard v-if="showOnboarding" class="panel panel--full" />
      <div
        v-for="(panel, i) in layout"
        :key="panel.id"
        v-show="panel.id !== 'announcement' || annHasContent"
        class="panel enter-stagger"
        :class="{ 'panel--full': panel.width === 'full', 'panel--stretch': panel.id === 'greet' || panel.id === 'plaque' }"
        :style="{ '--stagger': i }"
      >
        <GreetingNote v-if="panel.id === 'greet'" :stats="stats" :greet-style="prefs?.greetStyle ?? 'plain'" />
        <PlaqueStatus v-else-if="panel.id === 'plaque'" />
        <StatCards v-else-if="panel.id === 'stats'" :stats="stats ?? undefined" />
        <SchedulePanels v-else-if="panel.id === 'schedule'" :variant="prefs?.scheduleStyle ?? 'bars'" />
        <LedgerTodo
          v-else-if="panel.id === 'todo'"
          :month-cents="stats?.monthRevenueCents ?? null"
          :max-rows="panel.maxRows"
        />
        <!-- 822 批：留言卡外壳对齐首页统一手剪角纸卡口径（原 el-card 默认机造圆角漏网，用户报障定位） -->
        <el-card v-else-if="panel.id === 'guestbook'" class="guestbook-card">
          <template #header>
            <CardHead :title="t('dashboard.guestbookTitle')">
              <template #extra>
                <StatusChip v-if="guestbookCard?.pendingCount" type="pend">{{ guestbookCard.pendingCount }}</StatusChip>
              </template>
            </CardHead>
          </template>
          <GuestbookReviewCard :ref="setGuestbookCard" :max-rows="panel.maxRows" />
        </el-card>
        <ActivityFeed v-else-if="panel.id === 'activity'" :max-rows="panel.maxRows" />
        <!-- 无公告数据时整块不渲染（v-show 按卡内 hasContent，不管用户怎么排） -->
        <DashboardAnnouncementCard v-else-if="panel.id === 'announcement'" :ref="setAnnCard" />
        <!-- 批二可选板块（板块库：自愿添加才上首页；收入类默认不见钱与「钱不进日报」并存） -->
        <IncomeTrendMiniCard v-else-if="panel.id === 'incomeChart'" />
        <IncomeMonthCard v-else-if="panel.id === 'incomeMonth'" />
        <DdlSoonCard v-else-if="panel.id === 'ddlSoon'" :max-rows="panel.maxRows" />
        <QuickActions v-else />
      </div>
    </div>

    <!-- 偏好首拉期间的占位：形状沿用纸卡，避免空屏与二次入场动画 -->
    <div v-else class="dash-skeleton" aria-hidden="true">
      <div class="dash-skeleton-row"></div>
      <div class="dash-skeleton-row"></div>
      <div class="dash-skeleton-row"></div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, shallowRef, computed, watch, onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useWorkbenchPage } from '../../composables/useWorkbenchContext'
import { useArtistStore } from '../../stores/artist'
import { artistApi } from '../../api/index'
import { subscribeReconnect } from '../../utils/reconnect'
import { resolveDashboardLayout } from '../../utils/dashboard-layout'
// 822 批：「进入后台时先打开」落地（原只存不消费属死功能，本批接通）
import { resolveDefaultPanelRoute } from '../../utils/defaultPanel'
import type { ArtistStats, DashboardPrefs } from '../../api/types'
import CardHead from '../../components/artist/visual/CardHead.vue'
import StatusChip from '../../components/artist/visual/StatusChip.vue'
// 视觉批组件（问候贴纸/状态挂牌/账本待办）
import GreetingNote from '../../components/artist/dashboard/GreetingNote.vue'
import PlaqueStatus from '../../components/artist/dashboard/PlaqueStatus.vue'
import LedgerTodo from '../../components/artist/dashboard/LedgerTodo.vue'
// 自定义首页批二：排期四款式容器（bars 款内嵌复用 ScheduleScroll）
import SchedulePanels from '../../components/artist/dashboard/SchedulePanels.vue'
// 既有模块（P2 纸墨化）
import StatCards from '../../components/artist/dashboard/StatCards.vue'
import QuickActions from '../../components/artist/dashboard/QuickActions.vue'
import ActivityFeed from '../../components/artist/dashboard/ActivityFeed.vue'
import GuestbookReviewCard from '../../components/artist/dashboard/GuestbookReviewCard.vue'
// REQ-043 I2: 开张任务卡
import OnboardingCard from '../../components/artist/dashboard/OnboardingCard.vue'
// 自定义首页批一：公告独立板块（自 GreetingNote 公告行拆出）
import DashboardAnnouncementCard from '../../components/artist/dashboard/DashboardAnnouncementCard.vue'
// B7：画师「悄悄话」（一天一句，不打扰）
import QuietNote from '../../components/artist/dashboard/QuietNote.vue'
// REQ-045 I04：标准模式首屏薄纸条 + 标准/完整工作台模式（持久化，只改导航可见性与首屏密度）
import StandardHomeStrip from '../../components/artist/dashboard/StandardHomeStrip.vue'
import { useWorkbenchMode } from '../../composables/useWorkbenchMode'
// 自定义首页批二：可选板块（收入趋势图/本月收入概览/截稿倒计时）
import IncomeTrendMiniCard from '../../components/artist/dashboard/IncomeTrendMiniCard.vue'
import IncomeMonthCard from '../../components/artist/dashboard/IncomeMonthCard.vue'
import DdlSoonCard from '../../components/artist/dashboard/DdlSoonCard.vue'

const { t } = useI18n()
const store = useArtistStore()
const router = useRouter()
// REQ-045 I04：标准模式下 Dashboard 顶部展示首屏薄纸条
const { isStandardMode } = useWorkbenchMode()
const stripShowcasePath = computed(() => store.subdomain ? '/artist/' + store.subdomain : '')

// ─── 822 批：进入后台时先打开——进仪表盘页且 profile 就绪后，按设置一次性 replace 到目标页；
//     dashboard/未设置 = 停留仪表盘；redirected 旗标防重连刷新重复跳 ───
const loaded = ref(false)
const { returning, current } = useWorkbenchPage('/dashboard', () => loaded.value)
const panelRedirected = ref(returning || router.currentRoute?.value.meta.withinWorkbench === true)
watch(() => store.profile, (p) => {
  if (panelRedirected.value || !current()) return
  const panel = (p as { dashboard_default_panel?: string | null } | null)?.dashboard_default_panel
  const route = resolveDefaultPanelRoute(panel)
  if (route) {
    panelRedirected.value = true
    void router.replace(route)
  }
}, { immediate: true })
// getStats 返回 ArtistStats（含 monthRevenueCents 等）；首载完成前保持 loading，避免闪出 0 单假空态
const stats = ref<ArtistStats | null>(null)
const statsLoading = ref(true)
let statsSeq = 0
async function loadStats(): Promise<void> {
  const seq = ++statsSeq
  if (stats.value === null) statsLoading.value = true
  try {
    const data = await artistApi.getStats()
    if (seq === statsSeq && current()) stats.value = data
  } catch { /* 各模块自带错误态，此处静默并保留已有统计 */ }
  finally {
    if (seq === statsSeq && current()) statsLoading.value = false
  }
}

// ─── 自定义首页批一：布局偏好（首载失败回落默认布局；重连/瞬断失败保留内存已有自定义布局） ───
const prefs = ref<DashboardPrefs | null>(null)
/** 首拉是否已出结果（成功或失败都算）——模板以此为准，避免默认布局先闪一轮 */
const prefsReady = ref(false)
let prefsSeq = 0
async function loadPrefs(): Promise<void> {
  const seq = ++prefsSeq
  try {
    const data = await artistApi.getDashboardPrefs()
    if (seq !== prefsSeq || !current()) return
    if (data != null) prefs.value = data
  } catch { /* 重连失败保留已加载的布局 */ }
  finally {
    if (seq === prefsSeq && current()) prefsReady.value = true
  }
}

// 820-L 留言总闸：profile guestbookEnabled 关闭时强制隐藏留言板块——用户自定义显示也压不过总闸
const guestbookGated = computed(() =>
  (store.profile as { guestbook_enabled?: number } | null)?.guestbook_enabled === 0
)

/** 最终渲染序列：prefs 解析 → 系统控制优先过滤（旧 dashModules 开关已被 prefs 吞并，不再消费） */
const panels = computed(() => resolveDashboardLayout(prefs.value))
const showOnboarding = computed(() => panels.value.some(p => p.id === 'onboarding'))
const layout = computed(() =>
  panels.value.filter(p => p.id !== 'onboarding' && !(p.id === 'guestbook' && guestbookGated.value))
)

// F4: 留言审核（pendingCount 徽标 + 重连重拉）
// 函数 ref：板块在 v-for 内，字符串 ref 会被 Vue 收成数组，取 .load 恒为 undefined
interface GuestbookCardApi { pendingCount?: number; load: () => void }
const guestbookCard = shallowRef<GuestbookCardApi | null>(null)
function setGuestbookCard(el: unknown): void {
  const api = el as Partial<GuestbookCardApi> | null
  guestbookCard.value = typeof api?.load === 'function' ? (api as GuestbookCardApi) : null
}
// 公告板块：无公告数据时整个板块不渲染（系统控制优先于用户排序/显隐）
// 与留言卡同坑：板块在 v-for 内，字符串 ref 会被 Vue 收成数组（setRef 的 ref_for 分支），
// annCardRef.value?.hasContent 恒 undefined → 公告板块永远 v-show 隐藏。函数 ref 才能拿到单个实例。
const annCard = shallowRef<{ hasContent?: boolean } | null>(null)
function setAnnCard(el: unknown): void {
  const api = el as { hasContent?: boolean } | null
  annCard.value = typeof api?.hasContent === 'boolean' ? api : null
}
const annHasContent = computed(() => annCard.value?.hasContent ?? false)

/** 仪表盘关键数据重拉 */
async function refreshAll() {
  if (!current()) return
  // 偏好、统计与 profile 并行首拉，缩短首屏等待并避免串行阻塞
  const prefsTask = loadPrefs()
  const statsTask = loadStats()
  try {
    await store.fetchProfile()
  } catch (err) {
    if (!current()) return
    // eslint-disable-next-line no-console -- 重连刷新失败仅留痕，不阻塞模块
    console.warn('[Dashboard] fetchProfile failed:', err)
  }
  await Promise.all([prefsTask, statsTask])
  if (!current()) return
  loaded.value = true
  // F4: 留言审核（独立失败，不阻塞其他模块）
  guestbookCard.value?.load()
}

let unsubscribeReconnect: (() => void) | null = null
onMounted(() => {
  refreshAll()
  unsubscribeReconnect = subscribeReconnect(refreshAll)
})
onUnmounted(() => {
  unsubscribeReconnect?.()
})
</script>

<style scoped>
/* ─── prefs 驱动主栅格：两列 3fr/2fr（保留既有比例）；full 板块横跨整行 ─── */
.dash-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 16px;
}
.panel { min-width: 0; }
/* REQ-045 I04：标准模式首屏薄纸条与下方栅格的间距 */
.wb-strip-slot { margin-bottom: 16px; }
@media (max-width: 600px) { .wb-strip-slot { margin-bottom: 20px; } }
/* 822 批：问候卡与挂牌卡同行等高（用户报障两卡高度不齐）：对齐方式由顶对齐改拉伸，
   矮卡由各自组件 height:100% 填满（内容垂直居中）；只作用于这对卡片，其余行保持 start。
   用户拖拽换位后仍与同排邻居等高，行为一致。 */
.panel--stretch { align-self: stretch; }
/* 822 批：留言审核卡 = 首页唯一带 header 的 el-card，外壳对齐统一手剪角纸卡口径：
   同值圆角 + 纸底 + 无描边 + sh-2；header 分隔线改极淡墨线，body padding 对齐账本卡 */
.guestbook-card {
  background: var(--card);
  border: none;
  border-radius: 6px 14px 7px 15px / 13px 7px 15px 6px;
  box-shadow: var(--sh-2);
}
.guestbook-card :deep(.el-card__header) {
  padding: 14px 20px 12px;
  border-bottom: 1px solid var(--line);
}
.guestbook-card :deep(.el-card__body) { padding: 8px 20px 16px; }
/* >960px 两列；≤960px 单列堆叠（窄屏既有断点纪律） */
@media (min-width: 961px) {
  .dash-grid {
    grid-template-columns: 3fr 2fr;
    align-items: start;
  }
  .panel--full { grid-column: 1 / -1; }
}
/* 812 追修（用户二次报障"全部挤在一起"）：竖屏模块间节奏加大，给呼吸感 */
@media (max-width: 600px) {
  .dash-grid { gap: 20px; }
}

.dash-strip-skeleton {
  height: 88px;
  border-radius: var(--r-l);
  background: var(--paper2);
  animation: dash-pulse 1.2s ease-in-out infinite;
}
/* 偏好首拉占位（与纸卡同圆角族；形状稳定，出结果后直接换真板块） */
.dash-skeleton { display: flex; flex-direction: column; gap: 16px; }
.dash-skeleton-row {
  height: 120px;
  border-radius: 6px 14px 7px 15px / 13px 7px 15px 6px;
  background: var(--paper2);
  animation: dash-pulse 1.2s ease-in-out infinite;
}
@keyframes dash-pulse { 0%, 100% { opacity: 1; } 50% { opacity: .45; } }
@media (prefers-reduced-motion: reduce) {
  .dash-strip-skeleton,
  .dash-skeleton-row { animation: none; }
}

@keyframes dash-enter {
  from { opacity: 0; transform: translateY(10px); }
  to { opacity: 1; transform: none; }
}
.enter-stagger {
  animation: dash-enter var(--dur-slow) var(--ease-out) both;
  animation-delay: calc(var(--stagger, 0) * 60ms);
}
@media (prefers-reduced-motion: reduce) {
  .enter-stagger { animation: none; }
}
</style>
