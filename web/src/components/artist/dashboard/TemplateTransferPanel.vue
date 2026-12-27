<template>
  <!-- REQ-045 I22：分享模板白名单导入预览与安全恢复面板
       消费 I14 纯函数层（utils/templateTransfer.ts）：
       - 导出：只按白名单提炼 dashboard/showcase，敏感键物理剥离，产出纯净模板 JSON；
       - 导入：parseTemplatePackage 只进入本地草稿预览态，展示将变更字段、被剔除键、未知板块；
         用户确认才 emit('apply')，取消则什么都不发生——本面板永不直连服务端。 -->
  <section class="ttp" :aria-label="t('templateTransfer.title')">
    <h3 v-if="!hideHeading" class="ttp-title">{{ t('templateTransfer.title') }}</h3>

    <!-- 导出：纯净模板 JSON -->
    <div class="ttp-block">
      <div class="ttp-block-title">{{ t('templateTransfer.exportTitle') }}</div>
      <p class="ttp-hint">{{ t('templateTransfer.exportHint') }}</p>
      <button
        type="button" class="ttp-btn" data-ttp="export-btn"
        @click="doExport"
      >
        {{ t('templateTransfer.exportBtn') }}
      </button>

      <div v-if="exportResult" class="ttp-export-result">
        <div class="ttp-export-head">
          <span>{{ t('templateTransfer.exportDone') }}</span>
          <button
            type="button" class="ttp-btn ttp-btn-ghost"
            @click="copyJson"
          >
            {{ copied ? t('templateTransfer.copied') : t('templateTransfer.copyBtn') }}
          </button>
        </div>
        <textarea
          class="ttp-json" data-ttp="export-json" readonly rows="8"
          :aria-label="t('templateTransfer.exportTitle')"
          :value="exportResult.json"
        />
        <p v-if="exportResult.stripped.length" class="ttp-stripped">
          {{ t('templateTransfer.strippedList', { keys: exportResult.stripped.join(', ') }) }}
        </p>
      </div>
    </div>

    <!-- 导入：粘贴 → 预览 → 确认 -->
    <div class="ttp-block">
      <div class="ttp-block-title">{{ t('templateTransfer.importTitle') }}</div>
      <p class="ttp-hint">{{ t('templateTransfer.importHint') }}</p>
      <textarea
        v-model="rawText" class="ttp-json" data-ttp="import-json" rows="6"
        :aria-label="t('templateTransfer.importTitle')"
        :placeholder="t('templateTransfer.importPlaceholder')"
      />
      <div class="ttp-actions">
        <button
          type="button" class="ttp-btn" data-ttp="preview-btn" :disabled="!rawText.trim()"
          @click="startPreview"
        >
          {{ t('templateTransfer.previewBtn') }}
        </button>
      </div>

      <!-- 失败：错误原因清晰展示，输入保留 -->
      <p v-if="errorCode" class="ttp-error" role="alert">{{ errorText }}</p>

      <!-- 预览态：展示将变更的布局/配色字段、被剔除键、未知板块；未确认前不触碰任何现有配置 -->
      <div v-if="preview" class="ttp-preview">
        <div class="ttp-preview-title">{{ t('templateTransfer.previewTitle') }}</div>

        <template v-if="changeRows.length">
          <div class="ttp-sub">{{ t('templateTransfer.changesTitle') }}</div>
          <ul class="ttp-list">
            <li v-for="row in changeRows" :key="row.key">
              <span class="ttp-k">{{ row.label }}</span>
              <span class="ttp-v">{{ row.value }}</span>
            </li>
          </ul>
        </template>
        <p v-else class="ttp-empty">{{ t('templateTransfer.noChanges') }}</p>

        <template v-if="preview.droppedKeys.length">
          <div class="ttp-sub">{{ t('templateTransfer.droppedTitle') }}</div>
          <ul class="ttp-list ttp-warn">
            <li v-for="key in preview.droppedKeys" :key="key"><span class="ttp-v">{{ key }}</span></li>
          </ul>
        </template>

        <template v-if="preview.unknownPanelIds.length">
          <div class="ttp-sub">{{ t('templateTransfer.unknownPanelsTitle') }}</div>
          <ul class="ttp-list ttp-warn">
            <li v-for="id in preview.unknownPanelIds" :key="id"><span class="ttp-v">{{ id }}</span></li>
          </ul>
        </template>

        <div class="ttp-actions">
          <button
            type="button" class="ttp-btn ttp-btn-primary" data-ttp="confirm-btn"
            @click="confirmApply"
          >
            {{ t('templateTransfer.confirmBtn') }}
          </button>
          <button
            type="button" class="ttp-btn ttp-btn-ghost" data-ttp="cancel-btn"
            @click="cancelPreview"
          >
            {{ t('templateTransfer.cancelBtn') }}
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import type { DashboardPrefs } from '../../../api/types'
import { copyText } from '../../../utils/clipboard'
import {
  exportTemplatePackage,
  parseTemplatePackage,
  TEMPLATE_SHARE_FORMAT,
  type TemplatePackageErrorCode,
  type TemplateSharePackageV1
} from '../../../utils/templateTransfer'

const props = defineProps<{
  dashboardPrefs: DashboardPrefs | null
  showcaseConfig: Record<string, unknown> | null
  hideHeading?: boolean
}>()

const emit = defineEmits<{
  /** 用户在预览态点「确认应用」时携带净化后的模板包发出；取消不发。 */
  apply: [pkg: TemplateSharePackageV1]
}>()

const { t } = useI18n()

// ─── 导出态 ───
const exportResult = ref<{ json: string; stripped: string[] } | null>(null)
const copied = ref(false)

function doExport(): void {
  const res = exportTemplatePackage({
    dashboard: props.dashboardPrefs ?? undefined,
    showcase: props.showcaseConfig ?? undefined
  })
  exportResult.value = { json: JSON.stringify(res.pkg, null, 2), stripped: res.strippedFields }
  copied.value = false
}

async function copyJson(): Promise<void> {
  if (!exportResult.value) return
  const ok = await copyText(exportResult.value.json)
  copied.value = ok
  if (!ok) {
    ElMessage.error(t('common.copyFailed'))
  }
}

// ─── 导入预览态（草稿，无持久化副作用） ───
const rawText = ref('')
const errorCode = ref<TemplatePackageErrorCode | null>(null)
const preview = ref<{ pkg: TemplateSharePackageV1; droppedKeys: string[]; unknownPanelIds: string[] } | null>(null)

const ERROR_KEYS: Readonly<Record<TemplatePackageErrorCode, string>> = {
  'too-large': 'templateTransfer.errorTooLarge',
  'invalid-json': 'templateTransfer.errorInvalidJson',
  'not-object': 'templateTransfer.errorNotObject',
  'format-mismatch': 'templateTransfer.errorFormatMismatch',
  'proto-pollution': 'templateTransfer.errorProto'
}

const errorText = computed(() => (errorCode.value ? t(ERROR_KEYS[errorCode.value]) : ''))

function startPreview(): void {
  const res = parseTemplatePackage(rawText.value)
  if (res.ok) {
    errorCode.value = null
    preview.value = { pkg: res.pkg, droppedKeys: res.droppedKeys, unknownPanelIds: res.unknownPanelIds }
  } else {
    preview.value = null
    errorCode.value = res.errorCode
  }
}

function cancelPreview(): void {
  preview.value = null
}

function confirmApply(): void {
  if (!preview.value) return
  emit('apply', preview.value.pkg)
  preview.value = null
}

// ─── 预览行：把净化后的白名单字段渲染成「标签 + 展示值」，板块 id 翻译成模块名 ───

interface ChangeRow {
  key: string
  label: string
  value: string
}

function panelName(id: string): string {
  return t(`dashboardPrefs.module${id.charAt(0).toUpperCase()}${id.slice(1)}`)
}

const changeRows = computed<ChangeRow[]>(() => {
  const pkg = preview.value?.pkg
  if (!pkg) return []
  const rows: ChangeRow[] = []
  const d = pkg.dashboard
  if (d?.order) rows.push({ key: 'order', label: t('templateTransfer.fieldOrder'), value: d.order.map(panelName).join(' → ') })
  if (d?.hidden) rows.push({ key: 'hidden', label: t('templateTransfer.fieldHidden'), value: d.hidden.map(panelName).join(', ') || t('templateTransfer.valueNone') })
  if (d?.scheduleStyle) rows.push({ key: 'scheduleStyle', label: t('templateTransfer.fieldScheduleStyle'), value: d.scheduleStyle })
  if (d?.greetStyle) rows.push({ key: 'greetStyle', label: t('templateTransfer.fieldGreetStyle'), value: d.greetStyle })
  if (d?.pageAlign) rows.push({ key: 'pageAlign', label: t('templateTransfer.fieldPageAlign'), value: d.pageAlign })
  if (d?.pageMax !== undefined) rows.push({ key: 'pageMax', label: t('templateTransfer.fieldPageMax'), value: `${d.pageMax}px` })
  if (d?.width && Object.keys(d.width).length) {
    rows.push({ key: 'width', label: t('templateTransfer.fieldWidth'), value: Object.entries(d.width).map(([id, w]) => `${panelName(id)}: ${t(w === 'full' ? 'templateTransfer.valueFull' : 'templateTransfer.valueHalf')}`).join(', ') })
  }
  if (d?.density && Object.keys(d.density).length) {
    rows.push({ key: 'density', label: t('templateTransfer.fieldDensity'), value: Object.entries(d.density).map(([id, n]) => `${panelName(id)}: ${n === 0 ? t('templateTransfer.valueAll') : `${t('templateTransfer.valueRows', { n })}`}`).join(', ') })
  }
  const s = pkg.showcase
  if (s?.templateId) rows.push({ key: 'templateId', label: t('templateTransfer.fieldTemplate'), value: s.templateId })
  if (s?.paletteId) rows.push({ key: 'paletteId', label: t('templateTransfer.fieldPalette'), value: s.paletteId })
  if (s?.accentColor) rows.push({ key: 'accentColor', label: t('templateTransfer.fieldAccent'), value: s.accentColor })
  if (s?.skeleton) rows.push({ key: 'skeleton', label: t('templateTransfer.fieldSkeleton'), value: s.skeleton })
  if (s?.blocks) rows.push({ key: 'blocks', label: t('templateTransfer.fieldBlocks'), value: t('templateTransfer.valueBlocks', { n: s.blocks.length }) })
  return rows
})

// 导出面板与模板格式常量供测试断言（避免测试硬编码字符串漂移）
defineExpose({ exportResult, rawText, preview, TEMPLATE_SHARE_FORMAT })

</script>

<style scoped>
.ttp { display: grid; gap: 12px; color: var(--ink); }
.ttp-title { margin: 0; font-size: 15px; font-weight: 700; color: var(--ink); }
.ttp-block {
  display: grid;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: var(--r-m);
  background: var(--card);
  color: var(--ink);
}
.ttp-block-title { font-weight: 600; font-size: 14px; color: var(--ink); }
.ttp-hint { margin: 0; font-size: 12px; color: var(--ink2); line-height: 1.6; }
.ttp-btn {
  min-height: 44px;
  min-width: 44px;
  padding: 8px 16px;
  font-size: 13px;
  font-family: inherit;
  border-radius: var(--r-m);
  border: 1px solid var(--line2);
  background: var(--paper2);
  color: var(--ink);
  cursor: pointer;
  transition: background-color var(--dur-fast), border-color var(--dur-fast), box-shadow var(--dur-fast);
}
.ttp-btn:hover:not(:disabled) { border-color: var(--hq); }
.ttp-btn:focus-visible { outline: 2px solid var(--hq); outline-offset: 2px; }
.ttp-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.ttp-btn-primary { background: var(--hq); color: var(--paper); border-color: var(--hq); font-weight: 600; }
.ttp-btn-primary:hover:not(:disabled) { background: var(--hq-d); border-color: var(--hq-d); }
.ttp-btn-ghost { background: transparent; color: var(--ink2); border-color: var(--line2); }
.ttp-btn-ghost:hover:not(:disabled) { background: var(--paper2); color: var(--ink); }
.ttp-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.ttp-json {
  width: 100%;
  box-sizing: border-box;
  font-family: monospace;
  font-size: 12px;
  line-height: 1.5;
  padding: 8px;
  border-radius: var(--r-m);
  border: 1px solid var(--line2);
  background: var(--paper2);
  color: var(--ink);
  resize: vertical;
}
.ttp-export-result { display: grid; gap: 8px; }
.ttp-export-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; color: var(--ink2); }
.ttp-stripped { margin: 0; font-size: 12px; color: var(--ink3); }
.ttp-error { margin: 0; font-size: 12px; color: var(--zs); }
.ttp-preview {
  display: grid;
  gap: 8px;
  padding: 12px;
  border: 1px dashed var(--hq);
  border-radius: var(--r-m);
  background: var(--paper2);
}
.ttp-preview-title { font-weight: 600; font-size: 13px; color: var(--ink); }
.ttp-sub { font-size: 12px; font-weight: 600; color: var(--ink2); }
.ttp-list { margin: 0; padding: 0; list-style: none; display: grid; gap: 4px; font-size: 12px; }
.ttp-warn .ttp-v { color: var(--zs); }
.ttp-k { display: inline-block; min-width: 88px; font-weight: 600; color: var(--ink); }
.ttp-v { word-break: break-all; color: var(--ink2); }
.ttp-empty { margin: 0; font-size: 12px; color: var(--ink3); }

@media (prefers-reduced-motion: reduce) {
  .ttp-btn { transition: none; }
}
</style>
