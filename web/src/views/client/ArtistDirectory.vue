<template>
  <div class="portal-scope artists-page" :class="{ 'is-peeking': !!peekArtist }">
    <!-- 统一吸顶毛玻璃页头（与 /for-artists 和主页三页导航体验完全贯通） -->
    <header class="dir-top">
      <div class="dir-top-in">
        <RouterLink class="dir-brand" to="/">
          {{ $t('forArtists.brandName') }}<em>{{ $t('forArtists.brandSub') }}</em>
        </RouterLink>
        <nav class="dir-nav" :aria-label="$t('artists.navLabel')">
          <RouterLink class="dir-nav-link dir-home" to="/">{{ $t('forArtists.navHome') }}</RouterLink>
          <template v-if="viewer">
            <RouterLink class="dir-nav-link" :to="workbench">{{ $t('showcaseNav.workbench') }}</RouterLink>
            <RouterLink class="dir-nav-link" :to="'/artist/' + viewer.subdomain">{{ $t('showcaseNav.mine') }}</RouterLink>
          </template>
          <template v-else>
            <RouterLink class="dir-nav-link" to="/for-artists">{{ $t('portal.floatNav.forArtists') }}</RouterLink>
            <RouterLink class="dir-nav-link dir-nav-login" to="/login">{{ $t('forArtists.navLogin') }}</RouterLink>
          </template>
          <span v-if="enabled" class="dir-nav-link is-current" aria-current="page">{{ $t('showcaseNav.browse') }}</span>
          <ClientFloatingActions docked />
        </nav>
      </div>
    </header>

    <div v-if="state === 'disabled'" class="artists-inner">
      <h1 class="dir-title">{{ $t('showcaseNav.disabled') }}</h1>
      <RouterLink class="dir-nav-link" to="/">{{ $t('forArtists.navHome') }}</RouterLink>
    </div>
    <div v-else-if="state === 'error'" class="artists-inner">
      <LandingStatePanel variant="error" :title="$t('artists.loadFailed')" :description="$t('artists.loadFailedDesc')" @retry="refresh" />
    </div>
    <div v-else-if="!enabled" class="artists-inner" role="status" :aria-label="$t('artists.loading')">
      <div class="dir-grid">
        <div v-for="i in SKELETON_COUNT" :key="i" class="dir-skeleton" aria-hidden="true"></div>
      </div>
    </div>
    <div v-else class="artists-inner">
      <header class="dir-head">
        <nav class="dir-crumbs" :aria-label="$t('artists.breadcrumbLabel')">
          <RouterLink to="/" class="dir-crumb-link">{{ $t('artists.crumbHome') }}</RouterLink>
          <span class="dir-crumb-sep" aria-hidden="true">/</span>
          <span class="dir-crumb-current" aria-current="page">{{ $t('artists.crumbCurrent') }}</span>
        </nav>
        <h1 class="dir-title">{{ $t('artists.title') }}</h1>
        <!-- 已拍板：不分类。筛选维度只有画师自述状态，这句说明要明写，别让访客到处找分类入口 -->
        <p class="dir-lead">{{ $t('artists.lead') }}</p>
      </header>

      <ArtistDirectoryToolbar
        v-model="searchInput"
        :chips="chips"
        @apply="applySearch"
        @clear="applySearch('')"
        @select-status="setStatus"
      />

      <!-- 读屏进度播报（骨架本身 aria-hidden，语义靠这条） -->
      <p class="sr-only" role="status">{{ loading ? $t('artists.loading') : '' }}</p>

      <div v-if="loading" class="dir-grid">
        <div v-for="i in SKELETON_COUNT" :key="i" class="dir-skeleton" aria-hidden="true">
          <div class="sk-line sk-avatar"></div>
          <div class="sk-line sk-name"></div>
          <div class="sk-line sk-bio"></div>
        </div>
      </div>

      <!-- 失败态：独立成块（危险色 + 警示图标 + 再试一次）。与下方空态的文案/图标/操作三处都不同 -->
      <LandingStatePanel
        v-else-if="loadError"
        variant="error"
        :title="$t('artists.loadFailed')"
        :description="errorDetail || $t('artists.loadFailedDesc')"
        @retry="reload"
      />

      <!-- 空态：搜不到给「清除搜索与筛选」，一位画师都没有给一句说明；二者都不给「重试」（空不是错） -->
      <div v-else-if="filtered.length === 0" class="dir-empty">
        <LandingStatePanel
          variant="empty"
          :title="hasFilter ? $t('artists.emptyFilteredTitle') : $t('artists.emptyTitle')"
          :description="hasFilter ? $t('artists.emptyFilteredDesc') : $t('artists.emptyDesc')"
        />
        <button v-if="hasFilter" type="button" class="dir-clear-btn" @click="clearAll">
          {{ $t('artists.clearFilters') }}
        </button>
      </div>

      <template v-else>
        <p class="dir-count" aria-live="polite">{{ countText }}</p>
        <!-- 筛选防抽搐（2026-12-08）：离场卡在 before-leave 钉成绝对定位（原地淡出、不占位），
             其余卡同帧走 FLIP move 滑到新格；网格 auto-fill 保证列宽与卡数无关 -->
        <TransitionGroup tag="ul" name="dir-card" class="dir-grid dir-grid--list" @before-leave="pinLeaving">
          <li v-for="(a, i) in filtered" :key="a.id" :style="{ '--card-i': Math.min(i, 8) }">
            <ArtistDirectoryCard :artist="a" @peek="openPeek" @go="goArtist" />
          </li>
        </TransitionGroup>
      </template>
    </div>

    <Transition name="peek-drawer">
      <ArtistPeekPanel
        v-if="peekArtist"
        :artist="peekArtist"
        :artworks="peekArtworks"
        @close="closePeek"
        @go="goArtist"
      />
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUpdate, onMounted, onUnmounted, ref, watch } from 'vue'
import { usePublicViewer } from '../../composables/usePublicViewer'
import { useDirectoryCapability } from '../../composables/useDirectoryCapability'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import { artistPublicApi } from '../../api/index'
import type { ArtistListItem } from '../../api/types'
import ClientFloatingActions from '../../components/client/ClientFloatingActions.vue'
import LandingStatePanel from '../../components/client/LandingStatePanel.vue'
import ArtistDirectoryToolbar from '../../components/client/ArtistDirectoryToolbar.vue'
import ArtistDirectoryCard from '../../components/client/ArtistDirectoryCard.vue'
import ArtistPeekPanel from '../../components/client/ArtistPeekPanel.vue'
import type { DirectoryFilter, StatusChip } from '../../components/client/artist-directory.types'
import { ARTIST_DIRECTORY_PATH, consumeListScroll, rememberLeave, rememberList, rememberListScroll } from '../../utils/navMemory'
import { readArtistListCache, writeArtistListCache, clearArtistListCache } from '../../utils/artist-list-cache'

const PEEK_PREFIX = '#peek='
const SKELETON_COUNT = 6

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const { viewer, workbench } = usePublicViewer()
const { enabled, state, refresh } = useDirectoryCapability()

const artists = ref<ArtistListItem[]>([])
const loading = ref(true)
const loadError = ref(false)
const errorDetail = ref('')

/**
 * 本页「自己的」列表地址快照（含 ?q=&status=）。
 * 必须声明在下面的 immediate watcher 之前：那个 watcher 在 setup 期就会跑一次，
 * 而它要读这个变量（VAR 提前访问会撞暂时性死区，实测表现为记住的地址全丢）。
 * 也必须留快照而不是卸载时再算：卸载时 route 已切到画师页，再算出来的是别人的地址。
 */
let listKey = ''

/** 输入框镜像：回车即写 URL；防抖与输入法 composition 由工具栏承担（300ms） */
const searchInput = ref<string>(readQueryQ())

/** 预览：单一事实源是 route.hash，组件状态只是它的投影（见 syncPeekFromHash） */
const peekSlug = ref<string | null>(null)
const peekArtworks = ref<Array<{ id: number; image_path: string }>>([])
/** 当前 #peek 历史条目是否由本组件压入（决定关闭时 back 还是 replace） */
let peekPushed = false

/** 手改/旧链接里的 status=hidden 之类一律按「全部」——hidden 不进列表这条不能被 URL 绕过 */
const status = computed<DirectoryFilter>(() => {
  const v = typeof route.query.status === 'string' ? route.query.status : ''
  return v === 'open' || v === 'full' || v === 'break' ? v : 'all'
})

const query = computed<string>(() => (typeof route.query.q === 'string' ? route.query.q : ''))

/** hidden 不进列表（后端已滤；前端再兜一层，防接口口径将来被改） */
const visible = computed(() => artists.value.filter((a) => a.status !== 'hidden'))

const hasFilter = computed(() => !!query.value.trim() || status.value !== 'all')

const filtered = computed<ArtistListItem[]>(() => {
  const q = query.value.trim().toLowerCase()
  const st = status.value
  return visible.value.filter((a) => {
    if (st !== 'all' && a.status !== st) return false
    if (!q) return true
    // 搜索口径（已拍板）：画师名 + bio 关键词（subdomain 可搜：分享链接里常带它）
    return (
      (a.name?.toLowerCase() ?? '').includes(q) ||
      (a.bio?.toLowerCase() ?? '').includes(q) ||
      (a.subdomain?.toLowerCase() ?? '').includes(q)
    )
  })
})

const counts = computed(() => {
  const base = visible.value
  return {
    all: base.length,
    open: base.filter((a) => a.status === 'open').length,
    full: base.filter((a) => a.status === 'full').length,
    break: base.filter((a) => a.status === 'break').length
  }
})

/** chip 文案复用 common.status.*：与画师主页/后台同一套译名，不另起口径 */
const chips = computed<StatusChip[]>(() => [
  { id: 'all', label: t('artists.filterAll'), n: counts.value.all, active: status.value === 'all' },
  { id: 'open', label: t('common.status.open'), n: counts.value.open, active: status.value === 'open' },
  { id: 'full', label: t('common.status.full'), n: counts.value.full, active: status.value === 'full' },
  { id: 'break', label: t('common.status.break'), n: counts.value.break, active: status.value === 'break' }
])

const countText = computed(() => {
  const q = query.value.trim()
  return q
    ? t('artists.resultFor', { q, n: filtered.value.length })
    : t('artists.resultTotal', { n: filtered.value.length })
})

const peekArtist = computed(() =>
  enabled.value && peekSlug.value ? visible.value.find((a) => a.subdomain === peekSlug.value) ?? null : null
)

function readQueryQ(): string {
  const raw = route.query.q
  return typeof raw === 'string' ? raw : ''
}

/**
 * 列表自身的地址（含合法预览）：navMemory 与滚动还原都以它为键。
 * 注意：必须在「本页路由仍是列表」时求值并留存——组件卸载时 route 已切到目标页，
 * 那一刻再求值会拿到 /artist/xxx，写进去的滚动位置就永远命中不了（实测踩到过）。
 */
function listUrl(): string {
  const q = query.value.trim()
  const st = status.value
  const sp = new URLSearchParams()
  if (q) sp.set('q', q)
  if (st !== 'all') sp.set('status', st)
  const s = sp.toString()
  const hash = /^#peek=[a-z0-9]{2,20}$/i.test(route.hash) ? route.hash : ''
  return ARTIST_DIRECTORY_PATH + (s ? '?' + s : '') + hash
}

/** 刷新快照（只在仍处于本页时调用：mounted / query 变化） */
function refreshListKey(): void {
  listKey = listUrl()
}

/**
 * 写 URL。搜索/筛选一律 replace：敲字与点 chip 不该在历史里堆一串条目，
 * 「后退」要回到上一个页面，而不是重放每一次字符。
 */
function syncUrl(q: string, st: DirectoryFilter): void {
  const next: Record<string, string> = {}
  const trimmed = q.trim()
  if (trimmed) next.q = trimmed
  if (st !== 'all') next.status = st
  void router
    .replace({ path: ARTIST_DIRECTORY_PATH, query: next })
    .catch(() => { /* 同址重复导航抛 NAVIGATION_DUPLICATED，忽略 */ })
}

function applySearch(q: string): void {
  syncUrl(q, status.value)
}

function setStatus(next: DirectoryFilter): void {
  syncUrl(searchInput.value, next)
}

function clearAll(): void {
  searchInput.value = ''
  syncUrl('', 'all')
}

// URL 变化（后退/前进/直接改地址）→ 输入框跟着还原；正在打字的人不打断
watch(query, (q) => {
  const active = document.activeElement as HTMLElement | null
  if (active?.id === 'artist-directory-search') return
  if (q !== searchInput.value) searchInput.value = q
})

// 列表地址记忆：URL 一变就记（画师主页的「返回」用它兜底）
watch(
  () => [enabled.value, route.path, route.query.q, route.query.status, route.hash],
  () => {
    // 只在仍停在本页时刷新：切到画师页时路由已变，此时求值会把别人的地址记进列表槽
    if (!enabled.value || route.path !== ARTIST_DIRECTORY_PATH) return
    refreshListKey()
    rememberList(listKey)
  },
  { immediate: true }
)

// ─── 预览 ⇄ 历史记录 ───

/** 安全解码：route.hash 在「地址栏冷启动」时已解码、在「对象式 push」时是原样的，
 *  再 decode 一次遇到裸 '%' 会抛 URIError，所以按需且可失败地解。 */
function safeDecodeHash(raw: string): string {
  if (!raw) return ''
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

function syncPeekFromHash(): void {
  // 以 route.hash 为事实源（不用 window.location.hash）：vue-router 解析过的值在两种
  // 进入方式（路由跳转 / 冷启动带 hash）下都一致，且返回/前进都会触发 route.hash 的 watch。
  const h = safeDecodeHash(route.hash || '')
  if (/^#peek=[a-z0-9]{2,20}$/i.test(h)) {
    const nextSlug = h.slice(PEEK_PREFIX.length) || null
    const changed = nextSlug !== peekSlug.value
    peekSlug.value = nextSlug
    if (nextSlug && changed) {
      peekArtworks.value = []
      void loadPeekArtworks(nextSlug)
    }
  } else {
    // 回到没有 hash 的条目：预览关掉，peekPushed 也复位，
    // 否则下一次「关闭」会误以为还有自己压的那条，多退一步
    peekSlug.value = null
    peekArtworks.value = []
    peekPushed = false
  }
}

function directoryQuery() {
  const result: Record<string, string> = {}
  if (query.value.trim()) result.q = query.value.trim()
  if (status.value !== 'all') result.status = status.value
  return result
}

function openPeek(a: ArtistListItem): void {
  peekSlug.value = a.subdomain
  peekArtworks.value = []
  peekPushed = true
  /*
   * 打开预览 = 压一条历史记录（手机按「返回」关预览，而不是离开页面）。
   * 走 router.push({ hash }) 而不是裸 window.history.pushState，原因（实测 vue-router 4.6.5
   * dist/vue-router.mjs:1414-1428）：裸 pushState 不会更新 router.currentRoute，
   * 于是返回时 pop 到的目标地址与 currentRoute 完全相同 → 判 NAVIGATION_DUPLICATED，
   * 而 pop + DUPLICATED 分支会再 go(-1) 一次，一次返回直接跳出列表页。
   * 走路由则 currentRoute.hash 同步推进，返回即关预览。push（不是 replace）语义一致。
   */
  // 显式带齐 path/query/hash：只传 hash 依赖 resolve 继承当前 query，行为随小版本而变，写死更稳
  void router
    .push({ path: ARTIST_DIRECTORY_PATH, query: directoryQuery(), hash: PEEK_PREFIX + a.subdomain })
    .catch(() => { /* 同址重复，忽略 */ })
  void loadPeekArtworks(a.subdomain)
}

let peekRequest = 0
async function loadPeekArtworks(subdomain: string): Promise<void> {
  const current = ++peekRequest
  try {
    const gallery = await artistPublicApi.getPublicGallery(subdomain)
    // 用户可能已切到别的画师或关掉预览：只回填仍然匹配的那次
    if (current === peekRequest && enabled.value && peekSlug.value === subdomain) {
      peekArtworks.value = (gallery.artworks || [])
        .slice(0, 3)
        .map((w) => ({ id: w.id, image_path: w.image_path }))
    }
  } catch {
    // 画廊端点失败不影响预览本体（仅当仍停留在同一画师时才清空，避免慢失败覆盖新画师作品）
    if (current === peekRequest && enabled.value && peekSlug.value === subdomain) {
      peekArtworks.value = []
    }
  }
}

function closePeek(): void {
  if (peekPushed) {
    // 自己压的那条自己退掉：popstate 回来时 syncPeekFromHash 清状态
    peekPushed = false
    router.back()
    return
  }
  // 直接带 #peek= 打开（刷新/分享进来）没有可退的历史：replace 掉 hash，
  // 不能用 push——那会让「关闭」本身变成一条新历史，用户再按返回又会把预览打开
  peekSlug.value = null
  if ((route.hash || '').startsWith(PEEK_PREFIX)) {
    void router
      .replace({ path: ARTIST_DIRECTORY_PATH, query: directoryQuery() })
      .catch(() => { /* 同址重复，忽略 */ })
  }
}

/**
 * 离场卡钉位：在它脱离网格流之前，把当前几何（相对 ul）写成内联绝对定位。
 * 不钉的话离场卡会继续占格 ~0.2s，然后剩余卡一次性跳位 + 列宽突变 = 「框体抽搐」（实测帧轨迹见批次留痕）。
 */
function pinLeaving(el: Element): void {
  const li = el as HTMLElement
  // 必须用 patch 前的快照：多张卡同批离场时 before-leave 逐张调用，先钉的那张一脱离网格流，
  // 后面的卡已经重排挪位，现场读 offsetLeft 会钉错格（实测第二张错位 63px）
  const g = cardGeom.get(li) ?? { left: li.offsetLeft, top: li.offsetTop, width: li.offsetWidth, height: li.offsetHeight }
  li.style.left = g.left + 'px'
  li.style.top = g.top + 'px'
  li.style.width = g.width + 'px'
  li.style.height = g.height + 'px'
  li.style.position = 'absolute'
}

/** patch 前给每张在场卡拍几何快照（只在列表态存在时有活干，代价是一次批量读布局） */
const cardGeom = new WeakMap<HTMLElement, { left: number; top: number; width: number; height: number }>()
onBeforeUpdate(() => {
  const ul = document.querySelector<HTMLElement>('.dir-grid--list')
  if (!ul) return
  // 用 rect 取小数精度：offset* 取整后与真实格位差 <1px，TransitionGroup 会把它当「移动过」再叠一层 move
  const base = ul.getBoundingClientRect()
  ul.querySelectorAll<HTMLElement>(':scope > li').forEach((li) => {
    const r = li.getBoundingClientRect()
    cardGeom.set(li, { left: r.left - base.left, top: r.top - base.top, width: r.width, height: r.height })
  })
})

function goArtist(subdomain: string, workId?: number): void {
  if (!enabled.value) return
  if (typeof subdomain !== 'string' || !/^[a-z0-9]{2,20}$/i.test(subdomain)) return
  rememberLeave(subdomain)
  peekPushed = false
  const work = workId && Number.isSafeInteger(workId) && workId > 0 ? '?work=' + workId : ''
  void router.push(`/artist/${subdomain}${work}`)
}

// ─── 滚动位置：离开时记，回来时按列表 URL 命中后恢复 ───

let lastScrollY = 0
/** #145-26: 组件已卸载——晚到的异步回调（load 后的 restoreScroll）据此跳过 */
let disposed = false

function onScroll(): void {
  lastScrollY = window.scrollY || window.pageYOffset || 0
}
function rememberScroll(): void {
  if (!listKey || !enabled.value || loading.value) return
  rememberListScroll(listKey, lastScrollY)
}
function restoreScroll(): void {
  // #145-26: 请求在途时离开页面，晚到的 restoreScroll 不能滚新页面、更不能消费滚动记录
  if (disposed || route.path !== ARTIST_DIRECTORY_PATH) return
  const y = consumeListScroll(listKey)
  if (y == null) return
  // 等列表真正渲染出来再滚：文档还没高时 scrollTo 会被夹回 0
  void nextTick(() => {
    if (!disposed && enabled.value && route.path === ARTIST_DIRECTORY_PATH) window.scrollTo({ top: y, behavior: 'auto' })
  })
}

// hash 变化（后退关预览 / 前进再开）→ 同步预览状态。
// 不用 popstate 单一事件源：router.push({hash}) 与 router.back() 都可能不触发/只触发其中一个，
// 而 route.hash 是路由层的事实源，两条路都会走到这里。
watch(
  () => route.hash,
  () => {
    if (enabled.value && route.path === ARTIST_DIRECTORY_PATH) syncPeekFromHash()
  }
)

// ─── 数据 ───

let request = 0
async function load(): Promise<void> {
  const current = ++request
  loading.value = true
  loadError.value = false
  errorDetail.value = ''
  try {
    const result = await artistPublicApi.getAll()
    if (disposed || current !== request || !enabled.value) return
    artists.value = result
    writeArtistListCache(artists.value)
  } catch (err) {
    if (disposed || current !== request || !enabled.value) return
    clearArtistListCache()
    loadError.value = true
    artists.value = []
    const msg = err instanceof Error ? err.message : ''
    errorDetail.value = msg
    // toast 只是补充（会消失），状态表达由上面的失败面板承担
    ElMessage.error(msg || t('artists.loadFailed'))
  } finally {
    if (current === request) loading.value = false
  }
}

/** 失败后重试：强制绕过缓存 */
function reload(): void {
  clearArtistListCache()
  void load()
}

onMounted(() => {
  window.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('pagehide', rememberScroll)
})

watch(enabled, async allowed => {
  if (!allowed) {
    if (state.value === 'checking' && listKey && !loading.value) rememberListScroll(listKey, lastScrollY)
    ++request
    ++peekRequest
    artists.value = []
    peekSlug.value = null
    peekArtworks.value = []
    return
  }
  syncPeekFromHash()

  // 从画师主页返回：60s 内的同一份列表直接复用，不重复请求
  const cached = readArtistListCache()
  if (cached) {
    artists.value = cached
    loading.value = false
  } else {
    await load()
  }
  if (enabled.value && !loadError.value) restoreScroll()
})

onUnmounted(() => {
  disposed = true
  ++peekRequest
  window.removeEventListener('scroll', onScroll)
  window.removeEventListener('pagehide', rememberScroll)
  rememberScroll()
})
</script>

<style scoped>
.artists-page {
  min-height: 100vh;
  background: var(--portal-bg);
  color: var(--portal-text);
}
/* 统一吸顶毛玻璃页头 */
.dir-top {
  position: sticky;
  top: 0;
  z-index: 20;
  background: color-mix(in srgb, var(--portal-bg) 92%, transparent);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border-bottom: 1px solid var(--portal-line);
}
.dir-top-in {
  max-width: 1000px;
  margin: 0 auto;
  padding: 0 var(--sp-4);
  min-height: 56px;
  flex-wrap: wrap;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  box-sizing: border-box;
}
.dir-brand {
  display: inline-flex;
  align-items: center;
  font-family: var(--font-display);
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.2em;
  color: var(--portal-text);
  text-decoration: none;
  white-space: nowrap;
}
.dir-brand em {
  font-style: normal;
  font-family: var(--font-body);
  font-size: 10px;
  letter-spacing: 0.18em;
  color: var(--portal-text-dim);
  margin-left: 8px;
}
.dir-nav {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 20px;
  font-size: 13px;
}
.dir-nav-link {
  display: inline-flex;
  min-height: 44px;
  align-items: center;
  color: var(--portal-text-dim);
  text-decoration: none;
  white-space: nowrap;
  transition: color var(--dur-fast) var(--ease-out);
}
.dir-nav-link:hover,
.dir-nav-link.is-current {
  color: var(--portal-text);
  font-weight: 600;
}
.dir-nav-login {
  min-height: 36px;
  padding: 0 16px;
  border-radius: var(--portal-r-pill);
  border: 1px solid var(--portal-line-strong);
  color: var(--portal-text);
  font-weight: 600;
}
.dir-nav-login:hover {
  border-color: var(--portal-text);
}

.artists-inner {
  max-width: 1000px;
  margin: 0 auto;
  padding: 0 var(--sp-4) var(--sp-7);
  box-sizing: border-box;
  transition: transform 0.36s var(--ease-out);
  transform-origin: center top;
}
@media (min-width: 821px) {
  .artists-page.is-peeking .artists-inner {
    transform: scale(0.988);
  }
}
.dir-head { padding: var(--sp-6) 0 var(--sp-2); }
.dir-crumbs {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  font-size: var(--fs-aux);
  color: var(--portal-text-dim);
}
.dir-crumb-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  /* 触控目标 ≥44×44（实测「首页」两字只有 25px 宽，只给高度不达标） */
  min-height: 44px;
  min-width: 44px;
  padding-right: var(--sp-2);
  color: var(--portal-text-dim);
  text-decoration: none;
}
.dir-crumb-link:hover { color: var(--portal-text); }
.dir-crumb-sep { opacity: 0.6; }
.dir-crumb-current { color: var(--portal-text); }
.dir-title {
  margin-top: var(--sp-2);
  font-family: var(--font-display);
  font-size: var(--fs-page-title);
  line-height: 1.3;
  color: var(--portal-text);
}
.dir-lead {
  margin-top: var(--sp-2);
  max-width: 46ch;
  font-size: var(--fs-body);
  line-height: 1.75;
  color: var(--portal-text-dim);
}
.dir-count {
  margin-top: var(--sp-4);
  font-size: var(--fs-aux);
  color: var(--portal-text-dim);
}
.dir-grid {
  display: grid;
  /* auto-fill（不是 auto-fit）：筛到 1~2 位时空轨仍保留，卡宽不随数量放大（auto-fit 会把 312px 撑成 476px） */
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr));
  gap: var(--sp-4);
  margin-top: var(--sp-4);
  padding: 0;
  list-style: none;
}
.dir-skeleton {
  padding: var(--sp-4);
  border: 1px solid var(--portal-line);
  border-radius: var(--portal-r-card);
  background: var(--portal-surface);
}
.sk-line {
  position: relative;
  overflow: hidden;
  background: var(--bg-inset);
  border-radius: var(--portal-r-ctl);
}
.sk-line::after {
  content: '';
  position: absolute;
  inset: 0;
  transform: translateX(-100%);
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.35), transparent);
  animation: dir-sk-shimmer 1.35s infinite;
}
html.dark .sk-line::after {
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.08), transparent);
}
@keyframes dir-sk-shimmer {
  100% { transform: translateX(100%); }
}
.sk-avatar { width: 64px; height: 64px; border-radius: 50%; }
.sk-name { width: 96px; height: 18px; margin-top: var(--sp-3); }
.sk-bio { width: 100%; height: 34px; margin-top: var(--sp-3); }

/* 列表筛选平滑过渡（TransitionGroup）：离场原地淡缩、留场 FLIP 滑位、入场轻浮现，三者同帧起步 */
.dir-grid--list { position: relative; }
.dir-card-enter-active {
  transition: opacity 0.3s var(--ease-out), transform 0.36s var(--ease-out);
  transition-delay: calc(var(--card-i, 0) * 18ms);
}
/* 双类选择器压过 .dir-card-move：离场卡偶被同批判为「移动」，不压的话 move 的单属性 transition 会把淡出顶成瞬隐 */
.dir-card-leave-active,
.dir-card-leave-active.dir-card-move {
  transition: opacity 0.2s var(--ease-out), transform 0.22s var(--ease-out);
  pointer-events: none;
  z-index: 0;
}
.dir-card-move {
  transition: transform 0.38s var(--ease-out);
  z-index: 1;
}
.dir-card-enter-from {
  opacity: 0;
  transform: translate3d(0, 10px, 0) scale(0.985);
}
.dir-card-leave-to {
  opacity: 0;
  transform: scale(0.96);
}

/* 预览抽屉进出双向丝滑动画（桌面右侧滑入滑出 / 手机整页上下切入切出） */
.peek-drawer-enter-active,
.peek-drawer-leave-active {
  transition: opacity 0.32s var(--ease-out);
}
.peek-drawer-enter-active :deep(.peek-scrim),
.peek-drawer-leave-active :deep(.peek-scrim) {
  transition: opacity 0.32s var(--ease-out);
}
.peek-drawer-enter-active :deep(.peek-panel),
.peek-drawer-leave-active :deep(.peek-panel) {
  transition: transform 0.36s var(--ease-out);
}
.peek-drawer-enter-from :deep(.peek-scrim),
.peek-drawer-leave-to :deep(.peek-scrim) {
  opacity: 0;
}
.peek-drawer-enter-from :deep(.peek-panel),
.peek-drawer-leave-to :deep(.peek-panel) {
  transform: translate3d(100%, 0, 0);
}
@media (max-width: 820px) {
  .peek-drawer-enter-from :deep(.peek-panel),
  .peek-drawer-leave-to :deep(.peek-panel) {
    transform: translate3d(0, 100%, 0);
  }
}
.dir-empty { display: flex; flex-direction: column; align-items: center; gap: var(--sp-4); margin-top: var(--sp-4); }
.dir-clear-btn {
  min-height: 44px;
  padding: 0 var(--sp-6);
  border: 0;
  border-radius: var(--portal-r-pill);
  background: var(--portal-text);
  color: var(--portal-surface);
  font-family: inherit;
  font-size: var(--fs-body);
  font-weight: 600;
  cursor: pointer;
}
.dir-clear-btn:hover { background: var(--portal-seal); color: var(--portal-bg); }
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
@media (max-width: 768px) {
  .dir-nav { gap: 12px; }
  .dir-nav-link,
  .dir-brand { min-height: 44px; }
  .dir-head { padding-top: var(--sp-5); }
  .dir-title { font-size: 22px; }
}
@media (max-width: 560px) {
  .dir-brand em,
  .dir-home,
  .dir-nav-link.is-current { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .artists-inner,
  .dir-card-enter-active,
  .dir-card-leave-active,
  .dir-card-move,
  .peek-drawer-enter-active,
  .peek-drawer-leave-active,
  .peek-drawer-enter-active :deep(.peek-panel),
  .peek-drawer-leave-active :deep(.peek-panel) {
    transition-duration: 0.01ms;
    transition-delay: 0ms;
  }
  .artists-page.is-peeking .artists-inner { transform: none; }
  .sk-line::after { animation: none; display: none; }
}
</style>