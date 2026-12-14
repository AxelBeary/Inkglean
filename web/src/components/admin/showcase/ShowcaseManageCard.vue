<template>
  <!-- v88 门户展示位卡片（编辑精选 + 管理员手工拖排序）
       需求事实源：卡 t-mwzxgd9c-6w0kr6 / 制作人 2026-11-28 拍板
         · 展示位 = 编辑精选，**不做付费**（无钱包/账单/到期，故本件无任何计价字样）
         · 顺序由管理员手工拖决定 → 后端 artist_showcase.sort_order 独立排序位
         · 上限 12（版面按桌面 3 列 / 手机 2 列设计）
       交互：勾选候选项加入展示位（追加到末尾）→ 展示位内拖拽换位 → 保存 = 整体覆盖写。
       拖拽用**原生 HTML5 drag**（与 components/artist/dashboard/DashboardPrefsDrawer.vue 同款），不引新拖拽库。 -->
  <div class="group showcase-card">
    <div class="group-head">
      {{ t('admin.showcase.title') }}
      <span class="sc-counter" :class="{ full: selectedIds.length >= SHOWCASE_MAX }">
        {{ t('admin.showcase.counter', { n: selectedIds.length, max: SHOWCASE_MAX }) }}
      </span>
    </div>

    <p class="sc-desc">{{ t('admin.showcase.desc') }}</p>
    <p class="sc-desc sc-hero-hint">{{ t('admin.showcase.heroHint', { n: HERO_CARD_COUNT }) }}</p>

    <!-- 加载失败：错误横幅 + 重试（对齐 ArtistManage 订单弹窗 P1-B 范式） -->
    <div v-if="loadFailed" class="sc-error" role="alert">
      <span>{{ t('common.networkError') }}</span>
      <el-button size="small" @click="load">{{ t('dashboard.retry') }}</el-button>
    </div>

    <template v-else>
      <!-- ── 已选：可拖拽排序 ── -->
      <div class="sc-section-title">
        {{ t('admin.showcase.selectedTitle') }}
        <span class="sc-hint">{{ t('admin.showcase.dragHint') }}</span>
      </div>

      <div v-if="!selected.length" class="sc-empty">{{ t('admin.showcase.empty') }}</div>

      <div v-else class="sc-list" v-loading="loading">
        <div
          v-for="(item, idx) in selected"
          :key="item.id"
          class="sc-item"
          :data-sc-item="item.id"
          :class="{ dragging: dragId === item.id, 'drop-before': isDropTarget(item.id, true), 'drop-after': isDropTarget(item.id, false) }"
          draggable="true"
          @dragstart="onDragStart($event, item.id)"
          @dragover.prevent="onDragOver($event, item.id)"
          @dragleave="onDragLeave(item.id)"
          @drop.prevent="onDrop(item.id)"
          @dragend="clearDrag"
        >
          <span class="sc-grip" aria-hidden="true">⠿</span>
          <span class="sc-rank">{{ idx + 1 }}</span>
          <span class="sc-identity">
            <span class="sc-name">{{ item.name }}</span>
            <code class="sc-sub">{{ item.subdomain }}</code>
          </span>
          <el-tag v-if="heroIds.has(item.id)" type="success" size="small" effect="plain">{{ t('admin.showcase.heroTag') }}</el-tag>
          <!-- 状态徽标：勾了也上不了首页的三类原因，在这里就说清楚（含未就绪） -->
          <el-tag v-if="item.is_banned" type="warning" size="small">{{ t('compliance.admin.bannedTag') }}</el-tag>
          <el-tag v-else-if="item.hidden" type="info" size="small">{{ t('admin.showcase.hiddenTag') }}</el-tag>
          <el-tag v-else-if="!item.ready" type="danger" size="small">{{ t('admin.showcase.notReadyTag') }}</el-tag>
          <span class="sc-spacer" />
          <el-button
            size="small" type="danger" plain :disabled="saving" :aria-label="t('admin.showcase.remove')"
            @click="removeAt(idx)"
          >
            {{ t('admin.showcase.remove') }}
          </el-button>
        </div>
      </div>

      <!-- ── 候选：勾选加入 ── -->
      <div class="sc-section-title sc-candidates-title">
        {{ t('admin.showcase.candidatesTitle', { n: candidates.length }) }}
      </div>
      <div class="sc-candidates">
        <label
          v-for="item in candidates"
          :key="item.id"
          class="sc-cand"
          :class="{ disabled: selectedIds.length >= SHOWCASE_MAX }"
        >
          <input
            type="checkbox"
            :checked="false"
            :disabled="selectedIds.length >= SHOWCASE_MAX"
            @change="addCandidate(item)"
          />
          <span class="sc-identity">
            <span class="sc-cand-name">{{ item.name }}</span>
            <code class="sc-sub">{{ item.subdomain }}</code>
          </span>
          <el-tag v-if="item.is_banned" type="warning" size="small">{{ t('compliance.admin.bannedTag') }}</el-tag>
          <el-tag v-else-if="item.hidden" type="info" size="small">{{ t('admin.showcase.hiddenTag') }}</el-tag>
          <el-tag v-else-if="!item.ready" type="danger" size="small">{{ t('admin.showcase.notReadyTag') }}</el-tag>
        </label>
        <div v-if="!candidates.length" class="sc-empty">{{ t('admin.showcase.noCandidates') }}</div>
      </div>

      <!-- ── 底部：保存 / 还原 ── -->
      <div class="sc-foot">
        <span v-if="dirty" class="sc-dirty">{{ t('admin.showcase.unsaved') }}</span>
        <span v-else class="sc-saved">{{ t('admin.showcase.saved') }}</span>
        <span class="sc-spacer" />
        <el-button size="small" :disabled="!dirty || saving" @click="reset">{{ t('admin.showcase.reset') }}</el-button>
        <el-button size="small" type="primary" :disabled="!dirty" :loading="saving" @click="save">
          {{ t('admin.showcase.save') }}
        </el-button>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import { adminApi, type ApiError } from '../../../api/index'
import type { ShowcaseAdminItem } from '../../../api/types'

// ─── 常量 ───
/** 上限 12：与后端 showcase.service.SHOWCASE_MAX 同值（版面桌面 3 列 / 手机 2 列）。
 *  前端这层只做「提前拦住不让勾」，真正的 400 由后端 body schema 的 maxItems 兜底——
 *  前端限制是体验，不是安全边界。 */
const SHOWCASE_MAX = 12
/** 首屏右栏画师卡的槽位数：与 PortalStyleDeck 的 4 个槽位（sc-1..sc-4）同值。
 *  只用于后台标注「前几位会上首屏」，不影响保存内容。 */
const HERO_CARD_COUNT = 4

const { t } = useI18n()

const loading = ref(true)
const saving = ref(false)
const loadFailed = ref(false)

/** 服务端当前已存的次序（用于「还原」与 dirty 判定） */
const savedIds = ref<number[]>([])
/** 全部在册画师行（服务端 selected ∪ candidates）——候选 = 本清单 − 本地已选。
 *  ⚠ 不能用「服务端 candidates」直接当候选：那样移出一位已选画师后，它会从两侧同时消失，
 *  管理员就再也加不回来（必须刷新页面才行）。TC-SC-04 抓到过这条。 */
const allRows = ref<ShowcaseAdminItem[]>([])
/** 行数据（name/subdomain/ready 等展示字段）按 id 索引——已选与候选共用一份 */
const itemById = ref<Map<number, ShowcaseAdminItem>>(new Map())

/** 本地编辑态：已选的 id 次序（拖动/勾选只改这里，保存才落库） */
const selectedIds = ref<number[]>([])

/** 已选行的视图模型（按本地次序；行数据查 itemById） */
const selected = computed<ShowcaseAdminItem[]>(() =>
  selectedIds.value
    .map(id => itemById.value.get(id))
    .filter((x): x is ShowcaseAdminItem => !!x)
)

/** 与公开展示位一致，先过滤再按当前编辑顺序取前四位。 */
const heroIds = computed(() => new Set(selected.value
  .filter(item => item.ready && !item.is_banned && !item.hidden)
  .slice(0, HERO_CARD_COUNT)
  .map(item => item.id)))

/** 候选池 = 全部在册画师 − 本地已选（勾上后立刻消失避免重复勾；移出的立刻回到池里可再加回来）。
 *  按名字排序与服务端 candidates 同口径，避免「加了又移」之后行位置乱跳。 */
const candidates = computed<ShowcaseAdminItem[]>(() =>
  allRows.value
    .filter(c => !selectedIds.value.includes(c.id))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
)

/** 有未保存改动（次序或成员变了） */
const dirty = computed(() => {
  if (selectedIds.value.length !== savedIds.value.length) return true
  return selectedIds.value.some((id, idx) => id !== savedIds.value[idx])
})

/** 拉编排面（打开即拉；失败出横幅可重试） */
async function load() {
  loading.value = true
  loadFailed.value = false
  try {
    const res = await adminApi.getShowcase()
    const map = new Map<number, ShowcaseAdminItem>()
    // 先放候选再放已选：同一画师若两处都在（理论上不会），以 selected 那份（带 rank）为准
    for (const item of res.candidates) map.set(item.id, item)
    for (const item of res.selected) map.set(item.id, item)
    itemById.value = map
    allRows.value = [...res.selected, ...res.candidates]
    savedIds.value = res.selected.map(s => s.id)
    selectedIds.value = [...savedIds.value]
  } catch (err) {
    loadFailed.value = true
    ElMessage.error((err as Error).message)
  } finally {
    loading.value = false
  }
}

/** 勾选候选 → 追加到已选末尾（管理员再拖到想要的位置） */
function addCandidate(item: ShowcaseAdminItem) {
  if (selectedIds.value.includes(item.id)) return
  if (selectedIds.value.length >= SHOWCASE_MAX) {
    ElMessage.warning(t('admin.showcase.limitReached', { max: SHOWCASE_MAX }))
    return
  }
  selectedIds.value = [...selectedIds.value, item.id]
}

/** 取消展示（从已选里移除；保存后才真正落库） */
function removeAt(idx: number) {
  selectedIds.value = selectedIds.value.filter((_, i) => i !== idx)
}

/** 还原到服务端已存状态 */
function reset() {
  selectedIds.value = [...savedIds.value]
}

// ─── 拖拽换位（原生 HTML5 drag；纵列按上下半判定插入前/后，
//     与 components/artist/dashboard/DashboardPrefsDrawer.vue 同款实现，不引新库） ───
const dragId = ref<number | null>(null)
const dropInfo = ref<{ id: number; before: boolean } | null>(null)

function onDragStart(e: DragEvent, id: number) {
  dragId.value = id
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    try { e.dataTransfer.setData('text/plain', String(id)) } catch { /* 部分内核 setData 受限，忽略 */ }
  }
}
function onDragOver(e: DragEvent, id: number) {
  if (dragId.value === null || dragId.value === id) return
  const el = e.currentTarget as HTMLElement | null
  if (!el) return
  const rect = el.getBoundingClientRect()
  const before = (e.clientY - rect.top) < rect.height / 2
  dropInfo.value = { id, before }
}
function onDragLeave(id: number) {
  if (dropInfo.value?.id === id) dropInfo.value = null
}
function onDrop(targetId: number) {
  const srcId = dragId.value
  const before = dropInfo.value?.before ?? true
  clearDrag()
  if (srcId === null || srcId === targetId) return
  const list = [...selectedIds.value]
  const from = list.indexOf(srcId)
  if (from < 0) return
  list.splice(from, 1)
  const to = list.indexOf(targetId)
  if (to < 0) return
  list.splice(before ? to : to + 1, 0, srcId)
  selectedIds.value = list
}
function isDropTarget(id: number, before: boolean): boolean {
  return dropInfo.value?.id === id && dropInfo.value.before === before
}
function clearDrag() {
  dragId.value = null
  dropInfo.value = null
}

/**
 * 保存 = 整体覆盖写（PUT /admin/showcase）。
 * 遇 STEP_UP_REQUIRED 不自己弹框：本页已有统一的动作级再验链路（ArtistManage 的 StepUpDialog），
 * 这里按普通提示收口，由管理员重新验证后再点保存——比在这个卡片里再养一套弹窗链可靠。
 */
async function save() {
  saving.value = true
  try {
    const res = await adminApi.saveShowcase(selectedIds.value)
    ElMessage.success(t('admin.showcase.savedToast', { n: res.count }))
    await load()
  } catch (err) {
    const apiErr = err as ApiError
    if (apiErr?.code === 'STEP_UP_REQUIRED') {
      ElMessage.warning(t('admin.showcase.stepUpRequired'))
      return
    }
    // 超限/重复/画师不存在：后端 400 带 code，http.ts 已按 errors.<code> 翻好，直接显示
    ElMessage.error((err as Error).message)
  } finally {
    saving.value = false
  }
}

/** 未保存就离开页面的兜底提示（只在真会丢改动时挂） */
function onBeforeUnload(e: BeforeUnloadEvent) {
  if (!dirty.value) return
  e.preventDefault()
  e.returnValue = ''
}

onMounted(() => {
  void load()
  window.addEventListener('beforeunload', onBeforeUnload)
})
onUnmounted(() => window.removeEventListener('beforeunload', onBeforeUnload))

defineExpose({ load, selectedIds, selected, candidates, dirty, addCandidate, removeAt, reset, save, onDrop, onDragStart, onDragOver })
</script>

<style scoped>
/* ═══ v88 门户展示位卡片（沿用 ArtistManage.vue 的 .group / .group-head 视觉语言） ═══ */
.showcase-card { margin-top: var(--sp-4, 16px); }

.sc-counter {
  margin-left: var(--sp-2, 8px);
  padding: 4px 8px;
  font-size: 12px; font-weight: 500; color: var(--ink3);
  background: var(--paper2); border-radius: var(--r-s);
}
.sc-counter.full { color: var(--zs); background: var(--zs-t); }

.sc-desc { font-size: 13px; color: var(--ink3); margin: 0 0 var(--sp-3, 12px); max-width: 640px; }

.sc-section-title {
  display: flex; align-items: baseline; gap: var(--sp-2, 8px);
  padding: var(--sp-3, 12px) 0 var(--sp-2, 8px);
  font-size: 14px; font-weight: 600; color: var(--ink);
  border-top: 1px solid var(--line);
}
.sc-hint { font-size: 12px; font-weight: 400; color: var(--ink3); }
.sc-candidates-title { margin-top: var(--sp-3, 12px); }

.sc-empty { padding: var(--sp-3, 12px) 0; font-size: 13px; color: var(--ink3); }

/* ── 已选：可拖拽行 ── */
.sc-list { display: flex; flex-direction: column; gap: var(--sp-1, 4px); }

.sc-item {
  display: flex; align-items: center; gap: var(--sp-2, 8px);
  padding: 8px 12px;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: var(--r-m);
  cursor: grab;
}
.sc-item.dragging { opacity: .5; }
/* 插入位提示：上/下半各画一条朱砂线，告诉管理员会插到前面还是后面 */
.sc-item.drop-before { box-shadow: inset 0 2px 0 var(--zs); }
.sc-item.drop-after { box-shadow: inset 0 -2px 0 var(--zs); }

.sc-grip { flex: none; color: var(--ink3); letter-spacing: -1px; user-select: none; }
.sc-rank {
  flex: none; min-width: 20px; text-align: center;
  font-size: 12px; font-weight: 600; color: var(--ink3);
  background: var(--paper2); border-radius: var(--r-s); line-height: 20px;
}
.sc-identity {
  display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px;
  min-width: 0; overflow-wrap: anywhere;
}
.sc-name { font-size: 14px; font-weight: 600; color: var(--ink); }
.sc-sub { font-size: 12px; color: var(--ink2); background: var(--paper2); padding: 4px 8px; border-radius: var(--r-s); }
.sc-spacer { flex: 1 1 auto; }

/* ── 候选：勾选列表 ── */
.sc-candidates {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(240px, 100%), 1fr));
  gap: var(--sp-2, 8px);
}
.sc-cand {
  display: flex; align-items: center; gap: var(--sp-2, 8px);
  padding: 8px 12px;
  background: var(--paper2);
  border: 1px solid transparent;
  border-radius: var(--r-m);
  cursor: pointer;
  font-size: 13px;
}
.sc-cand:hover { border-color: var(--line); }
.sc-cand.disabled { opacity: .5; cursor: not-allowed; }
.sc-cand-name { font-weight: 600; color: var(--ink); }

/* ── 底部动作行 ── */
.sc-foot {
  display: flex; align-items: center; gap: var(--sp-2, 8px);
  padding-top: var(--sp-3, 12px); margin-top: var(--sp-3, 12px);
  border-top: 1px solid var(--line);
}
.sc-dirty { font-size: 12px; color: var(--zs); }
.sc-saved { font-size: 12px; color: var(--ink3); }

/* 加载失败横幅（与 ArtistManage .load-error-banner 同款） */
.sc-error {
  padding: 12px 16px;
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  background: var(--zs-t); color: var(--zs); border-radius: var(--r-m); font-size: 13px;
}
</style>
