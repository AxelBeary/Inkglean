<template>
  <!-- ── 写需求 + 上传（v0.32: 动态步骤号） ── -->
  <div>
    <h3 class="step-title">{{ t('orderForm.step2Title') }}</h3>

    <!-- R58-4: 灵感标签快捷注入（R58-8: 改为画师自定义标签，未设置时不显示） -->
    <div v-if="inspireTags.length" class="inspire-block">
      <span class="inspire-hint">{{ t('orderForm.inspireHint') }}</span>
      <div class="inspire-tags">
        <button v-for="tag in inspireTags" :key="tag" type="button" class="inspire-tag" @click="appendTag(tag)">{{ tag }}</button>
      </div>
    </div>

    <!-- 需求描述 -->
    <el-form-item :label="t('orderForm.descLabel')" prop="description">
      <el-input
        v-model="description" type="textarea" :rows="5"
        :placeholder="t('orderForm.descPlaceholder')" :maxlength="MAX_DESC_LEN" show-word-limit
      />
    </el-form-item>

    <!-- ── 2026-11-29 合规整改 B：出境单独同意（PIPL 39 条）──
         位置：参考图上传控件**上方**（贴着被处理的数据，不是贴着提交按钮）。
         未勾时上传按钮与粘贴入口都禁用（粘贴门禁在 useOrderFormRefPaste 的 enabled）。
         形态：12px --ink3 夹注 + 左侧 2px --line，无底色/无圆角/无阴影，禁用 --zs。 -->
    <el-form-item prop="crossBorderAgreed">
      <div class="ref-consent">
        <el-checkbox v-model="crossBorderAgreed" class="ref-consent-check">
          {{ t('legal.crossBorder.checkbox', { region: regionLabel }) }}
        </el-checkbox>
        <ComplianceNote>
          <!-- 四要素展开只在有接收方邮箱时给：没有邮箱的「行权与撤回」是空头承诺，
               宁可少一行也不显示裸占位符。摘要句本身始终可见。 -->
          <button
            v-if="emailLabel"
            type="button" class="note-summary"
            :aria-expanded="expanded ? 'true' : 'false'"
            @click="expanded = !expanded"
          >
            {{ t('legal.crossBorder.summary', { region: regionLabel }) }}
            <span class="note-caret" :class="{ 'note-caret--open': expanded }" aria-hidden="true">▾</span>
          </button>
          <p v-else class="note-line">{{ t('legal.crossBorder.summary', { region: regionLabel }) }}</p>
          <p v-if="expanded && emailLabel" class="note-expand">
            {{ t('legal.crossBorder.expand', { email: emailLabel }) }}
          </p>
          <p class="note-line">{{ t('legal.referenceHint') }}</p>
          <p v-if="!crossBorderAgreed" class="note-locked">{{ t('legal.crossBorder.uploadLocked') }}</p>
        </ComplianceNote>
      </div>
    </el-form-item>

    <!-- 参考图上传（P1-4: tooltip 显示详细说明） -->
    <el-form-item>
      <template #label>
        <span>{{ t('orderForm.refLabel') }}</span>
        <el-tooltip :content="t('orderForm.refTip')" placement="top">
          <el-icon class="ref-tip-icon"><InfoFilled /></el-icon>
        </el-tooltip>
      </template>
      <!-- v-model:file-list 必须双向：EP 选文件时是整组换数组（uploadFiles.value = [...]），
           单向 :file-list 一断就再也回不到父层——粘贴条目与上限计数都会各算各的。
           未勾出境同意时：触发瓦片上盖一层遮罩（点击给出 uploadLocked 提示），
           before-upload 再兜一道——EP 的 disabled prop 只认表单上下文，不认 el-upload 自身。 -->
      <el-upload
        v-model:file-list="refFileList"
        :auto-upload="true" :http-request="uploadRequest" :before-upload="beforeUpload"
        accept="image/*" list-type="picture-card" :limit="MAX_IMAGE_COUNT"
        :on-exceed="onExceed"
        @dragenter.capture="guardDragEnter"
        @dragover.capture="guardDragOver"
        @drop.capture="guardDrop"
        @keydown.capture="onUploadKeydownCapture"
      >
        <div class="upload-tile">
          <button
            type="button" class="upload-trigger-btn"
            :disabled="!crossBorderAgreed" :aria-disabled="!crossBorderAgreed"
            :aria-label="t('orderForm.refUpload')"
          >
            <el-icon><Plus /></el-icon>
          </button>
          <span
            v-if="!crossBorderAgreed" class="upload-lock-mask"
            @click.stop.prevent="notifyUploadLocked"
          ></span>
        </div>
      </el-upload>
      <p class="paste-hint">{{ t('upload.pasteHint') }}</p>
    </el-form-item>

    <!-- REQ-045 三轨日期：买家可选填期望交付日与显式订单时区（默认留空，不推算设备时区） -->
    <OrderDateTimezoneFields
      v-model:buyer-expected-date="buyerExpectedDate"
      v-model:order-timezone="orderTimezone"
    />

    <!-- 流程与收款预览（R1: 保持原位，增加修改说明告示） -->
    <el-form-item v-if="workflowStages.length || revisionNote" :label="t('orderForm.workflowLabel')">
      <WorkflowOverviewStrip v-if="workflowStages.length" :stages="workflowStages" />
      <div v-if="revisionNote" class="tpl-revision-note">
        <span>
          <strong class="tpl-revision-note-label">{{ t('artistHome.revisionNote') }}</strong>
          {{ revisionNote }}
        </span>
      </div>
    </el-form-item>

    <div class="step-nav">
      <el-button @click="emit('prev')">{{ t('orderForm.prevStep') }}</el-button>
      <el-button type="primary" @click="emit('next')">{{ t('orderForm.nextStep') }}</el-button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import { Plus, InfoFilled } from '@element-plus/icons-vue'
import WorkflowOverviewStrip from '../../../components/shared/WorkflowOverviewStrip.vue'
import OrderDateTimezoneFields from '../../../components/shared/OrderDateTimezoneFields.vue'
import ComplianceNote from '../../../components/client/ComplianceNote.vue'
import { useDropGuard } from '../../../composables/useDropGuard'
import { MAX_IMAGE_COUNT } from '../../../constants/upload'
import type { RefFileItem, WorkflowStageItem } from './types'
import type { LegalInfo } from '../../../api/types'

const props = defineProps<{
  /** R58-8: 画师自定义灵感标签（未设置为空数组，不显示） */
  inspireTags: string[]
  workflowStages: WorkflowStageItem[]
  /** 画师修改说明（空串不显示） */
  revisionNote: string
  /** el-upload http-request（composable 参考图上传，含大小/类型/匿名凭证校验） */
  uploadRequest: (options: { file: File }) => Promise<void>
  /**
   * 公开法务信息（GET /api/legal/info）：B 夹注的地区/接收方/邮箱由此注入。
   * 未填全时为 null，相关占位渲染为空串（后台有「合规信息未填写」提示催填）。
   */
  legalInfo?: LegalInfo | null
}>()

const emit = defineEmits<{
  (e: 'prev'): void
  (e: 'next'): void
}>()

const { t } = useI18n()

/** 需求描述上限（模板 maxlength 与 appendTag 截断共用单一魔数来源） */
const MAX_DESC_LEN = 2000

/** 需求描述（v-model 上报父层 form.description） */
const description = defineModel<string>('description', { default: '' })

/** 参考图条目（与父层 useOrderForm.refFileList 同一数组：展示、上限、提交全读它） */
const refFileList = defineModel<RefFileItem[]>('refFileList', { default: () => [] })

/** B 出境单独同意（父层 form.crossBorderAgreed；未勾时上传/粘贴入口禁用） */
const crossBorderAgreed = defineModel<boolean>('crossBorderAgreed', { default: false })

/** REQ-045：买家期望交付日与显式订单时区（可选，默认 null） */
const buyerExpectedDate = defineModel<string | null>('buyerExpectedDate', { default: null })
const orderTimezone = defineModel<string | null>('orderTimezone', { default: null })

/** 《多了解一点》四要素展开（默认收起；不落库，纯展示态） */
const expanded = ref(false)

// 站方信息注入（地区用于「存到哪」；未配置时用 legal.crossBorder.regionUnknown=境外 兜底，
// 绝不把裸 {region} 渲染给客户——后台有「合规信息未填写」催填）
const regionLabel = computed(() => props.legalInfo?.serverRegion || t('legal.crossBorder.regionUnknown'))
const emailLabel = computed(() => props.legalInfo?.contactEmail || '')

// G1: 页内拖拽守卫（参考图上传区统一防御；捕获阶段挂在 el-upload 上）
const { guardDragEnter, guardDragOver, guardDrop } = useDropGuard()

/** 未勾同意时点上传瓦片：给同一句 uploadLocked 提示（不打开文件选择框） */
function notifyUploadLocked() {
  ElMessage.warning(t('legal.crossBorder.uploadLocked'))
}

/**
 * 键盘入口门禁：EP 的上传瓦片本身 tabindex=0，回车/空格会打开文件选择框
 * （点击遮罩挡不住键盘）。在 el-upload 根节点捕获阶段拦下，与鼠标门禁同口径。
 */
function onUploadKeydownCapture(e: KeyboardEvent) {
  if (crossBorderAgreed.value) return
  if (e.key !== 'Enter' && e.key !== ' ') return
  // #145-25: 只拦上传触发瓦片。文件列表里的 × 键盘删除按钮（EP 给 close 图标挂了
  // role=button + keydown）也在本捕获范围内，无差别拦截会让未勾同意时连删掉已选文件都做不到。
  // 注意「触发瓦片」本身是列表的 append 槽（也在 .el-upload-list 内），只能按列表项精确放行。
  const target = e.target as HTMLElement | null
  if (target?.closest('.el-upload-list__item')) return
  e.preventDefault()
  e.stopPropagation()
  notifyUploadLocked()
}

/** 兜底门禁：即便有别的路径触发选文件，before-upload 也拒绝（EP 会把该条移除） */
function beforeUpload(): boolean {
  if (crossBorderAgreed.value === true) return true
  notifyUploadLocked()
  return false
}

// R58-4: 灵感标签快捷注入（追加到描述尾，中文标点分隔，MAX_DESC_LEN 截断）
function appendTag(tag: string) {
  const sep = description.value && !/[，。、\s]$/.test(description.value) ? '，' : ''
  const next = `${description.value}${sep}${tag}`
  // F0316: 放不下整个标签时跳过（可提示），不再截断出残缺标签且无反馈
  if (next.length > MAX_DESC_LEN) { ElMessage.warning(t('orderForm.tagTooLong')); return }
  description.value = next
}

/** 超出 5 张限制提示（i18n 文案，与原内联写法一致） */
function onExceed() {
  ElMessage.warning(t('orderForm.refExceed'))
}
</script>

<style scoped>
.step-title {
  font-family: var(--font-display);
  font-size: clamp(18px, 3vw, 22px);
  color: var(--text-primary);
  margin: 0 0 16px;
}
.step-nav { display: flex; justify-content: space-between; gap: 12px; margin-top: 24px; }
@media (max-width: 860px) {
  .step-nav { padding-bottom: 64px; }
}

/* ─── 2026-11-29 B 出境同意（夹注：无底色/无圆角/无阴影；禁用 --zs） ─── */
.ref-consent { display: flex; flex-direction: column; }
/* 同 StepOneConsent：Element Plus 默认 nowrap 会把长句出境同意文字裁在卡片外，窄屏上放开换行。 */
/* height: auto —— .el-checkbox 自带固定 height: 32px，换行后多行文字会溢出盒子压到下方夹注（PR146 审计 M1）。 */
.ref-consent-check { line-height: 1.6; white-space: normal; align-items: flex-start; height: auto; }
.ref-consent-check :deep(.el-checkbox__label) { white-space: normal; line-height: 1.6; }
.ref-consent-check :deep(.el-checkbox__input) { margin-top: 2px; }
.note-summary {
  display: block;
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.note-summary:hover { text-decoration: underline; text-underline-offset: 3px; }
.note-summary:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.note-caret { display: inline-block; transition: transform var(--dur-fast) var(--ease-out); }
.note-caret--open { transform: rotate(180deg); }
.note-expand { margin: 4px 0 0; white-space: pre-line; }
.note-line { margin: 4px 0 0; }
.note-locked { margin: 4px 0 0; }

.paste-hint { font-size: 12px; color: var(--text-secondary); margin-top: 4px; }
/* P1-4: 参考图说明 tooltip 图标 */
.ref-tip-icon {
  margin-left: 4px;
  color: var(--text-secondary);
  cursor: help;
  vertical-align: middle;
  transition: color var(--dur-mid);
}
.ref-tip-icon:hover { color: var(--color-primary); }

/* ─── R58-4: 灵感标签 ─── */
.inspire-block { margin-bottom: 16px; }
.inspire-hint { font-size: 12px; color: var(--text-secondary); }
.inspire-tags { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.inspire-tag {
  padding: 5px 14px; font-size: 13px; cursor: pointer;
  background: var(--bg-card); color: var(--text-secondary);
  border: 1px dashed var(--border-color-strong); border-radius: 999px;
  transition: transform var(--dur-fast) var(--ease-out), color var(--dur-mid), border-color var(--dur-mid), background var(--dur-mid);
}
.inspire-tag:hover {
  color: var(--color-primary); border-color: var(--color-primary);
  background: var(--color-primary-soft);
}
.inspire-tag:active { transform: translateY(0) scale(0.96); }

/* 上传瓦片：未勾同意时整块盖遮罩（EP 的点击处理挂在 .el-upload--picture-card 上，
   遮罩自己的 click.stop 是唯一能拦在它之前的位置） */
.upload-tile {
  position: relative;
  display: inline-flex; align-items: center; justify-content: center;
  width: 100%; height: 100%;
}
.upload-lock-mask {
  position: absolute; inset: -1px; z-index: 2;
  cursor: not-allowed;
}

/* 键盘可达：el-upload picture-card 触发区包真实按钮（点击冒泡到 EP 触发文件选择） */
.upload-trigger-btn {
  display: inline-flex; align-items: center; justify-content: center;
  padding: 0; border: none; background: none; cursor: pointer;
  color: inherit; font: inherit;
}
.upload-trigger-btn:disabled { cursor: not-allowed; }
.upload-trigger-btn:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
</style>
