<template>
  <div class="style-manager" v-loading="loading">
    <!-- 顶部工具栏：标题 + 开关 + 状态徽章 ｜ 新建画风主入口 -->
    <div class="style-toolbar">
      <div class="toolbar-left">
        <span class="toolbar-title">{{ $t('styleManage.multiStyle') }}</span>
        <el-switch v-model="multiStyleEnabled" :loading="switchSaving" :aria-label="$t('styleManage.multiStyle')" @change="onMultiStyleChange" />
        <span class="toolbar-status" :class="multiStyleEnabled ? 'status-on' : 'status-off'">
          {{ multiStyleEnabled ? $t('styleManage.toolbarStatusOn') : $t('styleManage.toolbarStatusOff') }}
        </span>
      </div>
      <el-button type="primary" class="create-style-btn" @click="openCreateStyle">
        + {{ $t('styleManage.createStyleBtn') }}
      </el-button>
    </div>
    <p class="toolbar-hint">{{ multiStyleEnabled ? $t('styleManage.multiStyleHintOn') : $t('styleManage.multiStyleHintOff') }}</p>

    <!-- v0.35 补漏 A3: 画风卡片拖拽排序（flex class 放 draggable 自身——v0.26 教训） -->
    <!-- F-09 拆分（施工员戊）：卡片内部（卡头/尺寸区/加购项池）原样搬入 StyleCard，
         本组件仍是唯一状态与写路径持有者（load/M-12 序号守卫、L-13 排序在途锁、dragPayload、CRUD 全在父级） -->
    <SortableList
      v-if="styles.length"
      v-model="styles"
      item-key="id"
      handle=".style-drag-handle"
      ghost-class="ghost"
      :disabled="bringToFrontInFlight"
      class="style-grid"
      @end="onStyleDragEnd"
    >
      <template #item="{ element: style, index }">
        <StyleCard
          :style="style"
          :locked="isLocked(style)"
          :multi-style-enabled="multiStyleEnabled"
          :default-style-id="defaultStyleId"
          :style-count="styles.length"
          :status-options="statusOptions"
          :artworks="artworks"
          :pool-drag-over="poolDragOver"
          :is-first="index === 0"
          :is-last="index === styles.length - 1"
          @move-up="moveStyle(style, -1)"
          @move-down="moveStyle(style, 1)"
          @set-default="setAsDefault(style)"
          @toggle-active="(val: boolean | string | number) => toggleActive(style, val)"
          @edit="openEditStyle(style)"
          @remove="confirmDeleteStyle(style)"
          @add-size="openSizeDialog(style)"
          @sizes-reorder="(sizes: ManagerSizeRow[]) => (style.sizes = sizes)"
          @size-drag-end="onSizeDragEnd(style)"
          @size-drag-over="onSizeDragOver"
          @size-drop="(size: ManagerSizeRow, ev: DragEvent) => onDropToSize(style, size, ev)"
          @set-size-status="(size: ManagerSizeRow, value: 'available' | 'showcase' | 'closed') => setSizeStatus(style, size, value)"
          @preview="(size: ManagerSizeRow) => openPreview(style, size)"
          @edit-size="(size?: ManagerSizeRow) => openSizeDialog(style, size)"
          @remove-size="(size: ManagerSizeRow) => confirmDeleteSize(style, size)"
          @chip-drag-start="(size: ManagerSizeRow, chip: { id: number }, ev: DragEvent) => onChipDragStart(style, size, chip, ev)"
          @chip-drag-end="onCapDragEnd"
          @addon-create="openCreateAddon(style)"
          @addon-import="openImportDialog(style)"
          @cap-drag-start="(sa: ManagerSa, ev: DragEvent) => onCapDragStart(style, sa, ev)"
          @cap-drag-end="onCapDragEnd"
          @cap-settings="(sa: ManagerSa) => openAddonSettings(style, sa)"
          @pool-drag-over="onPoolDragOver"
          @pool-drag-leave="onPoolDragLeave"
          @pool-drop="(ev: DragEvent) => onDropToPool(style, ev)"
        />
      </template>
    </SortableList>
    <!-- 812-B B7: 无画风空态引导 + 直达既有创建入口 -->
    <el-empty v-else-if="!loading" :description="$t('styleManage.styleEmpty')" :image-size="80">
      <div class="style-empty-guide">
        <p class="style-empty-guide-text">{{ $t('styleManage.styleEmptyGuide') }}</p>
        <el-button type="primary" class="style-empty-cta" @click="openCreateStyle">
          {{ $t('styleManage.styleEmptyCta') }}
        </el-button>
      </div>
    </el-empty>

    <!-- REQ-043 I6-a: 画风/尺寸/导入弹窗拆为子组件（纯搬移，零行为变化） -->
    <StyleEditDialog v-model="styleDialogVisible" :style="editingStyle" @saved="load" @cover-saved="onStyleCoverSaved" />
    <SizeEditDialog
      v-model="sizeDialogVisible"
      :style-id="editingSizeStyleId"
      :size="editingSize"
      :artworks="artworks"
      @saved="load"
      @row-patch="onRowPatch"
    />
    <AddonImportDialog v-model="importDialogVisible" :style="importStyle" :templates="addonTemplates" @imported="load" />

    <!-- REQ-036 批A (任务2): [+ 新建增项] 弹窗 —— created=建库+挂载, attached=直接挂载同名库模板 -->
    <AddonCreateDialog
      v-model="createDialogVisible"
      :style-id="createDialogStyleId"
      :templates="addonTemplates"
      @created="onAddonCreated"
      @attached="onAddonAttached"
    />

    <!-- REQ-036 批A (任务5): 预览弹窗 —— 顾客视角只读（状态标签 + 构成 + 合计 + 公式） -->
    <AddonPreviewDialog v-model="previewVisible" :style="previewStyle" :size="previewSize" />

    <!-- REQ-036 批A (任务4): 胶囊三层弹窗 —— 模板级/画风级/尺寸级 + 移除解绑 -->
    <AddonSettingsDialog v-model="settingsVisible" :style="settingsStyle" :sa="settingsSa" @saved="onSettingsSaved" />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import SortableList from '../common/SortableList.vue'
import { artistApi } from '../../api/index'
import type { AddonTemplate } from '../../api/types'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useI18n } from 'vue-i18n'
// REQ-036 批A: 增项直觉化子组件（新建/预览/三层设置）+ SPEC-PRICE-2 共享纯函数
import AddonCreateDialog from './AddonCreateDialog.vue'
import AddonPreviewDialog from './AddonPreviewDialog.vue'
import AddonSettingsDialog from './AddonSettingsDialog.vue'
// REQ-043 I6-a: 画风/尺寸/导入弹窗子组件
import StyleEditDialog from './StyleEditDialog.vue'
import SizeEditDialog from './SizeEditDialog.vue'
import AddonImportDialog from './AddonImportDialog.vue'
// F-09 拆分（施工员戊）: 画风卡片子组件 + 行结构类型单一来源
import StyleCard from './style-manage/StyleCard.vue'
import type { AddonCreatedPayload, ManagerArtwork, ManagerSa, ManagerSizeRow, ManagerStyleRow } from './style-manage/types'
import { addonCategory } from './addon-utils'
import { groupSizeOverrides } from './styleOverrides'
import type { SizeOverrideGroup } from './styleOverrides'

const { t } = useI18n()

const styles = ref<ManagerStyleRow[]>([])
const artworks = ref<ManagerArtwork[]>([]) // 作品集（尺寸图"从作品集挑" + 缩略图解析）
const addonTemplates = ref<AddonTemplate[]>([]) // 增项库全量（A4 导入弹窗候选）
const loading = ref(true)

// ─── v0.35 波1 (F2): 多画风开关 ───
const multiStyleEnabled = ref(false)
const switchSaving = ref(false)

/** 默认画风 = 排序最前的启用画风（动态顺延，与后端公开接口规则一致） */
const defaultStyleId = computed(() => styles.value.find(s => s.is_active)?.id ?? null)

/**
 * 开关关闭时，非默认画风灰色不可编辑（F2 验收 2）
 * WEB-05（波2审计 W1#5）：用户主动停用的画风（is_active=0）不锁——
 * 多画风关闭时若关掉当前默认画风的启用开关，defaultStyleId 会漂移到下一个启用画风，
 * 原判定会让本卡 isLocked 恒真、switch 被禁用无法重开（清单根因）。
 * 豁免规则：非默认画风且 is_active=0 → 视为「用户主动停用」，保持可编辑（switch 可重开）。
 */
function isLocked(style: ManagerStyleRow) {
  if (multiStyleEnabled.value) return false
  if (style.id === defaultStyleId.value) return false
  if (!style.is_active) return false // WEB-05: 主动停用的画风必须能重开
  return true
}

/**
 * 多画风开关（SPEC-PRICE-2 防呆）：
 * - 关闭时若只剩最后一个启用画风 → 拦截（关了也没有可切换的默认，徒增困惑）
 * - 关闭成功后默认画风（首个启用）自动置顶
 */
async function onMultiStyleChange(val: string | number | boolean) {
  if (!val) {
    const enabled = styles.value.filter(s => !!s.is_active)
    if (enabled.length <= 1) {
      ElMessage.warning(t('styleManage.multiStyleLastGuard'))
      multiStyleEnabled.value = true // 回滚开关
      return
    }
  }
  switchSaving.value = true
  try {
    await artistApi.updateProfile({ multiStyleEnabled: !!val })
    if (!val) {
      const def = styles.value.find(s => !!s.is_active)
      if (def && styles.value[0]?.id !== def.id) await bringToFront(def)
    }
  } catch (err) {
    multiStyleEnabled.value = !val // 回滚开关
    ElMessage.error((err as Error).message)
  } finally {
    switchSaving.value = false
  }
}

/** 把指定画风移到数组首位并持久化 sort_order（设为默认 / 默认自动置顶共用）。
 *  独立啄虫审查 P2-3：原实现无排序在途锁——逐条 PUT 期间并发触发会就地改写数组，
 *  与拖拽/置顶锁同口径：在途直接拒绝（false）；失败 load() 回滚并返回 false。 */
async function bringToFront(style: ManagerStyleRow): Promise<boolean> {
  if (reordering.value) return false // P2-3: 排序在途锁，绝不与拖拽/置顶并发写
  const idx = styles.value.findIndex(s => s.id === style.id)
  if (idx < 0) return false
  if (idx === 0) return true // 已在首位：幂等成功，不发请求
  bringToFrontInFlight.value = true
  try {
    const [moved] = styles.value.splice(idx, 1)
    styles.value.unshift(moved)
    const snapshot = styles.value.map(s => ({ id: s.id, sort_order: s.sort_order }))
    for (let i = 0; i < snapshot.length; i++) {
      if (snapshot[i].sort_order !== i) {
        await artistApi.updateArtStyle(snapshot[i].id, { sort_order: i })
        const cur = styles.value.find(s => s.id === snapshot[i].id)
        if (cur) cur.sort_order = i
      }
    }
    return true
  } catch (err) {
    ElMessage.error((err as Error).message)
    await load() // 回滚前端顺序
    return false
  } finally {
    bringToFrontInFlight.value = false
  }
}

/** 设为默认（仅多画风关闭时可见）：停用画风拦截并提示；启用画风置顶后生效。
 *  P2-3：只在 bringToFront 真成功时弹成功提示，失败绝不弹假成功。 */
async function setAsDefault(style: ManagerStyleRow) {
  if (!style.is_active) {
    ElMessage.warning(t('styleManage.inactiveCannotBeDefault'))
    return
  }
  const ok = await bringToFront(style)
  if (ok === true) ElMessage.success(t('styleManage.defaultChanged'))
}

// ─── v0.35 补漏 A3 / REQ-046 W2: 拖拽与键盘排序（最新顺序串行落库，不丢弃在途连续调序） ───
// 旧版 L-13 遇并发直接 load() 会把用户刚完成的第二次排序回滚成旧顺序；
// 现改为「在途串行 + pending 标记合并」：循环按每轮起始快照逐条 PUT，一旦有更新的调序立刻跳出并以最新顺序重跑一轮。
const bringToFrontInFlight = ref(false)
const styleSaveInFlight = ref(false)
let styleSavePending = false
const sizeSaveInFlight = new Set<number>()
const sizeSavePending = new Set<number>()
const activeSizeSaves = ref(0)
const reordering = computed(() => bringToFrontInFlight.value || styleSaveInFlight.value || activeSizeSaves.value > 0)

/** 画风卡片拖拽/键盘结束 — 逐条 PUT sort_order（后端无批量 reorder 端点），连续调序以最后一次为准 */
async function onStyleDragEnd() {
  if (bringToFrontInFlight.value) { await load(); return }
  if (styleSaveInFlight.value) {
    styleSavePending = true
    return
  }
  styleSaveInFlight.value = true
  try {
    do {
      styleSavePending = false
      const snapshot = styles.value.map(s => ({ id: s.id }))
      for (let i = 0; i < snapshot.length; i++) {
        await artistApi.updateArtStyle(snapshot[i].id, { sort_order: i })
        if (styleSavePending) break // 已有更新排序，放弃旧轮剩余写入并按最新顺序重跑
        const cur = styles.value.find(s => s.id === snapshot[i].id)
        if (cur) cur.sort_order = i
      }
    } while (styleSavePending)
    ElMessage.success(t('tiers.reorderSaved'))
  } catch (err) {
    ElMessage.error((err as Error).message)
    await load() // 回滚前端顺序
  } finally {
    styleSavePending = false
    styleSaveInFlight.value = false
  }
}

/** REQ-045 S03Touch：触屏/键盘 ↑↓ 调序 — 先就地换位，再复用拖拽同一条串行持久化队列 */
async function moveStyle(style: ManagerStyleRow, dir: -1 | 1) {
  if (bringToFrontInFlight.value) return
  const idx = styles.value.findIndex(s => s.id === style.id)
  const target = idx + dir
  if (idx < 0 || target < 0 || target >= styles.value.length) return
  styles.value.splice(target, 0, ...styles.value.splice(idx, 1))
  await onStyleDragEnd()
}

/** 尺寸行拖拽/键盘结束 — 逐条 PUT sort_order，按画风维度串行合并连续调序 */
async function onSizeDragEnd(style: ManagerStyleRow) {
  // style_sizes 与 art_styles 相互独立，bringToFront 在途时不得静默丢弃尺寸排序保存
  const styleId = style.id
  if (sizeSaveInFlight.has(styleId)) {
    sizeSavePending.add(styleId)
    return
  }
  sizeSaveInFlight.add(styleId)
  activeSizeSaves.value++
  let styleMissing = false
  try {
    do {
      sizeSavePending.delete(styleId)
      const currentStyle = styles.value.find(s => s.id === styleId)
      if (!currentStyle) {
        styleMissing = true
        break
      }
      const snapshot = currentStyle.sizes.map(s => ({ id: s.id }))
      for (let i = 0; i < snapshot.length; i++) {
        await artistApi.updateStyleSize(styleId, snapshot[i].id, { sort_order: i })
        if (sizeSavePending.has(styleId)) break
        const latestStyle = styles.value.find(s => s.id === styleId)
        const cur = latestStyle?.sizes.find(s => s.id === snapshot[i].id)
        if (cur) cur.sort_order = i
      }
    } while (sizeSavePending.has(styleId))
    if (!styleMissing) ElMessage.success(t('tiers.reorderSaved'))
  } catch (err) {
    ElMessage.error((err as Error).message)
    await load()
  } finally {
    sizeSavePending.delete(styleId)
    sizeSaveInFlight.delete(styleId)
    activeSizeSaves.value--
  }
}

// ─── 画风 CRUD（表单/封面上传/保存已拆入 StyleEditDialog，此处只保留弹窗开关） ───
const styleDialogVisible = ref(false)
const editingStyle = ref<ManagerStyleRow | null>(null) // 编辑对象；null = 新建

function openCreateStyle() {
  editingStyle.value = null
  styleDialogVisible.value = true
}

function openEditStyle(style: ManagerStyleRow) {
  editingStyle.value = style
  styleDialogVisible.value = true
}

/** #145 条目 2：封面即时 PUT 成功后回写列表行——重开弹窗按旧 props 初始化会把旧封面写回，新文件成孤儿 */
function onStyleCoverSaved({ id, cover }: { id: number; cover: string | null }) {
  const style = styles.value.find((s) => s.id === id)
  if (style) style.cover_image = cover
}

async function toggleActive(style: ManagerStyleRow, val: boolean | string | number) {
  try {
    await artistApi.updateArtStyle(style.id, { is_active: val as boolean })
    style.is_active = val ? 1 : 0
  } catch (err) {
    ElMessage.error((err as Error).message)
  }
}

async function confirmDeleteStyle(style: ManagerStyleRow) {
  try {
    await ElMessageBox.confirm(
      t('styleManage.styleDeleteConfirm', { name: style.name }),
      t('styleManage.confirmTitle'),
      { type: 'warning', confirmButtonText: t('common.confirm'), cancelButtonText: t('common.cancel') }
    )
  } catch { return }
  try {
    await artistApi.deleteArtStyle(style.id)
    ElMessage.success(t('styleManage.styleDeleted'))
    await load()
  } catch (err) {
    ElMessage.error((err as Error).message)
  }
}

// ─── v0.35 波1 (F1): 尺寸 CRUD（表单/图上传/作品集挑选/保存已拆入 SizeEditDialog） ───
const sizeDialogVisible = ref(false)
const editingSizeStyleId = ref<number | undefined>(undefined) // 尺寸弹窗所属画风（与画风弹窗的 editingStyle 区分）
const editingSize = ref<ManagerSizeRow | null>(null) // 编辑对象；null = 新建

function openSizeDialog(style: ManagerStyleRow, size?: ManagerSizeRow) {
  editingSizeStyleId.value = style.id
  editingSize.value = size || null
  sizeDialogVisible.value = true
}

/** 把即时保存的结果同步到列表（避免整体重载） */
function patchSizeRow(styleId: number, sizeId: number, patch: Record<string, unknown>) {
  const style = styles.value.find(s => s.id === styleId)
  if (!style) return
  const size = style.sizes.find(s => s.id === sizeId)
  if (size) Object.assign(size, patch)
}

/** SizeEditDialog 即时保存（上传/挑图/移除）成功后回写列表行，避免整体重载 */
function onRowPatch({ styleId, sizeId, patch }: { styleId: number; sizeId: number; patch: Record<string, unknown> }) {
  patchSizeRow(styleId, sizeId, patch)
}

async function confirmDeleteSize(style: ManagerStyleRow, size: ManagerSizeRow) {
  try {
    await ElMessageBox.confirm(
      t('styleManage.sizeDeleteConfirm', { name: size.name }),
      t('styleManage.confirmTitle'),
      { type: 'warning', confirmButtonText: t('common.confirm'), cancelButtonText: t('common.cancel') }
    )
  } catch { return }
  try {
    await artistApi.deleteStyleSize(style.id, size.id)
    ElMessage.success(t('styleManage.sizeDeleted'))
    await load()
  } catch (err) {
    ElMessage.error((err as Error).message)
  }
}

// ─── v0.35 补漏 A4: 从增项库导入（已拆入 AddonImportDialog，此处只保留弹窗开关） ───
const importDialogVisible = ref(false)
const importStyle = ref<ManagerStyleRow | null>(null)

function openImportDialog(style: ManagerStyleRow) {
  importStyle.value = style
  importDialogVisible.value = true
}

// ─── REQ-036 批A: 加购项池 + 拖拽 + 三态 + 摘要 + 弹窗（直觉化重构，替换 v0.35 A4/A5 行内交互） ───

/** 尺寸三态选项（SPEC-PRICE-2：后端真实枚举 available/showcase/closed，落库持久化） */
const statusOptions = computed<Array<{ value: 'available' | 'showcase' | 'closed'; label: string }>>(() => [
  { value: 'available', label: t('styleManage.sizeStatusOpen') },
  { value: 'showcase', label: t('styleManage.sizeStatusShow') },
  { value: 'closed', label: t('styleManage.sizeStatusClose') }
])

/** 三态切换：即时 PUT display_status 落库；失败回滚显示 */
async function setSizeStatus(style: ManagerStyleRow, size: ManagerSizeRow, value: 'available' | 'showcase' | 'closed') {
  const prev = size.display_status
  size.display_status = value // 乐观更新
  try {
    await artistApi.updateStyleSize(style.id, size.id, { display_status: value })
    ElMessage.success(t('common.saved'))
  } catch (err) {
    size.display_status = prev
    ElMessage.error((err as Error).message)
  }
}

/** 02H 单选约束（用户原话「用途、加急分别只能选一个」）：新建/导入把 usage/rush 挂进画风时，
 *  顺带把同画风其他同类项 is_enabled=false。返回 setStyleAddons items（目标 enabled + 其他同类 false）；add 类不互斥。
 *  ⚠ 适用范围仅限「目标模板 id 已知」的新建/导入路径：setStyleAddons 载荷只认模板 id。
 *  孤儿行（addon_template_id=null）的启用与互斥一律走 F0192 saveAddonSettings（按行 id、服务端推导），
 *  见 onDropToSize 注释；此处收窄为 number 就是为了从类型上堵死「把 null 当模板 id 回传」的老坑（F0190/F0191）。 */
function mutexAddonItems(style: ManagerStyleRow, targetSa: { id: number; addon_template_id: number; template_category?: string | null; is_enabled?: number | boolean }) {
  const cat = addonCategory(targetSa)
  if (cat === 'add') return null
  // 孤儿兄弟行无模板 id 可上送，不在此载荷里（它们的互斥同样由服务端 saveAddonSettings 负责）
  const items = style.addons
    .filter(sa => sa.id !== targetSa.id && sa.addon_template_id != null && addonCategory(sa) === cat && !!sa.is_enabled)
    .map(sa => ({ addon_template_id: sa.addon_template_id as number, is_enabled: false }))
  if (!items.length) return null
  return [{ addon_template_id: targetSa.addon_template_id, is_enabled: true }, ...items]
}

// ─── 新建增项（任务2）：表单 created → 建模板 + 挂本画风；attached → 直接挂载同名库模板 ───
const createDialogVisible = ref(false)
const createDialogStyleId = ref<number | undefined>(undefined)

function openCreateAddon(style: ManagerStyleRow) {
  createDialogStyleId.value = style.id
  createDialogVisible.value = true
}

/** created：库中无同名 → 新建模板并挂到本画风（自动沉淀） */
async function onAddonCreated(payload: AddonCreatedPayload) {
  const styleId = createDialogStyleId.value
  if (!styleId || !payload?.name) return
  try {
    const tpl = await artistApi.createAddonTemplate(payload)
    // 单选约束：新建用途/加急默认启用 → 同画风其他同类画风级停用（读真实 category）
    const styleObj = styles.value.find(s => s.id === styleId)
    const mutex = styleObj ? mutexAddonItems(styleObj, { id: -1, addon_template_id: tpl.id, template_category: payload.category, is_enabled: true }) : null
    if (mutex) { await artistApi.setStyleAddons(styleId, mutex) }
    await artistApi.setStyleAddons(styleId, [{ addon_template_id: tpl.id, is_enabled: true }])
    ElMessage.success(t('styleManage.addonCreatedAttached'))
    await load()
  } catch (err) {
    ElMessage.error((err as Error).message)
  }
}

/** attached：库中已有同名 → 直接挂载该模板 */
async function onAddonAttached({ templateId }: { templateId: number }) {
  const styleId = createDialogStyleId.value
  if (!styleId || !templateId) return
  try {
    await artistApi.setStyleAddons(styleId, [{ addon_template_id: templateId, is_enabled: true }])
    ElMessage.success(t('styleManage.addonAttached'))
    await load()
  } catch (err) {
    ElMessage.error((err as Error).message)
  }
}

// ─── 预览弹窗（任务5）：顾客视角只读 ───
const previewVisible = ref(false)
const previewStyle = ref<ManagerStyleRow | null>(null)
const previewSize = ref<ManagerSizeRow | null>(null)

function openPreview(style: ManagerStyleRow, size: ManagerSizeRow) {
  previewStyle.value = style
  previewSize.value = size
  previewVisible.value = true
}

// ─── 三层设置弹窗（任务4）───
const settingsVisible = ref(false)
const settingsStyle = ref<ManagerStyleRow | null>(null)
const settingsSa = ref<ManagerSa | null>(null)

function openAddonSettings(style: ManagerStyleRow, sa: ManagerSa) {
  settingsStyle.value = style
  settingsSa.value = sa
  settingsVisible.value = true
}

function onSettingsSaved() {
  load()
}

// ─── 拖拽（任务3，原生 HTML5 drag）：池 → 尺寸行 = 启用；摘要 chip → 池 = 停用 ───
// （拖拽载荷与放置结果都在父级：StyleCard 只把原生事件原样上报，DRAG_MIME 判定单源）
const dragPayload = ref<{ styleId: number; saId: number; fromSizeId: number | null } | null>(null) // { styleId, saId, fromSizeId|null }
const poolDragOver = ref(false)
const DRAG_MIME = 'text/x-addon-sa'

function onCapDragStart(style: ManagerStyleRow, sa: ManagerSa, e: DragEvent) {
  dragPayload.value = { styleId: style.id, saId: sa.id, fromSizeId: null }
  e.dataTransfer!.effectAllowed = 'copy'
  e.dataTransfer!.setData(DRAG_MIME, String(sa.id))
}

/** 摘要 chip 拖拽：记录来源尺寸，drop 到池 = 停用该尺寸 */
function onChipDragStart(style: ManagerStyleRow, size: ManagerSizeRow, chip: { id: number }, e: DragEvent) {
  dragPayload.value = { styleId: style.id, saId: chip.id, fromSizeId: size.id }
  e.dataTransfer!.effectAllowed = 'move'
  e.dataTransfer!.setData(DRAG_MIME, String(chip.id))
}

function onCapDragEnd() {
  dragPayload.value = null
}

/** 尺寸行 dragover：仅接受增项拖拽（避免干扰 vuedraggable 排序） */
function onSizeDragOver(e: DragEvent) {
  if (e.dataTransfer!.types.includes(DRAG_MIME)) e.preventDefault()
}

function onPoolDragOver(e: DragEvent) {
  if (e.dataTransfer!.types.includes(DRAG_MIME)) {
    e.preventDefault()
    poolDragOver.value = true
  }
}
function onPoolDragLeave() { poolDragOver.value = false }

/**
 * 拖到尺寸行 = 启用该尺寸（仅决定启用，不动价格；已启用 → 提示不重复）
 * WEB-06（波2审计 W1#6）三项修复：
 * ①「已启用」判定与 StyleCard.sizeSummary 同口径（画风级 is_enabled && 尺寸级 !is_hidden），
 *    避免画风级已停用时命中「已启用」误提示但实际未启用（清单根因①③）。
 * ②所有早退分支主动清 dragPayload/poolDragOver——摘要 chip 补了 dragend 上报（StyleCard 侧），
 *    但早退若不主动清仍会污染后续排序拖拽（清单根因②）。
 *
 * CONTRACT-1/XVB-2（交叉审计）：画风级启用 + 同类互斥收敛到 F0192 单端点的**服务端单源**。
 * 旧实现由前端拼 setStyleAddons 载荷，有两个结构性缺口：
 * - 孤儿行（addon_template_id=null，模板已删的快照行）没有模板 id 可上送 —— 既无法启用自己，
 *   也漏停「同类的启用态孤儿行」，与仓库自己钉死的服务端不变量相反（style-addon-settings.test.ts TC-F1-05）；
 * - 互斥停用（setStyleAddons）与尺寸覆盖（setSizeOverrides）是两次独立写，第二步失败得靠反向补偿尽量还原。
 * saveAddonSettings 是单事务全成全败，互斥由 disableMutexSiblingAddons 按**行 id**推导（类别读库内快照，含孤儿行），
 * 上述两个缺口一起消失。松手即变更，故无条件提交——不要照搬 AddonSettingsDialog 的「零 diff 短路」。
 */
async function onDropToSize(style: ManagerStyleRow, size: ManagerSizeRow, _e: DragEvent) {
  const payload = dragPayload.value
  const clearDrag = () => { dragPayload.value = null; poolDragOver.value = false }
  if (!payload || payload.styleId !== style.id) { clearDrag(); return }
  if (payload.fromSizeId === size.id) { clearDrag(); return } // 从本尺寸拖回 → 无操作
  const sa = style.addons.find(s => s.id === payload.saId)
  if (!sa) { clearDrag(); return }
  const ov = size._overrides || {}
  // WEB-06 ①：与 StyleCard.sizeSummary 同口径（画风级启用 && 尺寸级未隐藏）
  if (!!sa.is_enabled && !ov[sa.id]?.is_hidden) {
    ElMessage.info(t('styleManage.addonAlreadyEnabled', { name: sa.template_name, size: size.name }))
    clearDrag()
    return
  }
  try {
    // 画风级启用 + 本尺寸取消隐藏，一次事务提交（服务端顺带停用同类其他行，含孤儿行）
    const res = await artistApi.saveAddonSettings(style.id, {
      styleAddonId: sa.id,
      styleEnabled: true,
      sizeOverrides: [{ sizeId: size.id, priceOverride: ov[sa.id]?.price_override ?? null, isHidden: false }]
    })
    // 聚合结果即服务端真相：整体替换本画风增项行（含被服务端停用的同类兄弟），本地不再自算互斥
    style.addons = res.addons
    if (!size._overrides) size._overrides = {}
    size._overrides[sa.id] = { price_override: ov[sa.id]?.price_override ?? null, is_hidden: false }
    ElMessage.success(t('styleManage.addonEnabled', { size: size.name, name: sa.template_name }))
  } catch (err) {
    // 单事务无部分写入，无需反向补偿；重载只为把可能已陈旧的本地快照拉回服务端真相
    await load()
    ElMessage.error((err as Error).message)
  } finally {
    clearDrag()
  }
}

/** 拖回池 = 停用（来源尺寸记录在 fromSizeId） */
async function onDropToPool(style: ManagerStyleRow, _e: DragEvent) {
  const payload = dragPayload.value
  if (!payload || payload.styleId !== style.id) return
  if (!payload.fromSizeId) { dragPayload.value = null; return } // 池 → 池 = 无操作
  const size = style.sizes.find(s => s.id === payload.fromSizeId)
  const sa = style.addons.find(s => s.id === payload.saId)
  if (!size || !sa) { dragPayload.value = null; poolDragOver.value = false; return }
  const ov = size._overrides || {}
  try {
    await artistApi.setSizeOverrides(style.id, size.id, [{ style_addon_id: sa.id, price_override: ov[sa.id]?.price_override ?? null, is_hidden: true }])
    if (!size._overrides) size._overrides = {}
    size._overrides[sa.id] = { price_override: ov[sa.id]?.price_override ?? null, is_hidden: true }
    ElMessage.success(t('styleManage.addonDisabled', { size: size.name, name: sa.template_name }))
  } catch (err) {
    ElMessage.error((err as Error).message)
  } finally {
    dragPayload.value = null
    poolDragOver.value = false
  }
}

/** 预载各尺寸覆盖 → size._overrides = { [styleAddonId]: { price_override, is_hidden } }
 *  M-12（审计 260830）：写回绑定发起它的那次加载序号——晚到的预载不得写进已被新加载替换的孤儿对象
 *  （报告点名的 _overrides 残缺根因）。
 *  N×M 消除：原逐 画风×尺寸 各发一个 GET（audit-260830 遗留待办），现改走 GET /artist/art-styles/overrides
 *  一次取全量，再按 style_size_id 分组回填；失败降级与旧逐尺寸 catch 一致（全部空覆盖，不弹错、不阻塞 load） */
async function preloadOverrides(styleList: ManagerStyleRow[], seq: number) {
  const allSizes = styleList.flatMap(style => style.sizes || [])
  let grouped: Map<number, SizeOverrideGroup> = new Map()
  try {
    grouped = groupSizeOverrides(await artistApi.getAllSizeOverrides())
  } catch {
    // 批量端点失败：所有尺寸按空覆盖处理（弹窗/摘要回落到画风级口径），不打扰用户
  }
  if (seq !== loadSeq) return // 晚到即丢弃：不写孤儿对象（M-12）
  for (const size of allSizes) {
    size._overrides = {}
    const group = grouped.get(size.id)
    if (group) Object.assign(size._overrides, group)
  }
}

// ─── 初始化 ───
// M-12（审计 260830）: load 序号守卫——8 处变更路径 + 弹窗 @saved + reload 并发触发 load() 时，
// 晚到的旧响应不得整体覆盖新数据；预载随同一序号绑定，防写回孤儿对象
let loadSeq = 0
async function load() {
  const mySeq = ++loadSeq
  loading.value = true
  try {
    const [styleList, profile, artworkList, templates] = await Promise.all([
      artistApi.getArtStyles(),
      artistApi.getProfile(),
      artistApi.getArtworks(),
      artistApi.getAddonTemplates()
    ])
    if (mySeq !== loadSeq) return // 晚到即旧快照，整体丢弃
    styles.value = styleList as unknown as ManagerStyleRow[]
    multiStyleEnabled.value = !!profile.multi_style_enabled
    artworks.value = artworkList
    addonTemplates.value = templates
    await preloadOverrides(styles.value, mySeq) // REQ-036: 预载覆盖（池/摘要/弹窗依赖 size._overrides）
  } catch (err) {
    if (mySeq !== loadSeq) return
    ElMessage.error((err as Error).message)
  } finally {
    if (mySeq === loadSeq) loading.value = false // 过期响应不得提前熄灭新请求的 loading
  }
}

onMounted(load)

// REQ-036 批A (任务1-1): 暴露 reload —— TierManage 切回「画风与价格」tab 时调用，修复增项库建模板后切回不刷新
defineExpose({ reload: load })
</script>

<style scoped>
/* ═══ 顶部工具栏：标题+开关+状态徽章 ｜ 新建画风主入口 ═══ */
.style-toolbar {
  display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap;
  margin-bottom: 8px; padding: 16px 20px;
  background: var(--card); border: 1px solid var(--line); border-radius: var(--r-l);
}
.toolbar-left { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; }
.toolbar-title { font-size: calc(var(--font-scale, 1) * 16px); font-weight: 700; color: var(--ink); font-family: var(--f-d); }
/* 状态徽章：开=石绿软底 / 关=藤黄软底（语义色一眼可辨） */
.toolbar-status {
  font-size: calc(var(--font-scale, 1) * 12px); font-weight: 600;
  padding: 4px 12px; border-radius: var(--r-pill);
}
.toolbar-status.status-on { background: var(--sl-t); color: var(--sl); }
.toolbar-status.status-off { background: var(--th-t); color: var(--th); }
/* 新建画风：页面唯一最强主操作 */
.create-style-btn { font-size: calc(var(--font-scale, 1) * 15px); font-weight: 600; padding: 12px 24px; height: auto; }
.toolbar-hint { font-size: calc(var(--font-scale, 1) * 12px); color: var(--ink2); margin: 0 0 16px; line-height: 1.6; padding: 0 4px; }

/* 812-B B7: 无画风空态引导 */
.style-empty-guide { display: flex; flex-direction: column; align-items: center; gap: 12px; }
.style-empty-guide-text { margin: 0; font-size: calc(var(--font-scale, 1) * 13px); color: var(--ink2); line-height: 1.5; }
.style-empty-cta { font-size: calc(var(--font-scale, 1) * 14px); font-weight: 600; }

/* 分栏阈值 680px：宽屏才分两列，避免单块过窄；
   824 响应式巡逻：minmax 下限取 min(680px,100%)——容器不足 680 时列宽跟容器缩，
   防卡片硬撑 680 溢出裁切（768 实测删除钮被切） */
.style-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(680px, 100%), 1fr)); gap: 20px; align-items: start; }
@media (max-width: 760px) { .style-grid { grid-template-columns: 1fr; } }
/* A3: 拖拽幽灵（画风栅格一层；尺寸行一层随 StyleCard 各自持有） */
.ghost { opacity: 0.4; }

.addon-tpl-name { font-size: calc(var(--font-scale, 1) * 14px); font-weight: 500; color: var(--ink); }
</style>
