<template>
  <!-- v0.38 第二批: H1 文楷 28/700（REQ §1.3） -->
  <h2 class="font-display od-page-title">{{ $t('orderList.title') }}</h2>

  <!-- 818-H：筛选工具条按行结构整理（说明在左、控件在右） -->
  <div class="group ol-filter">
    <div class="group-head">{{ $t('orderList.filterTitle') }}</div>
    <!-- REQ-020 F1: 订单搜索（客户昵称/订单号/档位名，300ms debounce） -->
    <div class="row">
      <div class="field-text">
        <div class="lab">{{ $t('orderList.searchLabel') }}</div>
        <div class="desc">{{ $t('orderList.searchDesc') }}</div>
      </div>
      <div class="ctrl">
        <div class="search-bar">
          <el-input
            v-model="searchQuery"
            :placeholder="$t('orderList.searchPlaceholder')"
            clearable
            prefix-icon="Search"
            class="ol-search"
            @input="onSearchInput"
            @keyup.enter="onSearchEnter"
          />
        </div>
      </div>
    </div>

    <!-- 筛选 -->
    <div class="row">
      <div class="field-text">
        <div class="lab">{{ $t('orderList.filterLabel') }}</div>
        <div class="desc">{{ $t('orderList.filterDesc') }}</div>
      </div>
      <div class="ctrl">
        <div class="filter-bar">
          <el-radio-group :model-value="compositeFilter || filter" @update:model-value="onFilterChange" size="default">
            <el-radio-button value="">{{ $t('orderList.all') }}</el-radio-button>
            <el-radio-button value="active">{{ $t('dashboard.tag_inProgress') }}</el-radio-button>
            <el-radio-button value="completed">{{ $t('dashboard.totalCompleted') }}</el-radio-button>
            <el-radio-button value="pending">{{ $t('common.orderStatus.pending') }}</el-radio-button>
            <el-radio-button value="confirmed">{{ $t('common.orderStatus.confirmed') }}</el-radio-button>
            <el-radio-button value="wip">{{ $t('common.orderStatus.wip') }}</el-radio-button>
            <el-radio-button value="done">{{ $t('common.orderStatus.done') }}</el-radio-button>
            <el-radio-button value="delivered">{{ $t('common.orderStatus.delivered') }}</el-radio-button>
            <el-radio-button value="cancelled">{{ $t('common.orderStatus.cancelled') }}</el-radio-button>
          </el-radio-group>
        </div>
      </div>
    </div>
  </div>

  <!-- REQ-037 批3 D1: 复合筛选全量拉取进度（大单量可见反馈） -->
  <div v-if="fetchProgress" class="fetch-progress">
    <el-progress :percentage="Math.round(fetchProgress.done / fetchProgress.total * 100)" :stroke-width="6" :show-text="false" />
    <span class="fetch-progress-text">{{ $t('orderList.fetchAllProgress', { done: fetchProgress.done, total: fetchProgress.total }) }}</span>
  </div>
  <div v-else-if="refreshing" class="ol-refresh-bar" role="status" aria-live="polite">
    {{ $t('common.loading') }}
  </div>

  <!-- P0-3: 移动端卡片视图（≤768px 替代表格；点击进详情） -->
  <div v-if="!showInitialSkeleton && !loadFailed && displayedOrders.length > 0" class="order-cards" :class="{ 'is-refreshing': refreshing }" :aria-busy="refreshing ? 'true' : undefined">
    <router-link
      v-for="row in displayedOrders" :key="row.id"
      class="order-card"
      :to="{ path: `/orders/${row.id}`, query: { from: 'orders' } }"
    >
      <div class="order-card-top">
        <el-image v-if="row.focus_image_path" :src="row.focusImageUrl" fit="cover" class="order-card-thumb" :alt="$t('orderDetail.referenceImage')" />
        <div class="order-card-main">
          <div class="order-card-no">{{ row.order_no }}</div>
          <div class="order-card-sub">{{ row.tier_name || $t('common.custom') }} · {{ row.client_name || row.client_qq }}</div>
        </div>
        <el-tag size="small" :class="`status-tag status-tag--${row.status}`">{{ $t(`common.orderStatus.${row.status}`) }}</el-tag>
      </div>
      <div class="order-card-bottom">
        <span class="order-card-time">{{ formatDate(row.created_at) }}</span>
        <el-tag size="small" :class="`prio-tag prio-tag--${row.priority}`">{{ $t(`common.priority.${row.priority}`) }}</el-tag>
      </div>
    </router-link>
  </div>

  <!-- 订单列表（巡检修复批 B7: 窄屏允许横向滚动，列宽合计 1004px） -->
  <!-- M3: 加载期骨架屏（不遮罩已渲染内容），隐藏表格时保留排序状态 -->
  <!-- #58 返工 3：骨架要与内容同形。>768px 内容是表格 → 镜像行式骨架；
       ≤768px 内容整体换成 .order-cards（P0-3 卡片视图）→ 恢复卡片骨架 HySkeleton，
       两者由同一个容器查询互斥切换，不再让行式骨架在窄屏与卡片内容错位 -->
  <div v-if="showInitialSkeleton" class="order-skeleton-rows" aria-hidden="true">
    <div class="order-skeleton-head"></div>
    <div v-for="i in 6" :key="i" class="order-skeleton-row"></div>
  </div>
  <div v-if="showInitialSkeleton" class="order-skeleton-cards" aria-hidden="true">
    <HySkeleton count="6" />
  </div>
  <div v-if="loadFailed" role="alert">
    {{ $t('orderDetail.loadFailed') }}
    <el-button class="ol-retry" @click="loadOrders()">{{ $t('orderDetail.loadFailedRetry') }}</el-button>
  </div>
  <div class="order-table-wrap" :class="{ 'is-refreshing': refreshing }" :aria-busy="refreshing ? 'true' : undefined" v-show="!showInitialSkeleton && !loadFailed && !showEmpty">
    <el-table :data="displayedOrders" :default-sort="saved?.sort" stripe style="width: 100%; margin-top: 16px" @row-click="onRowClick" @sort-change="onSortChange">
      <!-- R16: 缩略图列（焦点图优先，无则 —） -->
      <el-table-column :label="$t('orderList.colImage')" width="64" class-name="thumb-col">
        <template #default="{ row }">
          <!-- REQ-037 D2: 预览点击 stopPropagation，避免与整行 row-click 跳详情叠加
                 （QueueBoardList R18/R53 同款陷阱：el-image 内置预览点击会冒泡） -->
          <el-image
            v-if="row.focus_image_path"
            :src="row.focusImageUrl"
            fit="cover"
            class="order-thumb"
            :alt="$t('orderDetail.referenceImage')"
            :preview-src-list="[row.focusImageUrl]"
            preview-teleported
            @click.stop
          />
          <span v-else class="no-thumb">—</span>
        </template>
      </el-table-column>
      <!-- REQ-037 批3 D2: 订单号列改真链接（键盘可达；stop 防与 row-click 双跳） -->
      <el-table-column :label="$t('orderList.colOrderNo')" width="100">
        <template #default="{ row }">
          <router-link class="order-no-link" :to="{ path: `/orders/${row.id}`, query: { from: 'orders' } }" @click.stop>{{ row.order_no }}</router-link>
        </template>
      </el-table-column>
      <el-table-column prop="tier_name" :label="$t('orderList.colType')" width="100">
        <template #default="{ row }">{{ row.tier_name || $t('common.custom') }}</template>
      </el-table-column>
      <el-table-column prop="client_qq" :label="$t('orderList.colQq')" width="120" />
      <el-table-column prop="client_name" :label="$t('orderList.colName')" width="100" />
      <el-table-column prop="priority" :label="$t('orderList.colPriority')" width="80" sortable="custom" :sort-orders="['descending', null]">
        <template #default="{ row }">
          <el-tag :type="priorityType(row.priority)" size="small" :class="`prio-tag prio-tag--${row.priority}`">
            {{ $t(`common.priority.${row.priority}`) }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column :label="$t('orderList.colStatus')" width="100">
        <template #default="{ row }">
          <el-tag :type="statusType(row.status)" size="small" :class="`status-tag status-tag--${row.status}`">{{ $t(`common.orderStatus.${row.status}`) }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column :label="$t('orderList.colSource')" width="80">
        <template #default="{ row }">
          <el-tag :type="row.source === 'self' ? 'primary' : 'info'" size="small" :class="`source-tag source-tag--${row.source === 'self' ? 'self' : 'manual'}`">
            {{ row.source === 'self' ? $t('common.source.self') : $t('common.source.manual') }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="created_at" :label="$t('orderList.colTime')" min-width="160" sortable="custom">
        <template #default="{ row }">{{ formatDate(row.created_at) }}</template>
      </el-table-column>
      <el-table-column :label="$t('orderList.colActions')" fixed="right" width="100">
        <template #default="{ row }">
          <el-button size="small" @click.stop="$router.push(`/orders/${row.id}?from=orders`)">{{ $t('common.detail') }}</el-button>
        </template>
      </el-table-column>
    </el-table>
  </div>

  <InkEmpty
    v-if="showEmpty"
    class="ol-empty"
    :title="hasActiveFilter ? $t('orderList.noSearchResult') : $t('admin.noOrders')"
  >
    <div class="ol-empty-actions">
      <el-button v-if="hasActiveFilter" class="ol-clear-filter-btn" @click="clearAllFilters">
        {{ $t('artists.clearFilters') }}
      </el-button>
      <el-button type="primary" class="ol-manual-order-btn" @click="goManualOrder">
        {{ $t('menu.manualOrder') }}
      </el-button>
    </div>
  </InkEmpty>

  <!-- S-10: 分页 -->
  <div v-if="!loadFailed" style="display: flex; justify-content: flex-end; margin-top: 16px">
    <el-pagination
      v-model:current-page="page"
      v-model:page-size="pageSize"
      :total="total"
      :page-sizes="[20, 50, 100]"
      layout="total, sizes, prev, pager, next"
      @current-change="onPageChange"
      @size-change="onSizeChange"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onActivated, onDeactivated, onBeforeUnmount } from 'vue'
import { useWorkbenchPage } from '../../composables/useWorkbenchContext'
import { useRoute, useRouter } from 'vue-router'
import { artistApi } from '../../api/index'
import type { ArtistOrderItem } from '../../api/types'
import { ElMessage } from 'element-plus'
import { FETCH_ALL_PAGE_SIZE, ORDER_LIST_UI_PAGE_SIZE } from '../../constants/pagination'
// v0.38 第二批: 统一墨线空态（REQ-026 §二）
import InkEmpty from '../../components/artist/visual/InkEmpty.vue'
// M3: 订单卡片骨架屏（加载期替代 v-loading 遮罩；≤768px 卡片档与 .order-cards 同形）
import HySkeleton from '../../components/shared/HySkeleton.vue'
import { formatDateTimeShort } from '../../utils/datetime'
import { workbenchPreference } from '../../utils/workbenchContext'

const route = useRoute()
const router = useRouter()
const orders = ref<ArtistOrderItem[]>([])
const loading = ref(true)
const hasLoadedOnce = ref(false)
const refreshing = computed(() => loading.value && hasLoadedOnce.value)
const loadFailed = ref(false)
const showInitialSkeleton = computed(() => loading.value && !hasLoadedOnce.value)
const { context, returning, current } = useWorkbenchPage('/orders', () => !loading.value && !loadFailed.value)
const saved = returning ? context.orders : undefined
const filter = ref(saved?.filter ?? '')
// REQ-020 F1: 搜索（300ms debounce）
const searchQuery = ref(saved?.search ?? '')
// v130: 排序口径（''=默认时间倒序 / time_asc 时间正序 / priority 优先级高→低，后端白名单）
const sort = ref(saved?.sort)
const sortMode = computed(() => sort.value?.prop === 'priority' ? 'priority'
  : sort.value?.order === 'ascending' ? 'time_asc' : '')
function onSortChange({ prop, order }: { prop?: string | null; order?: string | null }) {
  if (!order) sort.value = undefined
  else if (prop === 'created_at' || prop === 'priority') {
    sort.value = { prop, order: order === 'ascending' ? 'ascending' : 'descending' }
  }
  else return
  invalidateFullOrdersCache()
  page.value = 1
  loadOrders()
}
let searchTimer: ReturnType<typeof setTimeout> | null = null
function onSearchInput() {
  clearTimeout(searchTimer ?? undefined)
  // 等待输入稳定期间也不能让上次请求写入缓存或继续翻页。
  invalidateLoad()
  invalidateFullOrdersCache()
  // 清空按钮也会触发 input，空值只在这里立即查询一次。
  page.value = 1
  if (!searchQuery.value) void loadOrders()
  else searchTimer = setTimeout(() => { void loadOrders() }, 300)
}
function onSearchEnter(event: KeyboardEvent | Event) {
  if ('isComposing' in event && (event.isComposing || (event as KeyboardEvent).keyCode === 229)) return
  clearTimeout(searchTimer ?? undefined)
  invalidateLoad()
  invalidateFullOrdersCache()
  page.value = 1
  void loadOrders()
}
let paused = false
function stopLoading() {
  clearTimeout(searchTimer ?? undefined)
  invalidateLoad()
  context.orders = {
    filter: filter.value, composite: compositeFilter.value, search: searchQuery.value,
    sort: sort.value, page: page.value, size: pageSize.value
  }
}
onDeactivated(() => {
  paused = true
  stopLoading()
})
onBeforeUnmount(stopLoading)
// #2: 复合筛选（active=非终态，过滤掉 done/delivered / completed=done+delivered，客户端过滤）
const compositeFilter = ref(saved?.composite ?? '')
const ACTIVE_STATUSES = ['pending', 'confirmed', 'wip', 'revision']
const COMPLETED_STATUSES = ['done', 'delivered']
const SINGLE_STATUSES = ['pending', 'confirmed', 'wip', 'done', 'delivered', 'cancelled']
const COMPOSITE_STATUSES = ['active', 'completed']
const displayedOrders = computed(() => {
  if (compositeFilter.value) {
    // 05D-O1: 复合筛选已拉全量并过滤（见 loadOrders）→ 前端分页切片
    const start = (page.value - 1) * pageSize.value
    return orders.value.slice(start, start + pageSize.value)
  }
  return orders.value
})
const hasActiveFilter = computed(() => Boolean(searchQuery.value.trim() || filter.value || compositeFilter.value))
const showEmpty = computed(() => !loading.value && !loadFailed.value && displayedOrders.value.length === 0)
// ─── REQ-037 批3 D1: 复合筛选全量数据会话内缓存 ───
// active/completed 复合筛选需拉全量客户端过滤；同会话短时缓存避免统计卡来回跳转重复拉；
// 订单列表页无写操作，TTL 到期自然失效即可
/** 会话内全量订单缓存形状 */
interface FullOrdersCacheShape { key: string; items: ArtistOrderItem[]; at: number }
let fullOrdersCache: FullOrdersCacheShape | null = null // { key, items, at }
const FULL_ORDERS_CACHE_TTL = 60_000
function invalidateFullOrdersCache() { fullOrdersCache = null }
const fetchProgress = ref<{ done: number; total: number } | null>(null) // { done, total } | null
const page = ref(saved?.page ?? 1)
const pageSize = ref(saved?.size ?? ORDER_LIST_UI_PAGE_SIZE)
const total = ref(0)

import { statusType, priorityType } from '../../constants/order'

function formatDate(str: string) {
  return formatDateTimeShort(str)
}

function onFilterChange(value: string | number | boolean = filter.value) {
  const next = String(value)
  page.value = 1
  if (COMPOSITE_STATUSES.includes(next)) {
    filter.value = ''
    compositeFilter.value = next
  } else {
    filter.value = next
    compositeFilter.value = '' // 手动切单选筛选时清除复合过滤
  }
  invalidateFullOrdersCache()
  rememberFilterState() // E9: 筛选记忆
  loadOrders()
}

function clearAllFilters() {
  clearTimeout(searchTimer ?? undefined)
  searchQuery.value = ''
  filter.value = ''
  compositeFilter.value = ''
  page.value = 1
  invalidateFullOrdersCache()
  rememberFilterState()
  void loadOrders()
}

function goManualOrder() {
  void router.push('/orders/new')
}

// ─── E9（2026-08-14）: 筛选记忆——筛选条件存 localStorage，回来不重置 ───
// URL ?status=（统计卡跳转）优先级高于记忆值；存储只存白名单内枚举，脏值不信任。
// 只持久化状态枚举，搜索留在本标签页内存。已知画师不读取其他账号的筛选。
const filterMemory = workbenchPreference('orderlist_filter_memory')
const FILTER_MEMORY_STATUSES = ['', 'pending', 'confirmed', 'wip', 'revision', 'done', 'delivered', 'cancelled']
const FILTER_MEMORY_COMPOSITES = ['', 'active', 'completed']
function rememberFilterState() {
  filterMemory.write(JSON.stringify({ filter: filter.value, composite: compositeFilter.value }))
}
function restoreFilterState() {
  try {
    const raw = filterMemory.read()
    if (!raw) return
    const saved = JSON.parse(raw)
    const f = typeof saved?.filter === 'string' && FILTER_MEMORY_STATUSES.includes(saved.filter) ? saved.filter : ''
    const c = typeof saved?.composite === 'string' && FILTER_MEMORY_COMPOSITES.includes(saved.composite) ? saved.composite : ''
    // 单选筛选与复合互斥（与手动切换行为同口径）：有单选则复合作废
    filter.value = f
    compositeFilter.value = f ? '' : c
  } catch { /* 存储形状损坏：静默忽略，回落全部 */ }
}

// 竞态保护：请求序号（搜索/翻页快速切换时慢请求不得覆盖新结果）
let loadSeq = 0
function invalidateLoad() {
  fetchProgress.value = null
  return ++loadSeq
}

// 复合筛选只在客户端处理，所有分页共用发起时的搜索词与排序。
async function fetchAllOrders(seq: number, q: string | undefined, sort: string | undefined) {
  const key = (q ?? '') + '|' + (sort ?? '')
  if (fullOrdersCache && fullOrdersCache.key === key && Date.now() - fullOrdersCache.at < FULL_ORDERS_CACHE_TTL) {
    return fullOrdersCache.items
  }
  const pageSize = FETCH_ALL_PAGE_SIZE
  const all: ArtistOrderItem[] = []
  let pages = 1
  for (let p = 1; p <= pages; p++) {
    const res = await artistApi.getOrders(undefined, { page: p, pageSize, q, sort })
    if (seq !== loadSeq || !current()) return null
    const items = res.items ?? res
    if (p === 1) pages = Math.max(1, Math.ceil((res.total ?? items.length) / pageSize))
    all.push(...items)
    fetchProgress.value = { done: p, total: pages }
  }
  fullOrdersCache = { key, items: all, at: Date.now() }
  return all
}

async function loadOrders() {
  if (!current()) return
  clearTimeout(searchTimer ?? undefined)
  loadFailed.value = false
  const mySeq = invalidateLoad()
  const q = searchQuery.value.trim() || undefined
  const sort = sortMode.value || undefined
  const composite = compositeFilter.value
  loading.value = true
  try {
    if (composite) {
      const all = await fetchAllOrders(mySeq, q, sort)
      if (mySeq !== loadSeq || !current() || !all) return
      const statuses = composite === 'active' ? ACTIVE_STATUSES : COMPLETED_STATUSES
      orders.value = all.filter(o => statuses.includes(o.status))
      total.value = orders.value.length
      page.value = Math.min(page.value, Math.max(1, Math.ceil(total.value / pageSize.value)))
      hasLoadedOnce.value = true
      return
    }
    const res = await artistApi.getOrders(filter.value || undefined, { page: page.value, pageSize: pageSize.value, q, sort })
    if (mySeq !== loadSeq || !current()) return
    orders.value = res.items ?? res
    total.value = res.total ?? orders.value.length
    hasLoadedOnce.value = true
    // 离开期间订单数可能减少。旧页超出范围时按新总数重查最后一页。
    const last = Math.max(1, Math.ceil(total.value / pageSize.value))
    if (page.value > last) {
      page.value = last
      if (total.value) await loadOrders()
    }
  } catch (err) {
    if (mySeq !== loadSeq || !current()) return
    orders.value = []
    loadFailed.value = true
    ElMessage.error(err instanceof Error ? err.message : String(err))
  } finally {
    // F0298: 复合筛选全量拉取失败也要清进度，避免进度条卡在中间值
    if (mySeq === loadSeq && current()) {
      loading.value = false
      fetchProgress.value = null
    }
  }
}

// 分页事件分发：复合筛选数据已在内存，翻页/切 pageSize 只切片不重拉
function onPageChange() {
  if (!compositeFilter.value) loadOrders()
}
function onSizeChange() {
  page.value = 1
  if (!compositeFilter.value) loadOrders()
}

// 05D-O2: 桌面整行点击进详情（移动端卡片原本就可点；详情按钮保留兼容）
function onRowClick(row: ArtistOrderItem) {
  router.push(`/orders/${row.id}?from=orders`)
}

function applyRouteStatus() {
  const status = route.query?.status
  if (typeof status !== 'string' || !(SINGLE_STATUSES.includes(status) || COMPOSITE_STATUSES.includes(status))) return false
  searchQuery.value = ''
  onFilterChange(status)
  return true
}

watch(() => route.query?.status, () => {
  if (!paused && route.path === '/orders') applyRouteStatus()
})

onActivated(() => {
  if (!paused) return
  paused = false
  // 详情、手动建单和排期页都可能改变列表，保留旧行并重查当前筛选。
  invalidateFullOrdersCache()
  if (!applyRouteStatus()) void loadOrders()
})

onMounted(() => {
  if (!saved) {
    if (applyRouteStatus()) return
    restoreFilterState()
  }
  void loadOrders()
})
</script>

<style scoped>
/* ═══ v0.38 第二批: 纸墨 token 换肤（REQ-026） ═══ */
/* H1 页面标题：文楷 28/700（REQ §1.3） */
.od-page-title { font-size: calc(var(--font-scale, 1) * 28px); font-weight: 700; color: var(--ink); letter-spacing: .02em; }

/* 818-H 三原则：分组卡片收纳，组头带朱砂小印点 */
.group {
  margin: 12px 0;
  padding: 4px 24px 16px;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: var(--r-l);
  box-shadow: var(--sh-1);
}
.group-head {
  display: flex; align-items: center; gap: 8px;
  padding: 16px 0 8px;
  font-size: 16px; font-weight: 700; color: var(--ink);
}
.group-head::before {
  content: ""; width: 8px; height: 8px; flex: none;
  background: var(--zs); border-radius: var(--r-paper);
}

/* 818-H 三原则：一行一事，说明在左控件在右，栅格对齐 */
.row {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 16px; align-items: center;
  padding: 12px 0; border-top: 1px solid var(--line);
}
.field-text { min-width: 0; }
.lab { font-size: 15px; color: var(--ink); }
.desc { font-size: 13px; color: var(--ink3); margin-top: 4px; max-width: 520px; line-height: 1.5; }
.ctrl { min-width: 0; }
.ol-search { width: 100%; max-width: 320px; }
.filter-bar { overflow-x: auto; }

/* 页宽容器查询收尾批：行堆叠断点改认容器宽（ArtistLayout 已设 container-type） */
@container (max-width: 720px) {
  .row { grid-template-columns: 1fr; }
}

/* REQ-037 批3 D1: 复合筛选进度条 */
.fetch-progress { display: flex; align-items: center; gap: 12px; margin: 8px 0; }
.fetch-progress-text { font-size: calc(var(--font-scale, 1) * 12px); color: var(--ink3); white-space: nowrap; }
.fetch-progress .el-progress { flex: 1; }
.ol-refresh-bar {
  margin-top: 12px;
  font-size: calc(var(--font-scale, 1) * 12px);
  color: var(--ink3);
}
.is-refreshing { opacity: 0.65; transition: opacity var(--dur-fast); }
.ol-empty-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 12px; }

/* REQ-037 批3 D2: 订单号真链接（悬停显示链接感） */
.order-no-link { color: inherit; text-decoration: none; }
.order-no-link:hover { color: var(--hq); text-decoration: underline; }

/* ─── 表格换肤（REQ §二：表头下沉底色 / 行 hover 纸色底 / 金额日期等宽） ─── */
.el-table { --el-table-border-color: var(--line); --el-table-header-bg-color: var(--paper2); --el-table-row-hover-bg-color: var(--paper2); }
.el-table :deep(.el-table__header th) {
  font-size: calc(var(--font-scale, 1) * 12px); font-weight: 600; color: var(--ink2);
  background: var(--paper2);
}
.el-table :deep(.el-table__row td) { color: var(--ink); }
.el-table :deep(.el-table__body tr) { transition: background var(--dur-fast); cursor: pointer; }
/* 斑马纹用极浅纸色（密集界面保持安静） */
.el-table :deep(.el-table__row--striped td) { background: color-mix(in srgb, var(--paper2) 55%, transparent); }

/* 巡检修复批 B7: 窄屏表格横向滚动（修法②——容器 overflow-x + 表格 min-width） */
.order-skeleton-rows {
  margin-top: 16px;
  border: 1px solid var(--line);
  border-radius: 6px;
  overflow: hidden;
  background: var(--card);
}
.order-skeleton-head {
  height: 40px;
  background: var(--paper2);
  border-bottom: 1px solid var(--line);
}
.order-skeleton-row {
  /* 57px = EP 单元格 padding 8px×2 + 40px 缩略图 + 1px 下边线（#58 返工 3：49px 是窄容器档真值，
     行式骨架只在 >768px 的表格档出现，照抄 49px 六行少约 48px，骨架撤掉时整页仍会跳） */
  height: 57px;
  border-bottom: 1px solid var(--line);
  position: relative;
  overflow: hidden;
  background: var(--card);
}
.order-skeleton-row::after {
  content: '';
  position: absolute;
  inset: 0;
  /* 微光走 token：写死 rgba(255,255,255,.55) 压在宣纸卡上实测 1.01:1（看不见），
     压在墨黑卡上 5.86:1（过刺）——改回 --line2 混合后 1.34:1 / 1.20:1，两档都克制可见（#58 返工 4） */
  background: linear-gradient(110deg, transparent 30%, color-mix(in srgb, var(--line2) 55%, transparent) 50%, transparent 70%);
  transform: translateX(-100%);
  animation: order-skeleton-shimmer 1.4s ease-in-out infinite;
}
.order-skeleton-row:last-child { border-bottom: none; }
@keyframes order-skeleton-shimmer {
  to { transform: translateX(100%); }
}
@media (prefers-reduced-motion: reduce) {
  .order-skeleton-row::after { animation: none; }
}
/* 卡片档骨架默认隐藏，由下方 P0-3 的同一个容器查询与行式骨架互斥切换 */
.order-skeleton-cards { display: none; }
.order-table-wrap { overflow-x: auto; }
.order-table-wrap .el-table { min-width: 1004px; }

/* R16: 缩略图 */
.order-thumb { width: 40px; height: 40px; border-radius: var(--r-s); display: block; cursor: zoom-in; }

/* ─── P0-3: 移动端卡片视图（≤768px；token 用后台纸墨变量） ─── */
.order-cards { display: none; }
/* 页宽容器查询收尾批：卡片视图断点改认容器宽 */
@container (max-width: 768px) {
  .order-table-wrap { display: none; }
  /* #58 返工 3：加载期骨架与内容同形——同一档里行式骨架退场、卡片骨架（HySkeleton）上场 */
  .order-skeleton-rows { display: none; }
  .order-skeleton-cards { display: block; }
  .order-cards { display: flex; flex-direction: column; gap: 12px; margin-top: 16px; }
  .order-card { display: block; background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 12px 16px; cursor: pointer; text-decoration: none; color: inherit; }
  .order-card-top { display: flex; align-items: center; gap: 12px; }
  .order-card-thumb { width: 44px; height: 44px; border-radius: 6px; flex: none; }
  .order-card-main { flex: 1; min-width: 0; }
  .order-card-no { font-weight: 700; color: var(--ink); font-variant-numeric: tabular-nums; }
  .order-card-sub { font-size: 12.5px; color: var(--ink3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .order-card-bottom { display: flex; justify-content: space-between; align-items: center; margin-top: 8px; }
  .order-card-time { font-size: 12.5px; color: var(--ink3); }
}
.no-thumb { color: var(--ink4); }
/* 页宽容器查询收尾批：缩略图降尺寸断点改认容器宽 */
@container (max-width: 600px) {
  .order-thumb { width: 32px; height: 32px; }
}

/* ═══ 批4a: 三标签纸墨语义色（OrderList 专用，与 QueueBoard 色条一致；保留 :type 仅作 EP 兜底） ═══ */
/* 优先级：高=赭石 / 中=藤黄 / 低=中性灰 */
.prio-tag--high { background: var(--zhe); color: #fff; border-color: var(--zhe); }
.prio-tag--medium { background: var(--th); color: #fff; border-color: var(--th); }
.prio-tag--low { background: var(--ink4); color: #fff; border-color: var(--ink4); }

/* 来源：自助=花青 / 手动=墨灰 */
.source-tag--self { background: var(--hq); color: #fff; border-color: var(--hq); }
.source-tag--manual { background: var(--ink3); color: #fff; border-color: var(--ink3); }

/* 状态：待确认=藤黄 / 已确认·进行中=花青 / 返修=赭石 / 完成·已交付=石绿 / 取消=朱砂 */
.status-tag--pending { background: var(--th); color: #fff; border-color: var(--th); }
.status-tag--confirmed, .status-tag--wip { background: var(--hq); color: #fff; border-color: var(--hq); }
.status-tag--revision { background: var(--zhe); color: #fff; border-color: var(--zhe); }
.status-tag--done, .status-tag--delivered { background: var(--sl); color: #fff; border-color: var(--sl); }
.status-tag--cancelled { background: var(--zs); color: #fff; border-color: var(--zs); }

/* 02D P1-8: 空态墨线轻微浮沉（2s 缓动循环，位移 ≤4px，不缩放不旋转——克制动效纪律；
   reduced-motion 由 theme.css 全局兜底压缩） */
:deep(.v-empty-stroke) { animation: huiyue-empty-float 2s ease-in-out infinite; }
@keyframes huiyue-empty-float {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(-4px); }
}

/* ═══ REQ-037 批3 D3: ≤600px 筛选换行胶囊（桌面端 0 变化）；页宽容器查询收尾批：改认容器宽 ═══ */
@container (max-width: 600px) {
  .filter-bar { overflow-x: visible; }
  .filter-bar :deep(.el-radio-group) { display: flex; flex-wrap: wrap; gap: 8px; }
  .filter-bar :deep(.el-radio-button__inner) {
    border-radius: var(--r-s);
    border: 1px solid var(--line2);
    box-shadow: none;
  }
  .filter-bar :deep(.el-radio-button:first-child .el-radio-button__inner),
  .filter-bar :deep(.el-radio-button:last-child .el-radio-button__inner) { border-radius: var(--r-s); }
  .filter-bar :deep(.el-radio-button__inner.is-checked) { border-color: var(--hq); }
}
</style>
