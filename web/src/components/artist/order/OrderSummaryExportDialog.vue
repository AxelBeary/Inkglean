<template>
  <!-- REQ-045（I24）：脱敏订单摘要查看与导出弹窗
       纯展示 + 客户端主动导出：只消费白名单摘要数据，绝不发未授权请求、
       不展示 track token / 客户联系方式等敏感键（类型层即无通路）。 -->
  <el-dialog
    :model-value="visible"
    :title="t('orderSummaryExport.title')"
    width="min(640px, calc(100vw - 24px))"
    :close-on-click-modal="false"
    @update:model-value="emit('update:visible', $event)"
  >
    <div v-if="summary" class="ose-body">
      <!-- 站点与记录来源 -->
      <div class="ose-meta">
        <div class="ose-meta-row">
          <span class="ose-meta-label">{{ t('orderSummaryExport.siteLabel') }}</span>
          <span class="ose-meta-value">{{ summary.siteName }}</span>
        </div>
        <div class="ose-meta-row">
          <span class="ose-meta-label">{{ t('orderSummaryExport.recordSourceLabel') }}</span>
          <span class="ose-meta-value">{{ t('orderSummaryExport.recordSourceValue') }}</span>
        </div>
        <div class="ose-meta-row">
          <span class="ose-meta-label">{{ t('orderSummaryExport.generatedAtLabel') }}</span>
          <span class="ose-meta-value">{{ summary.generatedAt }}</span>
        </div>
      </div>

      <!-- 固定免责声明：醒目可读，随摘要数据原样呈现（后端固定常量） -->
      <el-alert type="warning" :closable="false" show-icon class="ose-disclaimer">
        <span class="ose-disclaimer-text">{{ summary.disclaimer }}</span>
      </el-alert>

      <!-- 订单基础事实 -->
      <section class="ose-section">
        <h4 class="ose-section-title">{{ t('orderSummaryExport.sectionOrderFacts') }}</h4>
        <dl class="ose-facts">
          <div class="ose-fact-row"><dt>{{ t('orderSummaryExport.orderNoLabel') }}</dt><dd>{{ summary.order.orderNo }}</dd></div>
          <div class="ose-fact-row"><dt>{{ t('orderSummaryExport.statusLabel') }}</dt><dd>{{ t(`common.orderStatus.${summary.order.status}`) }}</dd></div>
          <div class="ose-fact-row"><dt>{{ t('orderSummaryExport.tierLabel') }}</dt><dd>{{ summary.order.tierName ?? t('orderSummaryExport.notRecorded') }}</dd></div>
          <div class="ose-fact-row"><dt>{{ t('orderSummaryExport.artistLabel') }}</dt><dd>{{ summary.order.artistName }}</dd></div>
          <div class="ose-fact-row"><dt>{{ t('orderSummaryExport.createdAtLabel') }}</dt><dd>{{ summary.order.createdAt }}</dd></div>
          <div class="ose-fact-row"><dt>{{ t('orderSummaryExport.updatedAtLabel') }}</dt><dd>{{ summary.order.updatedAt }}</dd></div>
          <div class="ose-fact-row"><dt>{{ t('orderSummaryExport.stageLabel') }}</dt><dd>{{ summary.order.currentStageName ?? t('orderSummaryExport.notRecorded') }}</dd></div>
        </dl>
      </section>

      <!-- 报价与无偿标识：无偿单按明确标识展示，缺失报价不折算为 0 元 -->
      <section class="ose-section">
        <h4 class="ose-section-title">{{ t('orderSummaryExport.sectionPricing') }}</h4>
        <dl class="ose-facts">
          <div class="ose-fact-row">
            <dt>{{ t('orderSummaryExport.finalPriceLabel') }}</dt>
            <dd>
              <template v-if="summary.order.pricing.isFreeOrder">
                <el-tag type="success" size="small">{{ t('orderSummaryExport.freeOrderTag') }}</el-tag>
                <span class="ose-free-note">{{ t('orderSummaryExport.freeOrderNote') }}</span>
              </template>
              <template v-else>{{ formatCentsOrUnrecorded(summary.order.pricing.finalPriceCents) }}</template>
            </dd>
          </div>
          <div class="ose-fact-row">
            <dt>{{ t('orderSummaryExport.paidLabel') }}</dt>
            <dd>{{ formatCentsOrUnrecorded(summary.order.pricing.paidTotalCents) }}</dd>
          </div>
        </dl>
        <div v-if="summary.order.pricing.extraItems.length > 0" class="ose-extras">
          <div v-for="(item, i) in summary.order.pricing.extraItems" :key="i" class="ose-fact-row">
            <dt>{{ t('orderSummaryExport.extraItemLabel', { n: i + 1, name: item.name }) }}</dt>
            <dd>{{ item.priceCents === null ? t('orderSummaryExport.extraPriceUnrecorded') : formatCents(item.priceCents) }}</dd>
          </div>
        </div>
      </section>

      <!-- 日期事实：时区未确认时降级标注，绝不倒计/逾期判断 -->
      <section class="ose-section">
        <h4 class="ose-section-title">{{ t('orderSummaryExport.sectionDateFacts') }}</h4>
        <el-alert
          v-if="!summary.order.dateFact.timezoneConfirmed"
          type="warning" :closable="false" show-icon class="ose-tz-warning"
        >
          {{ t('orderSummaryExport.timezoneUnconfirmedNote') }}
        </el-alert>
        <dl class="ose-facts">
          <div class="ose-fact-row"><dt>{{ t('orderSummaryExport.deadlineLabel') }}</dt><dd>{{ summary.order.dateFact.rawDeadline ?? t('orderSummaryExport.notRecorded') }}</dd></div>
          <div class="ose-fact-row"><dt>{{ t('orderSummaryExport.startDateLabel') }}</dt><dd>{{ summary.order.dateFact.rawStartDate ?? t('orderSummaryExport.notRecorded') }}</dd></div>
          <div class="ose-fact-row">
            <dt>{{ t('orderSummaryExport.timezoneLabel') }}</dt>
            <dd>{{ summary.order.dateFact.timezoneConfirmed ? summary.order.dateFact.orderTimezone : t('orderSummaryExport.timezoneUnconfirmed') }}</dd>
          </div>
          <div class="ose-fact-row"><dt>{{ t('orderSummaryExport.calendarNoteLabel') }}</dt><dd>{{ summary.order.dateFact.calendarDayNote }}</dd></div>
        </dl>
      </section>

      <!-- 单方记录说明：逐条带记录主体与时间 -->
      <section class="ose-section">
        <h4 class="ose-section-title">{{ t('orderSummaryExport.sectionStatements') }}</h4>
        <ul v-if="summary.order.statements.length > 0" class="ose-statements">
          <li v-for="(s, i) in summary.order.statements" :key="i" class="ose-statement">
            <span class="ose-statement-meta">{{ t('orderSummaryExport.statementMeta', { actor: actorLabel(s.actor), time: s.recordedAt }) }}</span>
            <span class="ose-statement-content">{{ s.content }}</span>
          </li>
        </ul>
        <p v-else class="ose-statements-empty">{{ t('orderSummaryExport.noStatements') }}</p>
      </section>
    </div>
    <div v-else class="ose-empty">{{ t('orderSummaryExport.empty') }}</div>

    <template #footer>
      <el-button class="ose-btn" @click="emit('update:visible', false)">
        {{ t('orderSummaryExport.closeBtn') }}
      </el-button>
      <el-button
        class="ose-btn"
        :disabled="!summary"
        @click="copyText"
      >
        {{ t('orderSummaryExport.copyBtn') }}
      </el-button>
      <el-button
        class="ose-btn"
        type="primary"
        :disabled="!summary"
        @click="downloadText"
      >
        {{ t('orderSummaryExport.downloadBtn') }}
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
/**
 * OrderSummaryExportDialog — 脱敏订单摘要查看与导出弹窗（REQ-045 I24）。
 *
 * 契约对齐 I23 `server/src/features/order/order-summary.serializer.ts` 的
 * `DesensitizedOrderSummaryV1`（inkglean-order-summary-v1）。web 无法直接 import
 * server 类型，此处按该白名单结构逐字段声明本地类型；多余敏感键在类型与运行时
 * 两侧均无渲染通路。纯展示 + 客户端复制/下载，不发任何请求。
 * 时区未确认（timezoneConfirmed === false）仅呈现原始日期并醒目标注，
 * 绝不做倒计/逾期判断；无偿单与缺失报价均不显示 0 元。
 */
import { useI18n } from 'vue-i18n'
import { ElMessage } from 'element-plus'
import { copyText as copyToClipboard } from '../../../utils/clipboard'
import { formatYuan } from '../../../utils/money'

/** 与 I23 DesensitizedOrderSummaryV1 严格对齐的本地结构类型 */
interface DesensitizedOrderSummaryV1 {
  format: string
  siteName: string
  recordSource: string
  generatedAt: string
  disclaimer: string
  order: {
    orderNo: string
    status: string
    tierName: string | null
    artistName: string
    createdAt: string
    updatedAt: string
    currentStageName: string | null
    pricing: {
      isFreeOrder: boolean
      finalPriceCents: number | null
      paidTotalCents: number | null
      extraItems: Array<{ name: string; priceCents: number | null }>
    }
    dateFact: {
      rawDeadline: string | null
      rawStartDate: string | null
      orderTimezone: string | null
      timezoneConfirmed: boolean
      calendarDayNote: string
    }
    statements: Array<{ actor: string; content: string; recordedAt: string }>
  }
}

const props = defineProps<{
  summary: DesensitizedOrderSummaryV1 | null
  visible: boolean
}>()

const emit = defineEmits<{
  'update:visible': [value: boolean]
}>()

const { t } = useI18n()

function actorLabel(actor: string) {
  if (actor === 'artist') return t('orderDetail.dateHistoryActorArtist')
  if (actor === 'client') return t('orderDetail.dateHistoryActorClient')
  if (actor === 'system') return t('orderDetail.dateHistoryActorSystem')
  return actor
}

/** 分 → 「¥xx.xx」（与站内留痕口径一致，仅已记录金额调用） */
function formatCents(cents: number): string {
  return cents < 0 ? '-' + formatYuan(-cents) : formatYuan(cents)
}

/** 金额未记录：呈现「未记录」，绝不折算为 0 元 */
function formatCentsOrUnrecorded(cents: number | null): string {
  return cents === null ? t('orderSummaryExport.notRecorded') : formatCents(cents)
}

/** 纯文本渲染（复制/下载两用），仅消费白名单字段 */
function buildPlainText(s: DesensitizedOrderSummaryV1): string {
  const o = s.order
  const lines: string[] = [
    `${t('orderSummaryExport.title')}`,
    `${t('orderSummaryExport.siteLabel')}：${s.siteName}`,
    `${t('orderSummaryExport.recordSourceLabel')}：${t('orderSummaryExport.recordSourceValue')}`,
    `${t('orderSummaryExport.generatedAtLabel')}：${s.generatedAt}`,
    '',
    `${t('orderSummaryExport.disclaimerLabel')}：${s.disclaimer}`,
    '',
    `── ${t('orderSummaryExport.sectionOrderFacts')} ──`,
    `${t('orderSummaryExport.orderNoLabel')}：${o.orderNo}`,
    `${t('orderSummaryExport.statusLabel')}：${t(`common.orderStatus.${o.status}`)}`,
    `${t('orderSummaryExport.tierLabel')}：${o.tierName ?? t('orderSummaryExport.notRecorded')}`,
    `${t('orderSummaryExport.artistLabel')}：${o.artistName}`,
    `${t('orderSummaryExport.createdAtLabel')}：${o.createdAt}`,
    `${t('orderSummaryExport.updatedAtLabel')}：${o.updatedAt}`,
    `${t('orderSummaryExport.stageLabel')}：${o.currentStageName ?? t('orderSummaryExport.notRecorded')}`,
    '',
    `── ${t('orderSummaryExport.sectionPricing')} ──`,
    o.pricing.isFreeOrder
      ? `${t('orderSummaryExport.finalPriceLabel')}：${t('orderSummaryExport.freeOrderNote')}`
      : `${t('orderSummaryExport.finalPriceLabel')}：${formatCentsOrUnrecorded(o.pricing.finalPriceCents)}`,
    `${t('orderSummaryExport.paidLabel')}：${formatCentsOrUnrecorded(o.pricing.paidTotalCents)}`
  ]
  if (o.pricing.extraItems.length === 0) {
    lines.push(`${t('orderSummaryExport.noExtraItems')}`)
  } else {
    o.pricing.extraItems.forEach((item, i) => {
      lines.push(
        `${t('orderSummaryExport.extraItemLabel', { n: i + 1, name: item.name })}：${
          item.priceCents === null ? t('orderSummaryExport.extraPriceUnrecorded') : formatCents(item.priceCents)
        }`
      )
    })
  }
  lines.push(
    '',
    `── ${t('orderSummaryExport.sectionDateFacts')} ──`,
    `${t('orderSummaryExport.deadlineLabel')}：${o.dateFact.rawDeadline ?? t('orderSummaryExport.notRecorded')}`,
    `${t('orderSummaryExport.startDateLabel')}：${o.dateFact.rawStartDate ?? t('orderSummaryExport.notRecorded')}`,
    o.dateFact.timezoneConfirmed
      ? `${t('orderSummaryExport.timezoneLabel')}：${o.dateFact.orderTimezone}`
      : `${t('orderSummaryExport.timezoneLabel')}：${t('orderSummaryExport.timezoneUnconfirmed')}（${t('orderSummaryExport.timezoneUnconfirmedNote')}）`,
    `${t('orderSummaryExport.calendarNoteLabel')}：${o.dateFact.calendarDayNote}`,
    '',
    `── ${t('orderSummaryExport.sectionStatements')} ──`
  )
  if (o.statements.length === 0) {
    lines.push(t('orderSummaryExport.noStatements'))
  } else {
    for (const st of o.statements) {
      lines.push(`[${st.recordedAt}] ${actorLabel(st.actor)}：${st.content}`)
    }
  }
  return lines.join('\n')
}

async function copyText(): Promise<void> {
  if (!props.summary) return
  if (await copyToClipboard(buildPlainText(props.summary))) ElMessage.success(t('schedule.copied'))
  else ElMessage.error(t('common.copyFailed'))
}

/** 下载纯文本摘要 (.txt)（Blob 本地生成，延迟 revoke 防部分浏览器下载空文件） */
function downloadText(): void {
  const current = props.summary
  if (current === null) return
  const blob = new Blob([buildPlainText(current)], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  try {
    const a = document.createElement('a')
    a.href = url
    a.download = `${current.order.orderNo}-summary.txt`
    a.click()
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}
</script>

<style scoped>
.ose-body {
  max-height: 60vh;
  overflow-y: auto;
  padding-right: 4px;
}

.ose-meta {
  margin-bottom: 12px;
}

.ose-meta-row,
.ose-fact-row {
  display: flex;
  gap: 8px;
  margin-bottom: 4px;
}

.ose-meta-label,
.ose-fact-row dt {
  flex: 0 0 auto;
  min-width: 96px;
  color: var(--el-text-color-secondary);
  font-size: 13px;
}

.ose-meta-value,
.ose-fact-row dd {
  color: var(--el-text-color-primary);
  font-size: 13px;
  word-break: break-all;
}

.ose-disclaimer {
  margin-bottom: 12px;
}

.ose-disclaimer-text {
  font-weight: 600;
  line-height: 1.6;
}

.ose-section {
  margin-bottom: 16px;
}

.ose-section-title {
  margin: 0 0 8px;
  font-size: 14px;
  font-weight: 600;
  border-left: 3px solid var(--el-color-primary);
  padding-left: 8px;
}

.ose-extras {
  margin-top: 4px;
  padding-top: 4px;
  border-top: 1px dashed var(--el-border-color);
}

.ose-extras .ose-fact-row {
  display: flex;
}

.ose-extras dt {
  flex: 0 0 auto;
  min-width: 96px;
  color: var(--el-text-color-secondary);
  font-size: 13px;
}

.ose-extras dd {
  font-size: 13px;
}

.ose-free-note {
  margin-left: 8px;
  color: var(--el-text-color-secondary);
  font-size: 13px;
}

.ose-tz-warning {
  margin-bottom: 8px;
}

.ose-statements {
  margin: 0;
  padding: 0;
  list-style: none;
}

.ose-statement {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 8px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 4px;
  margin-bottom: 6px;
}

.ose-statement-meta {
  color: var(--el-text-color-secondary);
  font-size: 12px;
}

.ose-statement-content {
  font-size: 13px;
  line-height: 1.6;
}

.ose-statements-empty,
.ose-empty {
  color: var(--el-text-color-secondary);
  font-size: 13px;
}

/* 主动按钮 ≥44px 且键盘可达（el-button 原生 button 元素自带键盘可达） */
.ose-btn {
  min-height: 44px;
}
</style>
