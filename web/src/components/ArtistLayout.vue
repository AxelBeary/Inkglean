<template>
  <!-- v0.38: 画师后台骨架重做（REQ-026 §三.1）——纸墨 token 体系
       功能清单不丢：折叠（手动+窄屏自动）、三组导航、留言角标、身份区、登出、移动端抽屉、主题切换、语言切换
       artist-scope 类 = token 作用域标记（artist-tokens.css 过渡规则） -->
  <div class="artist-layout artist-scope">
    <el-container style="min-height: 100vh">
      <!-- 侧边栏（R21: 可折叠，移动端隐藏）——宣纸主题纸色底 / 墨黑主题松烟底（REQ §三.1） -->
      <el-aside v-show="!isMobile" :width="asideWidth" class="sidebar" :class="{ 'sidebar--collapsed': collapsed }">
        <!-- 品牌区：朱砂印章「绘」字 + 拾绘（文楷）+ INKGLEAN 副标 -->
        <div class="brand" :class="{ 'brand--collapsed': collapsed }">
          <span class="brand-seal" aria-hidden="true">{{ $t('menu.logoSeal') }}</span>
          <div v-show="!collapsed" class="brand-text">
            <span class="brand-name font-display">{{ $t('menu.logo') }}</span>
            <span class="brand-sub">INKGLEAN</span>
          </div>
          <button
            class="collapse-btn"
            :title="collapsed ? $t('menu.expand') : $t('menu.collapse')"
            :aria-label="collapsed ? $t('menu.expand') : $t('menu.collapse')"
            @click="toggleCollapse"
          >
            <el-icon><Expand v-if="collapsed" /><Fold v-else /></el-icon>
          </button>
        </div>

        <!-- 导航（REQ-016 C 三组：工作/经营/门面；激活态花青软底 + 左侧 3px 竖条） -->
        <nav v-if="store.sessionVerified" class="nav" :class="{ 'nav--collapsed': collapsed }">
          <div v-for="group in menuGroups" :key="group.labelKey" class="nav-group">
            <div v-show="!collapsed" class="nav-title">{{ $t(group.labelKey) }}</div>
            <template v-for="item in group.items" :key="item.index">
              <el-tooltip
                v-if="collapsed" placement="right" effect="light" :hide-after="200"
                :content="$t(item.labelKey)"
              >
                <router-link
                  class="nav-item" :class="{ 'nav-item--active': activeMenu === item.index }"
                  :to="item.index"
                  :aria-label="$t(item.labelKey)"
                >
                  <el-badge :value="item.badge" :hidden="!item.badge" :max="99" class="nav-badge">
                    <el-icon><component :is="item.icon" /></el-icon>
                  </el-badge>
                </router-link>
              </el-tooltip>
              <router-link
                v-else
                class="nav-item" :class="{ 'nav-item--active': activeMenu === item.index }"
                :to="item.index"
              >
                <el-badge :value="item.badge" :hidden="!item.badge" :max="99" class="nav-badge">
                  <el-icon><component :is="item.icon" /></el-icon>
                </el-badge>
                <span class="nav-label">{{ $t(item.labelKey) }}</span>
              </router-link>
            </template>
          </div>
        </nav>

        <!-- REQ-045 I04：标准模式「更多」折叠区——完整导航不丢，随展随见；
             也可点底部模式按钮切回完整模式立即全量可见 -->
        <div v-if="isStandardMode && store.sessionVerified && !collapsed" class="nav-more">
          <button
            type="button" class="nav-more-toggle"
            :aria-expanded="moreOpen"
            :aria-label="$t('workbenchMode.moreToggle')"
            @click="moreOpen = !moreOpen"
          >
            <el-icon><ArrowDown v-if="!moreOpen" /><ArrowUp v-else /></el-icon>
            <span>{{ $t('workbenchMode.moreToggle') }}</span>
          </button>
          <div v-show="moreOpen" class="nav-more-groups">
            <div v-for="group in foldedMenuGroups" :key="group.key" class="nav-group">
              <div class="nav-title">{{ $t(group.labelKey) }}</div>
              <router-link
                v-for="item in group.items" :key="item.index"
                class="nav-item" :class="{ 'nav-item--active': activeMenu === item.index }"
                :to="item.index"
              >
                <el-icon><component :is="item.icon" /></el-icon>
                <span class="nav-label">{{ $t(item.labelKey) }}</span>
              </router-link>
            </div>
          </div>
        </div>

        <!-- 底部：身份区 + 登出 + 主题/语言（展开/折叠两态） -->
        <div class="sidebar-footer" :class="{ 'sidebar-footer--collapsed': collapsed }">
          <!-- 展开态：完整身份区 -->
          <template v-if="!collapsed && store.sessionVerified">
            <div class="identity">
              <router-link class="avatar-link" :inert="!store.subdomain" :to="showcasePath" :aria-label="$t('showcaseNav.mine')" @click="rememberWorkbench">
                <img v-if="avatarUrl" :src="avatarUrl" class="avatar avatar--img" alt="" />
                <div v-else class="avatar avatar--seal"><SealStamp text="绘" :animate="false" /></div>
              </router-link>
              <div class="identity-info">
                <span class="identity-name">{{ store.artistName }}</span>
                <span class="identity-status">
                  <i class="status-dot" :class="statusClass"></i>
                  {{ $t(`common.statusShort.${store.profile?.status || 'open'}`) }}
                </span>
              </div>
            </div>
            <div class="footer-actions">
              <div class="footer-tools">
                <LayoutTools :announcement="announcement" :announcement-unread="announcementUnread" :open-announcement="openAnnouncement" />
              </div>
              <!-- REQ-045 I04：标准/完整模式切换（持久化；带当前模式提示与可读 aria-label） -->
              <button
                type="button" class="mode-toggle-btn"
                :aria-label="$t('workbenchMode.toggleAria', { mode: $t(isStandardMode ? 'workbenchMode.currentStandard' : 'workbenchMode.currentFull') })"
                :title="$t('workbenchMode.toggleHint')"
                @click="toggleMode"
              >
                <el-icon><Switch /></el-icon>
                <span>{{ $t(isStandardMode ? 'workbenchMode.labelStandard' : 'workbenchMode.labelFull') }}</span>
              </button>
              <el-button text size="small" class="logout-btn" @click="logout">
                {{ $t('menu.logout') }}
              </el-button>
            </div>
          </template>
          <!-- R21 折叠态：头像图标化，状态/登出收入 tooltip -->
          <template v-else-if="store.sessionVerified">
            <el-tooltip placement="right" effect="light" :hide-after="200">
              <template #content>
                <div class="identity-tooltip">
                  <strong class="identity-tooltip-name">{{ store.artistName }}</strong>
                  <span class="identity-status">
                    <i class="status-dot" :class="statusClass"></i>
                    {{ $t(`common.statusShort.${store.profile?.status || 'open'}`) }}
                  </span>
                  <el-button text size="small" type="danger" @click="logout">
                    {{ $t('menu.logout') }}
                  </el-button>
                </div>
              </template>
              <router-link class="avatar-link" :inert="!store.subdomain" :to="showcasePath" :aria-label="$t('showcaseNav.mine')" @click="rememberWorkbench">
                <img v-if="avatarUrl" :src="avatarUrl" class="avatar avatar--img avatar--mini" alt="" />
                <div v-else class="avatar avatar--mini avatar--seal"><SealStamp text="绘" :animate="false" /></div>
              </router-link>
            </el-tooltip>
            <div class="collapsed-tools">
              <LayoutTools :announcement="announcement" :announcement-unread="announcementUnread" :open-announcement="openAnnouncement" />
            </div>
          </template>
        </div>
      </el-aside>

      <!-- 主内容区（顶栏 + 内容） -->
      <!-- v0.40 修复：内层 el-container 必须纵向——原生 <header class="topbar"> 不被 EP 识别为 el-header，
          默认 row 方向会导致移动端 topbar 与 main 横排并排（窄窗口布局损坏，2026-08-07 用户截图实锤） -->
      <el-container direction="vertical">
        <!-- 顶栏（仅移动端：标题 + 主题/公告/语言 + 汉堡）：F-09 拆分至 layout/MobileTopbar.vue，
             标记与样式随元素搬入子件，工具 trio 经默认槽注入；isMobile/pageTitle/抽屉显隐仍在本页 -->
        <MobileTopbar v-model="drawerVisible" :is-mobile="isMobile" :page-title="pageTitle">
          <LayoutTools :announcement="announcement" :announcement-unread="announcementUnread" :open-announcement="openAnnouncement" />
        </MobileTopbar>
        <nav v-if="store.sessionVerified" class="showcase-nav" :aria-label="$t('showcaseNav.label')">
          <router-link to="/dashboard" class="workspace-link">{{ $t('showcaseNav.workbench') }}</router-link>
          <router-link v-if="store.subdomain" :to="showcasePath" @click="rememberWorkbench">{{ $t('showcaseNav.mine') }}</router-link>
          <button v-else type="button" :disabled="profileLoading" @click="loadShowcaseProfile">{{ $t('showcaseNav.mine') }}</button>
          <router-link v-if="directoryEnabled" :to="lastList() || '/artists'" @click="rememberWorkbench">{{ $t('showcaseNav.browse') }}</router-link>
          <button v-else-if="directoryState === 'error'" type="button" @click="refresh">{{ $t('showcaseNav.retry') }}</button>
          <button
            v-if="route.path === '/dashboard'" class="tour-help" type="button"
            :title="$t('tour.title')" :aria-label="$t('tour.title')" @click="replayTour"
          >
            <QuestionFilled aria-hidden="true" />
          </button>
        </nav>
        <el-main class="main-content">
          <section
            v-if="sessionVerificationFailed && store.loggedIn && !store.sessionVerified"
            class="session-verification-error"
            role="alert"
            aria-live="assertive"
          >
            <p>{{ t('sessionVerification.failed') }}</p>
            <button
              type="button"
              class="session-verification-retry"
              :aria-label="t('sessionVerification.retry')"
              :disabled="sessionVerificationPending"
              @click="prepareVerifiedSession"
            >
              {{ sessionVerificationPending ? t('sessionVerification.retrying') : t('sessionVerification.retry') }}
            </button>
          </section>
          <!-- v76 W4：主页被平台下架横幅（v-if 判定与页宽下发留本页，标记与样式见 layout/HomeTakedownBanner.vue） -->
          <HomeTakedownBanner
            v-if="store.sessionVerified && store.profile?.home_takedown"
            :takedown="store.profile.home_takedown"
            :page-width-style="pageWidthStyle"
          />
          <!-- 02C: 内容区过渡（导航稳定；keyed div 触发 fade-slide——后台路由切换只动这里） -->
          <transition name="fade-slide" mode="out-in">
            <!-- 页宽归一批：内容容器 = 页宽唯一生效点（三档对齐 + --page-max-w 由 pageWidthStyle 内联下发，
                 各页页级容器不再各自限宽）；container-type: inline-size 同时是页内容器查询上下文 -->
            <div :key="$route.path" class="main-content-inner" :style="pageWidthStyle">
              <slot v-if="store.loggedIn && !suspendingOrders && (store.sessionVerified || preservePage)" :preserve-page="preservePage" />
            </div>
          </transition>
        </el-main>
      </el-container>
    </el-container>

    <!-- R21: 移动端抽屉导航 -->
    <el-drawer v-model="drawerVisible" direction="ltr" size="260px" :show-close="false" class="mobile-drawer">
      <template #header>
        <div class="drawer-header">
          <span class="brand-seal" aria-hidden="true">{{ $t('menu.logoSeal') }}</span>
          <span class="brand-name font-display">{{ $t('menu.logo') }}</span>
        </div>
      </template>
      <nav v-if="store.sessionVerified" class="nav nav--drawer">
        <!-- 工具箱收纳：四分类组展开（纸墨提案 §5.5，drawerMenuGroups）；
             v127⑨：工具分类改三列格（图标在上文字在下），与普通单列菜单拉开层级，不再三十条糊成一列 -->
        <div
          v-for="group in drawerMenuGroups" :key="group.key"
          class="nav-group" :class="{ 'nav-group--tools': group.key.startsWith('tools-') }"
        >
          <div class="nav-title">{{ $t(group.labelKey) }}</div>
          <div v-if="group.key.startsWith('tools-')" class="tool-grid">
            <router-link
              v-for="item in group.items" :key="item.index"
              class="nav-item tool-cell" :class="{ 'nav-item--active': activeMenu === item.index }"
              :to="item.index"
              @click="drawerVisible = false"
            >
              <el-icon><component :is="item.icon" /></el-icon>
              <span class="tool-cell-label">{{ $t(item.labelKey) }}</span>
            </router-link>
          </div>
          <template v-else>
            <router-link
              v-for="item in group.items" :key="item.index"
              class="nav-item" :class="{ 'nav-item--active': activeMenu === item.index }"
              :to="item.index"
              @click="drawerVisible = false"
            >
              <el-badge :value="item.badge" :hidden="!item.badge" :max="99" class="nav-badge">
                <el-icon><component :is="item.icon" /></el-icon>
              </el-badge>
              <span class="nav-label">{{ $t(item.labelKey) }}</span>
            </router-link>
          </template>
        </div>
      </nav>
      <div v-if="store.sessionVerified" class="drawer-footer">
        <div class="identity">
          <router-link class="avatar-link" :inert="!store.subdomain" :to="showcasePath" :aria-label="$t('showcaseNav.mine')" @click="rememberWorkbench">
            <img v-if="avatarUrl" :src="avatarUrl" class="avatar avatar--img" alt="" />
            <div v-else class="avatar avatar--seal"><SealStamp text="绘" :animate="false" /></div>
          </router-link>
          <div class="identity-info">
            <span class="identity-name">{{ store.artistName }}</span>
            <span class="identity-status">
              <i class="status-dot" :class="statusClass"></i>
              {{ $t(`common.statusShort.${store.profile?.status || 'open'}`) }}
            </span>
          </div>
        </div>
        <div class="footer-actions">
          <!-- REQ-045 I04：抽屉内同样提供模式切换（移动端可达） -->
          <button
            type="button" class="mode-toggle-btn"
            :aria-label="$t('workbenchMode.toggleAria', { mode: $t(isStandardMode ? 'workbenchMode.currentStandard' : 'workbenchMode.currentFull') })"
            @click="toggleMode"
          >
            <el-icon><Switch /></el-icon>
            <span>{{ $t(isStandardMode ? 'workbenchMode.labelStandard' : 'workbenchMode.labelFull') }}</span>
          </button>
          <el-button text size="small" class="logout-btn" @click="logout">
            {{ $t('menu.logout') }}
          </el-button>
        </div>
      </div>
    </el-drawer>

    <!-- REQ-043 I4: 平台公告弹窗（F-09 拆分至 layout/AnnouncementDialog.vue；显隐与已读写入仍在本页） -->
    <AnnouncementDialog v-model="announcementOpen" :announcement="announcement" />

    <!-- 818-E: 分步高亮导览浮层——挂在 ArtistLayout 单根内（全会话单挂载即常驻）；
         不能挂 ArtistLayoutRoute 并列根：fragment 会破坏 App.vue 顶层 Transition 致白屏（e8 教训） -->
    <TourOverlay />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { rememberWorkbenchRoute } from '../utils/workbenchContext'
import { lastList } from '../utils/navMemory'
import { useDirectoryCapability } from '../composables/useDirectoryCapability'
import { useArtistStore } from '../stores/artist'
import { pauseArtistRequests } from '../api/modules/session-ownership'
import { useThemeStore } from '../stores/theme'
import { safeGetItem, safeSetItem } from '../utils/storage'
// 818-A: 字号滑块共享 util（与 Preferences 同一映射/应用口径）
import { applyFontSize, readFontSize } from '../utils/fontSize'
// 819-G: 动画速度 + 减少动效共享 util（与 Preferences 同一映射/应用口径）
import { applyAnimSpeed, readAnimSpeed, applyReduceMotion, readReduceMotion } from '../utils/animSpeed'
import { artistApi } from '../api/index'
// REQ-037 批2 A4: 会话强校验 composable（与 AdminLayout 共用单一实现）
import { useSessionGuard } from '../composables/useSessionGuard'
import { Expand, Fold, Management, QuestionFilled, ArrowDown, ArrowUp, Switch } from '@element-plus/icons-vue'
// F-09 巨型文件拆分：三处工具 trio / 移动端顶栏 / 公告弹窗拆为纯展示子件（目录 ./layout/）；
// 公告加载与已读写入、语言切换动作、菜单派生 computed、轮询与生命周期全部仍留在本页。
import LayoutTools from './layout/LayoutTools.vue'
import MobileTopbar from './layout/MobileTopbar.vue'
import AnnouncementDialog from './layout/AnnouncementDialog.vue'
// v76 W4 主页下架横幅（T-08 体量防线：标记与样式随元素搬入，v-if 与页宽下发仍在本页）
import HomeTakedownBanner from './layout/HomeTakedownBanner.vue'
import { trackPageView, BASE_MENU_ITEMS, MENU_GROUPS, type ArtistMenuItem } from './layout/artistMenu'
// 818-E: 新手导览浮层（Teleport 到 body，挂单根内仅为避免 fragment）
import { start as startTour } from '../composables/useTour'
import { trackEvent } from '../utils/track'
import TourOverlay from './artist/tour/TourOverlay.vue'
// 工具箱四分类注册表（纸墨提案 §5.5；单一事实源，ArtistLayout/ToolsHome 共用）
import { TOOLS_MENU_ITEMS, TOOL_BOX_CATEGORIES } from '../constants/toolbox'
// REQ-045 I04：标准/完整工作台模式（持久化，只影响导航可见性与首屏密度）
import { useWorkbenchMode, STANDARD_MODE_MENU_KEEP } from '../composables/useWorkbenchMode'
import type { ToolMenuItem } from '../constants/toolbox'
// F5a 批4: 未传头像画师的头像兜底 = 品牌印章（朱砂「绘」，复用已完成态印章组件）
import SealStamp from './artist/visual/SealStamp.vue'
import type { PlatformAnnouncement, ArtistProfileResult } from '../api/types'

function replayTour() {
  trackEvent('tour_start')
  startTour()
}

const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const store = useArtistStore() as ReturnType<typeof useArtistStore> & {
  /** 模板/脚本统一按完整资料的可选字段读（登录最小画像无这些字段，读取处均有兜底） */
  profile: Partial<ArtistProfileResult> | null
}
const themeStore = useThemeStore()
const { enabled: directoryEnabled, state: directoryState, refresh } = useDirectoryCapability(() => route.path)
const { validateSession } = useSessionGuard()
// REQ-045 I04：标准/完整工作台模式（持久化；只影响导航可见性与首屏密度，不动任何业务数据）
const { isStandardMode, toggleMode } = useWorkbenchMode()
if (store.loggedIn) store.beginSessionVerification()
const sessionVerificationFailed = ref(false)
const sessionVerificationPending = ref(false)
let layoutMounted = false
let verificationAttempt = 0
const preservePage = ref(false)
let resumeRequests: ((sameSession: boolean) => void) | undefined
const suspendingOrders = ref(false)
const showcasePath = computed(() => store.subdomain ? '/artist/' + store.subdomain : route.fullPath)
const loadingRevision = ref<number>()
const profileLoading = computed(() => loadingRevision.value === store.sessionRevision)
async function loadShowcaseProfile() {
  if (!store.loggedIn || !store.sessionVerified || profileLoading.value) return
  const revision = store.sessionRevision
  loadingRevision.value = revision
  try {
    await store.fetchProfile()
  } catch {
    // 留在当前页，允许重试。当前会话的 401 由 HTTP 层统一清理。
  } finally {
    if (loadingRevision.value === revision) loadingRevision.value = undefined
  }
}
function rememberWorkbench() {
  if (store.sessionVerified && store.profile?.id) rememberWorkbenchRoute(route.fullPath, store.profile.id)
}

// ─── v0.38: 后台主题作用域 ───
// 挂/摘已由路由守卫统一管理（router/index.js beforeEach）：进入后台路由提前挂 token，
// 组件懒加载期间不闪白；离开后台摘除。此处仅保留 onMounted 幂等挂载（双保险），
// 不再在卸载时摘除（否则切页间隙会摘掉守卫刚挂的新 token，深色切页闪白）。
onMounted(() => themeStore.enterArtistScope())

// activeMenu：订单详情 /orders/:id 归属「订单管理」高亮（/orders/new 除外）；
// 工具子页 /tools/* 归属「工具箱」把手高亮（纸墨提案 §5.5）
const activeMenu = computed(() => {
  const p = route.path
  if (p.startsWith('/orders/') && p !== '/orders/new') return '/orders'
  if (p.startsWith('/tools/')) return '/tools'
  return p
})
// 埋点事件名表 + trackPageView：纯数据注册表，F-09 拆至 components/layout/artistMenu.ts
// 首次进入后台即发当前页（ArtistLayout 挂载一次，不随子路由重复挂载）
trackPageView(activeMenu.value)
// 路由变化统一收口：/orders/:id 详情进入也按次累计（REQ-033 §4.5 验收 5）
watch(() => route.path, () => {
  trackPageView(activeMenu.value)
})

// #1: 待审核留言数（onMounted 调一次 messages 取 pending 计数）
const pendingMsgCount = ref(0)
// REQ-043 I4: 平台公告（零主动打扰：不弹窗不 banner，仅入口小圆点提示）
const announcement = ref<PlatformAnnouncement | null>(null)
const announcementOpen = ref(false)
const ANNOUNCEMENT_READ_KEY = 'inkglean_announcement_read_at'
const announcementUnread = computed(() => {
  const a = announcement.value
  if (!a?.updatedAt) return false
  const readAt = safeGetItem(ANNOUNCEMENT_READ_KEY)
  return !readAt || readAt < a.updatedAt
})

async function loadAnnouncement() {
  const revision = store.sessionRevision
  try {
    const result = await artistApi.getAnnouncement()
    if (revision === store.sessionRevision && store.sessionVerified && store.loggedIn) announcement.value = result
  } catch {
    /* 失败静默：公告非关键路径 */
  }
}

function openAnnouncement() {
  announcementOpen.value = true
  // 点开即已读：本地记已读时间戳（拍板：本地会话记已读，后端不做已读表）
  if (announcement.value?.updatedAt) {
    safeSetItem(ANNOUNCEMENT_READ_KEY, announcement.value.updatedAt)
  }
}
// I0（REQ-039 拍板）: 待确认订单数（getStats.pendingCount 轻量统计；独立计时器轮询 5 分钟）
const pendingOrderCount = ref(0)
// UI-7: 管理员追加"管理后台"入口
// REQ-016 C: 菜单分组渲染（工作/经营/门面）；工具组收窄为单个工具箱把手（纸墨提案 §5.5）
const menuGroups = computed(() => {
  // 820-L：留言关闭 → 隐藏「留言审核」导航与角标；统计未开（管理员默认关闭）→ 隐藏整个 /stats 导航
  const guestbookOff = store.profile?.guestbook_enabled === 0
  // 0817 报障修复：统计开关默认关，profile 未加载完的窗口期（刷新/直达首载）按「未知=未开」隐藏，
  // 不再先显示后消失；留言默认开，未知时维持显示（两向各自对齐默认值口径）
  const statsOff = store.profile?.statsEnabled !== true
  const items = BASE_MENU_ITEMS.filter(item => {
    if (item.index === '/guestbook' && guestbookOff) return false
    if (item.index === '/stats' && statsOff) return false
    return true
  }).map(item => {
    if (item.hasBadge) return { ...item, badge: pendingMsgCount.value }
    if (item.hasOrderBadge) return { ...item, badge: pendingOrderCount.value }
    return item
  })
  if (store.isAdmin) {
    items.push({ index: '/admin', icon: Management, labelKey: 'menu.admin', group: 'front' })
  }
  const grouped = MENU_GROUPS.map(g => ({
    ...g,
    items: items.filter(item => item.group === g.key)
  })).filter(g => g.items.length > 0) // 空组不渲染标题（工具组暂无项时不显示）
  // REQ-045 I04：标准模式只保留高频核心导航（工作台/排期/订单/记一单/工具），
  // 完整模式原样返回——既有路由与既有测试口径零改动
  if (!isStandardMode.value) return grouped
  return grouped
    .map(g => ({ ...g, items: g.items.filter(i => i.index === '/admin' || STANDARD_MODE_MENU_KEEP.includes(i.index)) }))
    .filter(g => g.items.length > 0)
})

/** 标准模式下被折叠进「更多」区的完整导航项（切回完整模式立即全量可见） */
const foldedMenuGroups = computed(() => {
  if (!isStandardMode.value) return []
  const grouped = MENU_GROUPS.map(g => ({
    ...g,
    items: BASE_MENU_ITEMS.filter(item => item.group === g.key && !STANDARD_MODE_MENU_KEEP.includes(item.index))
  })).filter(g => g.items.length > 0)
  // 系统控制口径与全量菜单一致：留言关闭 / 统计未开不进「更多」
  const guestbookOff = store.profile?.guestbook_enabled === 0
  const statsOff = store.profile?.statsEnabled !== true
  return grouped
    .map(g => ({ ...g, items: g.items.filter(i => !((i.index === '/guestbook' && guestbookOff) || (i.index === '/stats' && statsOff))) }))
    .filter(g => g.items.length > 0)
})

/** 「更多」区展开态（不持久化：刷新回到收起，避免折叠区侵占首屏密度） */
const moreOpen = ref(false)

/** 抽屉导航：工作/经营原样 + 工具箱展开为四分类组 + 门面（分类抽屉，纸墨提案 §5.5） */
const drawerMenuGroups = computed(() => {
  const base = menuGroups.value.filter(g => g.key !== 'tools')
  const catGroups = TOOL_BOX_CATEGORIES.map(cat => ({
    key: `tools-${cat.key}`,
    labelKey: cat.labelKey,
    items: TOOLS_MENU_ITEMS.filter(item => item.cat === cat.key) as Array<ToolMenuItem & { badge?: number }>
  }))
  const frontIdx = base.findIndex(g => g.key === 'front')
  const head = frontIdx === -1 ? base : base.slice(0, frontIdx)
  const front = frontIdx === -1 ? [] : base.slice(frontIdx)
  // 工具箱把手项自身也保留在分类组之前（入口 + 分类格）
  const toolboxHandle = menuGroups.value.find(g => g.key === 'tools')
  const handleGroup = toolboxHandle ? [{ key: 'tools', labelKey: 'menu.groupTools', items: toolboxHandle.items }] : []
  const groups = [...head, ...handleGroup, ...catGroups, ...front]
  // REQ-045 I04：标准模式抽屉同样补上被折叠的完整导航组（key 加前缀避免与保留组撞 v-for key）
  if (!isStandardMode.value) return groups
  return [...groups, ...foldedMenuGroups.value.map(g => ({ ...g, key: `more-${g.key}` }))]
})

/** 顶栏页面标题：当前路由对应菜单项的 labelKey（详情类页面归属父级；工具子页查 TOOLS_MENU_ITEMS） */
const pageTitle = computed(() => {
  const all = BASE_MENU_ITEMS.concat(TOOLS_MENU_ITEMS).concat(
    (store.isAdmin ? [{ index: '/admin', labelKey: 'menu.admin' }] : []) as ArtistMenuItem[]
  )
  const hit = all.find(item => item.index === activeMenu.value)
  // 巡检修复批 C12: /admin* 子路径（如 /admin/artists）无对应菜单项时回退管理后台标题
  if (!hit && activeMenu.value.startsWith('/admin')) return t('menu.admin')
  return hit ? t(hit.labelKey) : ''
})

// R21: 折叠状态管理
const SIDEBAR_KEY = 'sidebar_collapsed'
/** 用户手动折叠偏好（localStorage 持久化，桌面默认展开） */
// G-5: 裸读写换 safe 封装（存储禁用时按默认展开态降级）
const userCollapsed = ref(safeGetItem(SIDEBAR_KEY) === '1')
/** ≤900px 窄屏（自动收起为图标窄条） */
const isNarrow = ref(window.matchMedia('(max-width: 900px)').matches)
/** ≤600px 移动端（侧边栏完全隐藏，汉堡按钮 + 抽屉） */
const isMobile = ref(window.matchMedia('(max-width: 600px)').matches)
const drawerVisible = ref(false)

const mqNarrow = window.matchMedia('(max-width: 900px)')
const mqMobile = window.matchMedia('(max-width: 600px)')
function onNarrowChange(e: MediaQueryListEvent) { isNarrow.value = e.matches }
function onMobileChange(e: MediaQueryListEvent) { isMobile.value = e.matches }

onMounted(() => {
  layoutMounted = true
  mqNarrow.addEventListener('change', onNarrowChange)
  mqMobile.addEventListener('change', onMobileChange)
  applyFontSizeFromStorage()
  applyAnimSpeedFromStorage()
  applyReduceMotionFromStorage()
  void prepareVerifiedSession()
  document.addEventListener('visibilitychange', onVisibilityChange, true)
  window.addEventListener('pageshow', onPageShow)
  window.addEventListener('storage', onSessionChange)
})
function willRestoreWorkbench(id: number) {
  // 冷启动没有内存画像，但列表首请求仍可能使用按账号持久化的筛选偏好。
  if (store.profile?.id === id) return true
  if (route.path === '/orders') return !!safeGetItem('orderlist_filter_memory:' + id)
  return route.path === '/queue' && !!(safeGetItem('queue_view_mode:' + id) || safeGetItem('queue_tl_zoom:' + id))
}

async function prepareVerifiedSession() {
  if (sessionVerificationPending.value || !store.loggedIn || !layoutMounted) return
  const attempt = ++verificationAttempt
  sessionVerificationPending.value = true
  const valid = await validateSession(() => attempt === verificationAttempt && layoutMounted && store.loggedIn, willRestoreWorkbench)
  if (attempt !== verificationAttempt || !layoutMounted) return
  sessionVerificationPending.value = false
  if (!valid || !store.sessionVerified || !store.loggedIn) {
    if (store.loggedIn && !store.sessionVerified) sessionVerificationFailed.value = true
    else sessionVerificationFailed.value = false
    return
  }
  sessionVerificationFailed.value = false
  preservePage.value = false
  loadPagePrefs()
  // 冷启动没有旧工作上下文，可先用核验画像导航。复核过的完整资料无需再请求。
  if (!store.profile || 'qqNumber' in store.profile) void loadShowcaseProfile()
  loadAnnouncement()
  startPendingOrderPolling()
}
onUnmounted(() => {
  layoutMounted = false
  resumeRequests?.(false)
  verificationAttempt++
  mqNarrow.removeEventListener('change', onNarrowChange)
  mqMobile.removeEventListener('change', onMobileChange)
  stopPendingOrderPolling()
  document.removeEventListener('visibilitychange', onVisibilityChange, true)
  window.removeEventListener('pageshow', onPageShow)
  window.removeEventListener('storage', onSessionChange)
})

// ─── I0（REQ-039）: 待确认订单角标轮询 ───
// 数据源选择：artistApi.getStats().pendingCount —— 单请求最轻（orders 列表带 status=pending&pageSize=1
// 也能取 total，但返回整行数据体量更大）；5 分钟一次低频，失败静默（角标非关键路径）
const PENDING_ORDER_POLL_MS = 5 * 60 * 1000
let pendingOrderTimer: ReturnType<typeof setInterval> | null = null

async function refreshPendingOrderCount() {
  if (!store.sessionVerified || !store.loggedIn) return
  const revision = store.sessionRevision
  try {
    const stats = await artistApi.getStats()
    if (revision === store.sessionRevision && store.sessionVerified && store.loggedIn) {
      pendingOrderCount.value = stats?.pendingCount || 0
    }
  } catch { /* 轮询失败静默，下次再试 */ }
}

/** 留言待审角标：与订单角标同款轮询（同频率、同可见性暂停），口径对齐 */
async function refreshPendingMsgCount() {
  if (!store.sessionVerified || !store.loggedIn) return
  const revision = store.sessionRevision
  // 820-L：留言关闭时角标恒 0（导航已隐藏，也不发后台请求）
  if (store.profile?.guestbook_enabled === 0) {
    pendingMsgCount.value = 0
    return
  }
  try {
    // F0182 返工（尾巴批 pr-review-20261123）：全量翻页只为止于计数——服务端 /api/artist/messages
    // 已加可选 status 过滤参数，角标单请求取 total（pageSize=1 只带回 1 行，最小响应面）
    const res = await artistApi.getMessages({ page: 1, pageSize: 1, status: 'pending' })
    if (revision === store.sessionRevision && store.sessionVerified && store.loggedIn) {
      pendingMsgCount.value = res.total ?? 0
    }
  } catch { /* 轮询失败静默，下次再试 */ }
}

function startPendingOrderPolling() {
  if (!store.sessionVerified || !store.loggedIn) return
  stopPendingOrderPolling()
  refreshPendingOrderCount()
  refreshPendingMsgCount()
  pendingOrderTimer = setInterval(() => {
    refreshPendingOrderCount()
    refreshPendingMsgCount()
  }, PENDING_ORDER_POLL_MS)
}

function stopPendingOrderPolling() {
  if (pendingOrderTimer) {
    clearInterval(pendingOrderTimer)
    pendingOrderTimer = null
  }
}

async function onVisibilityChange() {
  if (document.hidden) {
    // 真正离开前台后，旧核验即使在后台完成也不能恢复私有页面。
    verificationAttempt++
    sessionVerificationPending.value = false
  } else if (sessionVerificationPending.value) return
  stopPendingOrderPolling()
  if (!store.loggedIn || suspendingOrders.value) return
  if (store.sessionVerified) {
    preservePage.value = route.path !== '/orders'
    if (!preservePage.value) {
      // 先让订单页取消防抖、保存滚动，再收起上方导航，避免浏览器锚定改变保存的位置。
      const revision = store.sessionRevision
      rememberWorkbench()
      suspendingOrders.value = true
      await nextTick()
      suspendingOrders.value = false
      if (!layoutMounted || store.sessionRevision !== revision) return
    }
    store.beginSessionVerification()
    if (preservePage.value) {
      const revision = store.sessionRevision
      const resume = pauseArtistRequests()
      resumeRequests = valid => resume(valid && store.sessionRevision === revision)
    }
  }
  if (!document.hidden) void prepareVerifiedSession()
}

// 页面补全资料也可能发现身份变化。与前台恢复共用同一轮核验，隐藏时等到再次可见。
watch(() => store.sessionVerified, verified => {
  if (verified) {
    resumeRequests?.(true)
    resumeRequests = undefined
    return
  }
  stopPendingOrderPolling()
  pendingOrderCount.value = pendingMsgCount.value = 0
  announcementOpen.value = false
  announcement.value = null
  if (!document.hidden) void prepareVerifiedSession()
})

function onPageShow(event: PageTransitionEvent) {
  if (event.persisted) void onVisibilityChange()
}

function onSessionChange(event: StorageEvent) {
  if (event.key !== 'artist_session_change' && !(event.key === 'artist_logged_in' && !event.newValue)) return
  // 登录通知与普通重复唤醒不同，通知到达前已生成的响应不能再放行。
  verificationAttempt++
  sessionVerificationPending.value = false
  void onVisibilityChange()
}

// 窗口变宽时自动关闭抽屉
watch(isMobile, (mobile) => { if (!mobile) drawerVisible.value = false })

// 页宽归一批：布局全会话单挂载，路由变化时重拉页宽偏好（Preferences 保存后回首页自然生效，无跨页广播）
watch(() => route.path, () => {
  resumeRequests?.(false)
  resumeRequests = undefined
  preservePage.value = false
  if (store.sessionVerified && store.loggedIn) loadPagePrefs()
})

/** 实际折叠状态：窄屏强制折叠，否则尊重用户偏好 */
const collapsed = computed(() => isNarrow.value || userCollapsed.value)
const asideWidth = computed(() => collapsed.value ? '64px' : '230px')

function toggleCollapse() {
  userCollapsed.value = !userCollapsed.value
  safeSetItem(SIDEBAR_KEY, userCollapsed.value ? '1' : '0')
}

// ─── 身份区 ───
/** 画师上传头像优先显示，未设置时回退品牌印章（SealStamp，F5a 批4） */
const avatarUrl = computed(() => store.profile?.avatar ? `/uploads/${store.profile.avatar}` : '')

// ─── 818-A: 后台字号滑块（Preferences 页写入 localStorage，挂载时应用；刷新/重进后台保持） ───
// 默认 15 也显式设 dataset.fontSize='15'（15≠14 基线，不设会回退旧默认）
function applyFontSizeFromStorage() {
  applyFontSize(readFontSize())
}

// ─── 819-G: 后台动画速度 + 减少动效（Preferences 页写入 localStorage，挂载时应用；
//     刷新/重进后台保持；dataset 选择器锁 html[data-artist-theme]，客户端零影响） ───
function applyAnimSpeedFromStorage() {
  applyAnimSpeed(readAnimSpeed())
}

function applyReduceMotionFromStorage() {
  applyReduceMotion(readReduceMotion())
}

// ─── 自定义首页施工批一（骨架批 D）：页面宽度三档全局生效 ───
// 挂载时拉一次 getDashboardPrefs（失败静默落默认 center + 1350px）；布局为全会话
// 单挂载（ArtistLayoutRoute 嵌套路由），故另 watch 路由变化重拉——Preferences 页保存后
// 用户回首页自然重拉生效，无需跨页广播事件。
const pageAlign = ref<'left' | 'center' | 'full'>('center')
const pageMax = ref(1350)

async function loadPagePrefs() {
  if (!store.sessionVerified || !store.loggedIn) return
  const revision = store.sessionRevision
  try {
    const prefs = await artistApi.getDashboardPrefs()
    if (revision !== store.sessionRevision || !store.sessionVerified || !store.loggedIn) return
    pageAlign.value = prefs.pageAlign
    pageMax.value = prefs.pageMax
  } catch { /* 非关键路径：失败静默落默认 center + 1350px */ }
}

/** 内容容器内联样式：center=限宽居中 / left=限宽靠左 / full=不限宽；
 *  同时下发 --page-max-w 供页级容器消费（max-width 天然不超视口，窄屏免兜底） */
const pageWidthStyle = computed(() => {
  const style: Record<string, string> = { '--page-max-w': `${pageMax.value}px` }
  if (pageAlign.value !== 'full') {
    style.maxWidth = `${pageMax.value}px`
    style.marginLeft = pageAlign.value === 'left' ? '0' : 'auto'
    style.marginRight = 'auto'
  }
  return style
})


const statusClass = computed(() => {
  const s = store.profile?.status || 'open'
  // A6: hidden（已隐藏）≈ 离线，用灰点，不再误显示绿灯
  return ({ open: 'dot-success', full: 'dot-warning', break: 'dot-danger', hidden: 'dot-hidden' } as Record<string, string>)[s] || 'dot-success'
})

async function logout() {
  if (await store.logout()) await router.push('/login')
}

// ─── G-1（P2-8）: 后台会话强校验（REQ-037 批2 A4: 逻辑收敛进 useSessionGuard，AdminLayout 同款复用） ───
</script>

<style scoped>
/* ═══ 骨架（token 全部走 artist-tokens.css，旧变量名不再出现——派工 §二.3） ═══ */
.artist-layout {
  background: var(--paper);
  color: var(--ink);
  font-family: var(--f-b);
  font-size: 13.5px;
  min-height: 100vh;
}

/* ─── 侧边栏（REQ §三.1：宣纸=纸色 / 墨黑=松烟，随主题变量自动切换） ─── */
.sidebar {
  background: var(--sb-bg);
  border-right: 1px solid var(--sb-border);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  /* K1（波2，灰沼教训）：侧栏底色/边框随主题即时切换，不插值；仅折叠宽度保留微交互过渡 */
  transition: width var(--dur-mid) var(--ease-out);
}

/* 品牌区：朱砂印章「绘」 */
.brand {
  display: flex; align-items: center; gap: 11px;
  padding: 20px 16px 16px;
}
.brand--collapsed {
  flex-direction: column; gap: 8px;
  padding: 16px 8px;
}
.brand-seal {
  width: 35px; height: 35px;
  background: var(--zs);
  color: #fff;
  font-family: var(--f-d);
  display: grid; place-items: center;
  font-size: calc(var(--font-scale, 1) * 19px);
  border-radius: 8px;
  transform: rotate(-4deg);
  box-shadow: 2px 2px 0 var(--sb-seal-shadow);
  flex: none;
  /* F5a 批4: hover 微效收紧到 150ms 纪律，hover 时印章加深（可点 logo 感） */
  transition: transform var(--dur-fast) cubic-bezier(.3, 1.5, .4, 1), background-color var(--dur-fast);
}
.brand:hover .brand-seal { transform: rotate(4deg) scale(1.06); background-color: var(--zs-d); }
.brand-text { display: flex; flex-direction: column; min-width: 0; }
.brand-name {
  font-size: calc(var(--font-scale, 1) * 19px); line-height: 1.2;
  color: var(--sb-text-on);
  letter-spacing: .08em;
}
.brand-sub {
  font-size: calc(var(--font-scale, 1) * 9px);
  color: var(--sb-text-dim);
  letter-spacing: .2em;
}
/* R21: 折叠按钮 */
.collapse-btn {
  display: inline-flex; align-items: center; justify-content: center;
  width: 26px; height: 26px;
  border: none; border-radius: 6px;
  background: transparent; color: var(--sb-text-dim);
  cursor: pointer; flex-shrink: 0;
  margin-left: auto;
  transition: background-color var(--dur-fast), color var(--dur-fast);
}
.collapse-btn:hover { background: var(--sb-hover); color: var(--sb-text-on); }
.sidebar--collapsed .collapse-btn { margin-left: 0; }

/* ─── 导航三组（激活态花青软底 + 左侧 3px 竖条） ─── */
.nav { flex: 1; overflow-y: auto; overflow-x: hidden; padding: 4px 12px; }
.nav--collapsed { padding: 4px 10px; }
.nav-group { margin-bottom: 14px; }
.nav-title {
  font-size: 10.5px;
  color: var(--sb-text-dim);
  letter-spacing: .16em;
  padding: 0 10px;
  margin-bottom: 5px;
}
.nav-item {
  display: flex; align-items: center; gap: 10px;
  padding: 8px 10px;
  border-radius: var(--r-m);
  font-size: calc(var(--font-scale, 1) * 13px);
  color: var(--sb-text);
  cursor: pointer;
  position: relative;
  user-select: none;
  transition: color var(--dur-fast), background-color var(--dur-fast);
}
.nav-item:hover { color: var(--sb-text-on); background: var(--sb-hover); }

/* ─── REQ-045 I04：标准模式「更多」折叠区 + 底部模式切换按钮 ─── */
.nav-more { padding: 0 12px 6px; }
.nav-more-toggle {
  display: flex; align-items: center; gap: 8px;
  width: 100%;
  min-height: 44px; /* 触控目标 ≥44px */
  padding: 8px 10px;
  border: 1px dashed var(--sb-hover);
  border-radius: var(--r-m);
  background: transparent;
  color: var(--sb-text-dim);
  font-size: calc(var(--font-scale, 1) * 13px);
  cursor: pointer;
}
.nav-more-toggle:hover { color: var(--sb-text-on); background: var(--sb-hover); }
.nav-more-groups { padding-top: 8px; }
.mode-toggle-btn {
  display: inline-flex; align-items: center; gap: 6px;
  min-height: 44px;
  padding: 6px 10px;
  border: 1px solid var(--sb-hover);
  border-radius: var(--r-m);
  background: transparent;
  color: var(--sb-text);
  font-size: calc(var(--font-scale, 1) * 13px);
  font-family: inherit;
  cursor: pointer;
}
.mode-toggle-btn:hover { color: var(--sb-text-on); background: var(--sb-hover); }
.nav-item--active {
  color: var(--sb-active-text);
  background: var(--sb-active-bg);
  font-weight: 600;
}
.nav-item--active::before {
  content: '';
  position: absolute;
  left: -12px; top: 7px; bottom: 7px;
  width: 3px;
  background: var(--hq);
  border-radius: 0 2px 2px 0;
  /* 点名2: 激活竖条自上而下滑入（transform-origin top, .25s ease-out） */
  transform-origin: top;
  animation: nav-bar-in var(--dur-mid) ease-out;
}
@keyframes nav-bar-in {
  from { transform: scaleY(0); }
  to { transform: scaleY(1); }
}
.nav--collapsed .nav-item { justify-content: center; padding: 9px 0; }
.nav--collapsed .nav-item--active::before { left: -10px; }
/* v127⑨：抽屉内工具分类三列格——图标在上文字在下，单列长队改短队，分组层级清晰 */
.tool-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; }
.tool-cell {
  flex-direction: column; gap: 4px;
  padding: 8px 4px;
  text-align: center;
}
.tool-cell .el-icon { font-size: calc(var(--font-scale, 1) * 18px); }
.tool-cell-label {
  white-space: normal; line-height: 1.25;
  font-size: calc(var(--font-scale, 1) * 12px);
}
.nav-group--tools { margin-bottom: 12px; }
.nav-item .el-icon { font-size: calc(var(--font-scale, 1) * 16px); flex: none; }
.nav-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* #1: 留言角标（朱砂底白字胶囊——EP badge 主色已覆写为花青，此处显式朱砂：角标=警示语义） */
.nav-badge :deep(.el-badge__content) {
  background: var(--zs);
  border: none;
}

/* ─── 底部身份区 ─── */
.sidebar-footer {
  padding: 12px 16px;
  border-top: 1px solid var(--sb-border);
  display: flex; flex-direction: column; gap: 10px;
}
.sidebar-footer--collapsed { align-items: center; padding: 12px 8px; }
.identity { display: flex; align-items: center; gap: 10px; }
.avatar {
  width: 32px; height: 32px;
  border-radius: 9px;
  display: grid; place-items: center;
  background: var(--hq);
  color: #fff;
  font-family: var(--f-d);
  font-size: calc(var(--font-scale, 1) * 15px);
  flex-shrink: 0;
}
.avatar--mini { cursor: pointer; transition: box-shadow var(--dur-fast); }
.avatar--mini:hover { box-shadow: var(--sh-1); }
.avatar--img { object-fit: cover; }
/* F5a 批4: 未传头像兜底 = 品牌印章（SealStamp 默认 44px 过大，包一层适配 32px 头像格） */
.avatar--seal { background: transparent; padding: 0; overflow: hidden; }
.avatar--seal :deep(.v-seal.v-seal) {
  min-width: 32px; width: 32px; height: 32px;
  padding: 0;
  font-size: calc(var(--font-scale, 1) * 15px);
  border-radius: 9px;
  transform: rotate(-4deg);
}
.identity-tooltip { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; }
.identity-tooltip-name { font-size: calc(var(--font-scale, 1) * 13px); }
.identity-info { display: flex; flex-direction: column; min-width: 0; }
.identity-name {
  font-size: 12.5px; font-weight: 600;
  color: var(--sb-text-on);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.identity-status {
  font-size: 10.5px;
  color: var(--sb-text-dim);
  display: flex; align-items: center; gap: 4px;
}
.status-dot { display: inline-block; width: 6px; height: 6px; border-radius: 50%; }
.dot-success { background: var(--sl); }
.dot-warning { background: var(--th); }
.dot-danger { background: var(--zs); }
/* A6: 隐藏≈离线：灰点（侧栏 dim 灰，与 identity-status 文字同色系） */
.dot-hidden { background: var(--sb-text-dim); }
.footer-actions { display: flex; align-items: center; justify-content: space-between; }
.logout-btn { color: var(--sb-text-dim); font-size: calc(var(--font-scale, 1) * 12px); transition: color var(--dur-fast), background-color var(--dur-fast); }
.logout-btn:hover { color: var(--sb-text-on); }

.avatar-link {
  display: grid;
  place-items: center;
  min-width: 44px;
  min-height: 44px;
  text-decoration: none;
}
.showcase-nav {
  position: sticky;
  top: 0;
  z-index: 40;
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 4px;
  padding: 4px 8px;
  background: var(--sb-bg);
  border-bottom: 1px solid var(--sb-border);
}
.showcase-nav a, .showcase-nav button {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 0 12px;
  color: var(--ink);
  background: transparent;
  font: inherit;
  text-decoration: none;
  border: 0;
  border-radius: var(--r-paper);
  cursor: pointer;
}
.showcase-nav .tour-help { min-width: 44px; justify-content: center; }
.tour-help svg { width: 1.25em; height: 1.25em; }
.showcase-nav .workspace-link, .showcase-nav a:hover, .showcase-nav button:hover {
  background: var(--hq-t);
  font-weight: 600;
}
@media (max-width: 600px) {
  .showcase-nav { top: 54px; }
  .showcase-nav a, .showcase-nav button { padding: 0 8px; }
}

/* ─── 主内容区 ─── */
.main-content {
  background: var(--paper);
  padding: 24px 28px;
  /* K1（波2，灰沼教训）：主内容区底色随主题即时切换，不插值 */
}
.session-verification-error {
  max-width: 680px;
  margin: 0 auto 20px;
  padding: 16px 20px;
  border: 1px solid var(--sb-border);
  border-left: 3px solid var(--zs);
  border-radius: var(--r-paper);
  background: var(--hq-t);
  color: var(--ink);
}
.session-verification-error p { margin: 0 0 12px; line-height: 1.6; }
.session-verification-retry {
  min-height: 44px;
  padding: 0 16px;
  border: 1px solid var(--sb-border);
  border-radius: var(--r-paper);
  background: var(--paper);
  color: var(--ink);
  font: inherit;
  cursor: pointer;
}
.session-verification-retry:disabled { cursor: wait; opacity: .7; }
/* ─── 页宽归一批：内容容器页宽口径 + 容器查询上下文 ───
   max-width/margin 由 pageWidthStyle 内联下发（三档对齐）；
   container-type: inline-size 使页内多列断点（如 OrderDetail 双列）改认容器宽，
   防「窗口宽而页窄时双列发挤」。项目目标浏览器（现代 Chromium/Safari/Firefox）
   均支持 container queries，无需 fallback；≤960px 既有响应式断点保持不动。
   注：不设 width:100%——宽度 auto 时内联 margin auto 才能在限宽档居中/靠左生效。 */
.main-content-inner {
  /* 822 布局重做：命名 page，供页级断点指名查询（无名 @container 匹配不受影响，既有页面零变动） */
  container-name: page;
  container-type: inline-size;
}
@media (max-width: 600px) {
  .main-content { padding: 16px 14px; }
}

/* ─── R21: 移动端抽屉 ─── */
.mobile-drawer :deep(.el-drawer__body) {
  display: flex; flex-direction: column;
  padding: 0;
  background: var(--sb-bg);
}
.drawer-header { display: flex; align-items: center; gap: 10px; }
.nav--drawer { flex: 1; }
.drawer-footer {
  padding: 16px;
  border-top: 1px solid var(--sb-border);
  display: flex; flex-direction: column; gap: 10px;
}

/* ─── topbar 压缩批：侧边栏底部主题/语言（展开/折叠两态） ─── */
.footer-tools { display: flex; align-items: center; gap: 8px; }
.collapsed-tools { display: flex; flex-direction: column; align-items: center; gap: 8px; margin-top: 10px; }
/* ─── 克制动效批（2026-08-07 用户反馈批：按钮按压 ≤0.2s ease-out；
     注：波2 K1 已移除 html[data-artist-theme] .artist-scope * 全局主题切换过渡
     （0.35s 颜色插值，灰沼教训），此处 .artist-scope 前缀保留仅作 scoped 覆盖约定） ─── */
.artist-scope .collapse-btn { transition: background-color var(--dur-fast), color var(--dur-fast), transform var(--dur-fast) ease-out; }
.artist-scope .collapse-btn:active { transform: scale(0.98); }
.artist-scope .nav-item { transition: color var(--dur-fast), background-color var(--dur-mid) ease-out, transform var(--dur-fast) ease-out; }
.artist-scope .nav-item:active { transform: scale(0.98); }
.artist-scope .logout-btn { transition: color var(--dur-fast), background-color var(--dur-fast), transform var(--dur-fast) ease-out; }
.artist-scope .logout-btn:active { transform: scale(0.98); }
/* 移动端抽屉进场：淡入 + 轻微上移（0.18s ease-out，替代 EP 默认侧滑，禁弹跳旋转） */
.artist-scope .mobile-drawer :deep(.el-drawer-fade-enter-active),
.artist-scope .mobile-drawer :deep(.el-drawer-fade-leave-active) { transition: opacity 0.18s ease-out, transform 0.18s ease-out; }
.artist-scope .mobile-drawer :deep(.el-drawer-fade-enter-from) { opacity: 0; }
.artist-scope .mobile-drawer :deep(.el-drawer-fade-leave-to) { opacity: 0; }
/* drawer 本体：淡入 + 轻微上移（替代 EP 左侧全滑入；禁弹跳旋转） */
.artist-scope .mobile-drawer :deep(.el-drawer-fade-enter-from .ltr),
.artist-scope .mobile-drawer :deep(.el-drawer-fade-leave-to .ltr) { transform: translateY(8px); }

/* ─── REQ-037 批4a A2: 原生 <a> 重置——router-link 渲染为 <a>, 消除默认蓝字下划线 ─── */
a.nav-item { text-decoration: none; color: inherit; }
</style>
