<template>
  <div class="workflow-editor" :class="{ 'workflow-editor--min-stages': atMinStages }" v-loading="loading">
    <!-- 加载失败错误态 + 重试（不再 toast 后显示空列表） -->
    <div v-if="loadFailed" class="module-error">
      <span>{{ $t('workflow.loadFailed') }}</span>
      <el-button size="small" @click="load">{{ $t('dashboard.retry') }}</el-button>
    </div>
    <template v-else>
      <!-- 流程列表 -->
      <div class="list-header">
        <h4 class="section-title">{{ $t('workflow.stageList') }}</h4>
        <el-button text size="small" @click="showHelp = true">{{ $t('workflow.helpBtn') }}</el-button>
      </div>
      <StageListView
        :stages="stages" :readonly="mode === 'template' || readonly"
        @reorder="onReorder" @add="onAdd" @rename="onRename"
        @update-desc="onUpdateDesc" @update-speech="onUpdateSpeech"
        @toggle-pay="onTogglePay" @delete="onDelete"
      />
      <p v-if="atMinStages && stages.length > 0 && mode !== 'template' && !readonly" class="min-stages-hint">
        {{ $t('workflow.minStagesHint', { min: MIN_WORKFLOW_STAGES }) }}
      </p>

      <!-- 比例条（只读态隐藏交互滑块，保留下方流程全览展示比例） -->
      <template v-if="!readonly">
        <h4 class="section-title" style="margin-top: 20px">{{ $t('workflow.paymentBar') }}</h4>
        <PaymentBar :stages="stages" @change="onBarChange" @detach="onDetach" />

        <!-- 保存比例 -->
        <div class="save-row" v-if="dirtyNodes.length > 0">
          <el-button type="primary" size="small" @click="savePayment" :loading="saving">
            {{ $t('workflow.savePayment') }}
          </el-button>
          <span class="dirty-hint">{{ $t('workflow.unsaved') }}</span>
        </div>
      </template>

      <!-- 流程全览 -->
      <h4 class="section-title" style="margin-top: 20px">{{ $t('workflow.overview') }}</h4>
      <WorkflowOverviewStrip :stages="stages" />

      <!-- 恢复默认（仅画师端） -->
      <div v-if="mode === 'artist' && !readonly" class="reset-row">
        <el-button size="small" type="danger" plain @click="onReset">{{ $t('workflow.reset') }}</el-button>
      </div>

      <!-- 使用说明弹窗 -->
      <el-dialog v-model="showHelp" :title="$t('workflow.helpTitle')" width="480px">
        <ul class="help-body">
          <li v-for="(line, i) in $tm('workflow.helpLines')" :key="i">{{ line }}</li>
        </ul>
      </el-dialog>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage, ElMessageBox } from 'element-plus'
import { artistApi, adminApi } from '../../api/index'
import type { DefaultWorkflowNode, WorkflowResult, SavePaymentResult } from '../../api/types'
import { MIN_BP, TOTAL_BP, MAX_INSTALLMENTS, NEW_BP } from '../../constants/workflow'
import StageListView from './StageListView.vue'
import PaymentBar from './PaymentBar.vue'
import WorkflowOverviewStrip from '../shared/WorkflowOverviewStrip.vue'

/** 编辑器内流程节点（前端 camelCase 形态；basisPoints 非收款节点为 null） */
interface EditorStage {
  id: number
  name: string
  description: string | null
  sortOrder: number
  takesPayment: boolean
  basisPoints: number | null
  isFinal: boolean
  speechTemplate: string | null
  randomTemplate?: boolean
}

const props = defineProps({
  /** null = 画师自己; 数字 = 管理员编辑该画师 */
  artistId: { type: [Number, null], default: null },
  /** 'artist' | 'admin' | 'template' */
  mode: { type: String, default: 'artist' },
  /** 只读模式（如无 artists:manage 权限的子管理员查看画师流程） */
  readonly: { type: Boolean, default: false }
})

const { t } = useI18n()
const loading = ref(false)
/** 流程加载失败（独立错误态 + 重试，不再 toast 后显示空列表） */
const loadFailed = ref(false)
const saving = ref(false)
const stages = ref<EditorStage[]>([])
const dirtyNodes = ref<Array<{ id: number; basisPoints: number }>>([])
const showHelp = ref(false)

// API 分发：画师端 / 管理员端 / 默认模板
// 默认模板行 → 前端 stages 映射（P1-7: isFinal = 最后一个收款节点）
function mapTemplateRows(rows: Array<DefaultWorkflowNode & { speech_template?: string | null }> | null | undefined) {
  const list = (rows || []).map(x => ({
    id: x.id, name: x.name, description: x.description, sortOrder: x.sort_order,
    takesPayment: !!x.takes_payment, basisPoints: x.basis_points as number | null, isFinal: false,
    speechTemplate: x.speech_template ?? ''
  }))
  const payNodes = list.filter(s => s.takesPayment)
  if (payNodes.length > 0) payNodes[payNodes.length - 1].isFinal = true
  return { stages: list }
}

// 后端仅提供默认模板的整体 PUT（无逐节点 API）——管理员默认流程编辑器
// 采用「本地编辑 + 整体保存」：每次操作本地改 stages 后立即 saveTemplateAll()，
// 由后端 updateDefaultTemplate 校验兜底（SUM_NOT_100 / BP_TOO_LOW / NO_PAYMENT_NODE）。
// 至少保留接单、制作与交付三个节点。
const MIN_WORKFLOW_STAGES = 3
const atMinStages = computed(() => stages.value.length <= MIN_WORKFLOW_STAGES)

const isTemplateAdmin = computed(() => props.mode === 'admin' && !props.artistId)

// 本地临时 id（保存成功后由后端真实 id 覆盖）
let tplTempId = 0
function nextTplId() { return --tplTempId }

// 对齐后端 recalcFinal：尾款 = 10000 - 其他收款节点之和
function recalcFinalLocal() {
  const pays = stages.value.filter(s => s.takesPayment)
  const final = pays[pays.length - 1]
  if (!final) return
  const othersSum = pays.filter(s => s.id !== final.id).reduce((sum, s) => sum + (s.basisPoints || 0), 0)
  final.basisPoints = TOTAL_BP - othersSum
}

// 重算 isFinal（最后一个收款节点）——对齐后端 findFinal
function refreshIsFinalLocal() {
  const pays = stages.value.filter(s => s.takesPayment)
  for (const s of stages.value) s.isFinal = false
  if (pays.length > 0) pays[pays.length - 1].isFinal = true
}

// 整体保存：组装完整 nodes（PUT schema 只收 name/description/takesPayment/basisPoints，
// 非收款节点不传 basisPoints——传 0 会触发 minimum:500 校验失败）
// 保存前统一重算比例守恒（对齐后端 recalcFinal：尾款 = 10000 - 其他收款之和），
// 覆盖「比例条只传非尾款节点、尾款未同步」的场景。
async function saveTemplateAll() {
  recalcFinalLocal()
  refreshIsFinalLocal()
  const nodes = stages.value.map(s => ({
    name: s.name,
    // 后端 schema description 非 nullable：传空串（service 层 '' || null → null）
    description: s.description || '',
    takesPayment: !!s.takesPayment,
    ...(s.takesPayment ? { basisPoints: s.basisPoints ?? 0 } : {})
  }))
  const res = await adminApi.updateDefaultWorkflow(nodes)
  stages.value = mapTemplateRows(res).stages
  dirtyNodes.value = []
  return stages.value
}

// 管理员默认流程：话术保存拦截（后端模板表无 speech 列，PUT schema 拒收）
function templateSpeechBlocked() {
  ElMessage.info(t('workflow.templateNoSpeech'))
}

/** API 适配器统一形状（模板/管理员默认/管理员代编/画师端四分支） */
interface EditorApi {
  get: () => Promise<{ stages: EditorStage[] } | WorkflowResult>
  add: (d: { name: string }) => Promise<unknown>
  update: (id: number, d: { name?: string; description?: string | null; speechTemplate?: string | null; randomTemplate?: boolean; takesPayment?: boolean | string | number }) => Promise<unknown>
  del: (id: number) => Promise<unknown>
  reorder: (ids: number[]) => Promise<WorkflowResult>
  save: (nodes: Array<{ id: number; basisPoints: number }>) => Promise<SavePaymentResult | DefaultWorkflowNode[] | EditorStage[]>
}

/** 比例条覆盖写回默认模板并整体保存（template 与 admin 默认模板模式共用，避免缺 name 触发 400） */
function saveTemplatePayment(nodes: Array<{ id: number; basisPoints: number }>) {
  const overrides = new Map(nodes.map(n => [n.id, n.basisPoints]))
  for (const s of stages.value) {
    if (s.takesPayment) s.basisPoints = overrides.get(s.id) ?? s.basisPoints
  }
  return saveTemplateAll()
}

const api = computed<EditorApi>(() => {
  if (props.mode === 'template') {
    return {
      get: () => adminApi.getDefaultWorkflow().then(mapTemplateRows),
      add: (_d: { name: string }) => Promise.reject(new Error(t('workflow.templateNoAdd'))),
      update: (_id: number, _d: Record<string, unknown>) => Promise.reject(new Error(t('workflow.templateNoEdit'))),
      del: (_id: number) => Promise.reject(new Error(t('workflow.templateNoDelete'))),
      reorder: (_ids: number[]) => Promise.reject(new Error(t('workflow.templateNoReorder'))),
      save: saveTemplatePayment
    }
  }
  if (props.mode === 'admin' && !props.artistId) {
    // 仅 get/save 供 load()/savePayment 复用；结构操作走 handler 的本地分支
    return {
      get: () => adminApi.getDefaultWorkflow().then(mapTemplateRows),
      add: (_d: { name: string }) => Promise.reject(new Error(t('workflow.adminTemplateLocalOnly'))),
      update: (_id: number, _d: Record<string, unknown>) => Promise.reject(new Error(t('workflow.adminTemplateLocalOnly'))),
      del: (_id: number) => Promise.reject(new Error(t('workflow.adminTemplateLocalOnly'))),
      reorder: (_ids: number[]) => Promise.reject(new Error(t('workflow.adminTemplateLocalOnly'))),
      save: saveTemplatePayment
    }
  }
  if (props.artistId) {
    return {
      get: () => adminApi.getArtistWorkflow(props.artistId as number),
      add: (d: { name: string }) => adminApi.adminAddStage(props.artistId as number, d),
      update: (id: number, d: Record<string, unknown>) => adminApi.adminUpdateStage(props.artistId as number, id, d),
      del: (id: number) => adminApi.adminDeleteStage(props.artistId as number, id),
      reorder: (ids: number[]) => adminApi.adminReorderStages(props.artistId as number, ids),
      save: (nodes: Array<{ id: number; basisPoints: number }>) => adminApi.adminSavePayment(props.artistId as number, nodes)
    }
  }
  return {
    get: () => artistApi.getWorkflow(),
    add: (d: { name: string }) => artistApi.addStage(d),
    update: (id: number, d: Record<string, unknown>) => artistApi.updateStage(id, d),
    del: (id: number) => artistApi.deleteStage(id),
    reorder: (ids: number[]) => artistApi.reorderStages(ids),
    save: (nodes: Array<{ id: number; basisPoints: number }>) => artistApi.savePayment(nodes)
  }
})

async function load() {
  loading.value = true
  loadFailed.value = false
  try {
    const res = await api.value.get()
    stages.value = res.stages
  } catch {
    loadFailed.value = true
  }
  finally { loading.value = false }
}

// ─── 即时操作 ───

async function onReorder(orderedIds: number[]) {
  if (isTemplateAdmin.value) {
    try {
      // 本地重排 + 尾款可能易主 → 重算
      const map = new Map(stages.value.map(s => [s.id, s]))
      stages.value = orderedIds.map(id => map.get(id)).filter(Boolean) as EditorStage[]
      recalcFinalLocal()
      refreshIsFinalLocal()
      await saveTemplateAll()
    } catch (err) { ElMessage.error((err as Error).message); await load() }
    return
  }
  try {
    const res = await api.value.reorder(orderedIds)
    stages.value = res.stages
  } catch (err) { ElMessage.error((err as Error).message); await load() }
}

async function onAdd({ name }: { name: string }) {
  if (isTemplateAdmin.value) {
    try {
      // 本地新增：默认不收款，插入到列表末尾（保存后由后端排序）
      stages.value.push({ id: nextTplId(), name, description: '', sortOrder: stages.value.length + 1, takesPayment: false, basisPoints: null, isFinal: false, speechTemplate: '' })
      await saveTemplateAll()
    } catch (err) { ElMessage.error((err as Error).message); await load() }
    return
  }
  try {
    await api.value.add({ name })
    await load()
  } catch (err) { ElMessage.error((err as Error).message) }
}

async function onRename(id: number, name: string) {
  if (isTemplateAdmin.value) {
    try {
      const s = stages.value.find(x => x.id === id)
      if (s) s.name = name
      await saveTemplateAll()
    } catch (err) { ElMessage.error((err as Error).message); await load() }
    return
  }
  try {
    await api.value.update(id, { name })
    await load()
  } catch (err) { ElMessage.error((err as Error).message) }
}

async function onUpdateDesc(id: number, description: string) {
  if (isTemplateAdmin.value) {
    try {
      const s = stages.value.find(x => x.id === id)
      if (s) s.description = description
      await saveTemplateAll()
    } catch (err) { ElMessage.error((err as Error).message); await load() }
    return
  }
  try {
    await api.value.update(id, { description })
    await load()
  } catch (err) { ElMessage.error((err as Error).message) }
}

// plan-node-speech：保存节点话术（PUT 时附带 speechTemplate + randomTemplate 字段，v0.27）
async function onUpdateSpeech(id: number, { speechTemplate, randomTemplate }: { speechTemplate: string; randomTemplate: boolean }) {
  // 管理员默认流程：模板无话术字段（后端表无列 + PUT schema 拒收）→ 诚实拦截
  if (isTemplateAdmin.value) { templateSpeechBlocked(); return }
  try {
    await api.value.update(id, { speechTemplate, randomTemplate })
    await load()
    ElMessage.success(t('workflow.speechSaved'))
  } catch (err) { ElMessage.error((err as Error).message); await load() }
}

async function onTogglePay(id: number, val: boolean | string | number) {
  // R22: 有未保存比例时先自动保存
  if (dirtyNodes.value.length > 0 && !await savePayment()) return
  if (isTemplateAdmin.value) {
    try {
      const s = stages.value.find(x => x.id === id)
      if (!s || s.takesPayment === val) return
      // 对齐后端 updateStage 收款切换：开启从尾款扣；关闭并入尾款
      const pays = stages.value.filter(x => x.takesPayment)
      const final = pays[pays.length - 1]
      if (val) {
        if (s.isFinal) return // 尾款已是收款节点
        if (pays.length >= MAX_INSTALLMENTS) { ElMessage.warning(t('workflow.maxInstallments')); return }
        let newBp = NEW_BP
        if (final && (final.basisPoints as number) - newBp < MIN_BP) newBp = (final.basisPoints as number) - MIN_BP
        if (newBp < MIN_BP) { ElMessage.warning(t('workflow.finalTooLow')); return }
        s.takesPayment = true
        s.basisPoints = newBp
        if (final) final.basisPoints = (final.basisPoints as number) - newBp
      } else {
        if (s.isFinal) { ElMessage.warning(t('workflow.finalCannotDisable')); return }
        if (final && final.id !== s.id) final.basisPoints = (final.basisPoints as number) + (s.basisPoints as number)
        s.takesPayment = false
        s.basisPoints = null
      }
      refreshIsFinalLocal()
      await saveTemplateAll()
    } catch (err) { ElMessage.error((err as Error).message); await load() }
    return
  }
  try {
    await api.value.update(id, { takesPayment: val })
    await load()
  } catch (err) { ElMessage.error((err as Error).message); await load() }
}

async function onDelete(id: number) {
  if (stages.value.length <= MIN_WORKFLOW_STAGES) {
    ElMessage.warning(t('workflow.minStagesGuard', { min: MIN_WORKFLOW_STAGES }))
    return
  }
  if (dirtyNodes.value.length > 0 && !await savePayment()) return
  if (isTemplateAdmin.value) {
    try {
      const s = stages.value.find(x => x.id === id)
      if (!s) return
      if (s.isFinal) { ElMessage.warning(t('workflow.finalCannotDelete')); return }
      // 对齐后端 deleteStage：收款节点比例并入尾款
      if (s.takesPayment) {
        const pays = stages.value.filter(x => x.takesPayment && x.id !== id)
        const final = pays[pays.length - 1]
        if (final) final.basisPoints = (final.basisPoints as number) + (s.basisPoints as number)
      }
      stages.value = stages.value.filter(x => x.id !== id)
      refreshIsFinalLocal()
      await saveTemplateAll()
    } catch (err) { ElMessage.error((err as Error).message); await load() }
    return
  }
  try {
    await api.value.del(id)
    await load()
  } catch (err) { ElMessage.error((err as Error).message) }
}

async function onDetach(id: number) {
  // Q弹拖离 = 关闭收款
  if (dirtyNodes.value.length > 0 && !await savePayment()) return
  if (isTemplateAdmin.value) {
    try {
      const s = stages.value.find(x => x.id === id)
      if (!s || !s.takesPayment) return
      if (s.isFinal) { ElMessage.warning(t('workflow.finalCannotDisable')); return }
      const pays = stages.value.filter(x => x.takesPayment && x.id !== id)
      const final = pays[pays.length - 1]
      if (final) final.basisPoints = (final.basisPoints as number) + (s.basisPoints as number)
      s.takesPayment = false
      s.basisPoints = null
      refreshIsFinalLocal()
      await saveTemplateAll()
      ElMessage.info(t('workflow.detached'))
    } catch (err) { ElMessage.error((err as Error).message); await load() }
    return
  }
  try {
    await api.value.update(id, { takesPayment: false })
    ElMessage.info(t('workflow.detached'))
    await load()
  } catch (err) { ElMessage.error((err as Error).message); await load() }
}

// ─── 比例保存 ───

function onBarChange(nodes: Array<{ id: number; basisPoints: number }>) {
  dirtyNodes.value = nodes
}

async function savePayment() {
  if (dirtyNodes.value.length === 0) return true
  // a1: 重入守卫——比例保存/结构操作并发时不再乱序覆盖 stages
  // F0203: 原静默 return false 会让结构操作被吞且无反馈，这里明确提示用户稍后重试
  if (saving.value) { ElMessage.warning(t('workflow.savingPleaseWait')); return false }
  saving.value = true
  try {
    const res = await api.value.save(dirtyNodes.value)
    stages.value = (res as { stages?: EditorStage[] }).stages || (res as unknown as EditorStage[])
    dirtyNodes.value = []
    ElMessage.success(t('workflow.saved'))
    // 批4 B10（方案 b）：活跃订单存在时后端附 appliesToNewOrdersOnly，提示仅影响新订单
    if ((res as { appliesToNewOrdersOnly?: boolean }).appliesToNewOrdersOnly) ElMessage.info(t('workflow.paymentNewOrdersOnly'))
    return true
  } catch (err) { ElMessage.error((err as Error).message); return false }
  finally { saving.value = false }
}

// 离开页面拦截
function beforeUnload(e: BeforeUnloadEvent) {
  if (dirtyNodes.value.length > 0) { e.preventDefault(); e.returnValue = '' }
}

async function onReset() {
  try {
    await ElMessageBox.confirm(t('workflow.resetConfirm'), t('workflow.reset'), {
      confirmButtonText: t('workflow.reset'),
      cancelButtonText: t('common.cancel'),
      type: 'warning'
    })
  } catch { return }
  loading.value = true
  try {
    const res = await artistApi.resetWorkflow()
    stages.value = res.stages
    dirtyNodes.value = []
    ElMessage.success(t('workflow.resetDone'))
  } catch (err) { ElMessage.error((err as Error).message) }
  finally { loading.value = false }
}

onMounted(() => {
  load()
  window.addEventListener('beforeunload', beforeUnload)
})

onUnmounted(() => window.removeEventListener('beforeunload', beforeUnload))

// issue #53-6：宿主（TierManage）路由离开拦截需要读脏态；保存成功/重置已清 dirty 后即放行
defineExpose({ load, hasUnsavedPayment: () => dirtyNodes.value.length > 0 })
</script>

<style scoped>
/* v0.38 第二批: 纸墨 token（REQ-026） */
.section-title {
  font-size: calc(var(--font-scale, 1) * 14px); font-weight: 600; color: var(--ink);
  margin: 0 0 10px;
}
.save-row { display: flex; align-items: center; gap: 10px; margin-top: 10px; }
.dirty-hint { font-size: calc(var(--font-scale, 1) * 12px); color: var(--th); }
.reset-row { margin-top: 24px; padding-top: 16px; border-top: 1px dashed var(--line); }
.list-header { display: flex; align-items: center; justify-content: space-between; }
.list-header .section-title { margin: 0; }
.min-stages-hint { margin: 8px 0 0; font-size: calc(var(--font-scale, 1) * 12px); color: var(--ink3); }
.workflow-editor--min-stages :deep(.del-btn) { opacity: 0.25; cursor: not-allowed; pointer-events: none; }
.help-body { line-height: 1.9; font-size: calc(var(--font-scale, 1) * 14px); color: var(--ink); margin: 0; padding-left: 20px; }
.help-body li { margin-bottom: 6px; }
/* 加载失败错误态（对齐 dashboard module-error） */
.module-error {
  display: flex; align-items: center; justify-content: center; gap: 10px;
  padding: 24px 0; font-size: calc(var(--font-scale, 1) * 13px); color: var(--ink2);
}
</style>
