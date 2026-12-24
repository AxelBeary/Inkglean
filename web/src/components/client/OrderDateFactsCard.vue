<!--
  REQ-045 · W7B（I19/I21）：买家查单「交付日期事实卡」

  职责（全部从 TrackOrder.vue 拆出，本页只做薄接线）：
  - 三轨日期分列：买家期望日期 / 画师预计交付日 / 双方确认交付日——只显示已有事实或标注未记录，互不混写；
  - 终态清晰中性提示：cancelled / delivered 各出一条中性条，不再出倒计、催交或日历按钮；
  - 单次 .ics 日历提醒：严格走 canGenerateBuyerIcs（订单时区 + 日历日 + 状态三重校验），
    时区缺失/非法时只展示原始日期并标注「未指定订单时区」，绝不按设备时区推算倒计或逾期；
  - 日期变更时间线：dateHistory 按顺序展示字段名、旧值 → 新值、附言与记录时间。

  零数据老单（无任何三轨日期、无历史、非终态）整卡不渲染，保持旧单整洁不突兀。
-->
<template>
  <div v-if="shouldRender" class="date-facts-block">
    <h4 class="date-facts-title">{{ $t('track.dateFacts.title') }}</h4>

    <!-- 终态中性提示：无倒计/催交/日历，只陈述事实 -->
    <div v-if="isCancelled" class="date-facts-notice" role="note">
      {{ $t('track.dateFacts.cancelledNotice') }}
    </div>
    <div v-else-if="isDelivered" class="date-facts-notice" role="note">
      {{ $t('track.dateFacts.deliveredNotice') }}
    </div>

    <!-- 三轨日期分列（只报日历日事实 YYYY-MM-DD，缺失标「未记录」，不互推不折算） -->
    <div class="date-facts-grid">
      <div class="date-fact-row">
        <span class="date-fact-label">{{ $t('track.dateFacts.buyerExpected') }}</span>
        <span class="date-fact-value" :class="{ 'date-fact-value--empty': !order.buyerExpectedDate }">
          {{ order.buyerExpectedDate ? order.buyerExpectedDate.slice(0, 10) : $t('track.dateFacts.notRecorded') }}
        </span>
      </div>
      <div class="date-fact-row">
        <span class="date-fact-label">{{ $t('track.dateFacts.artistDeadline') }}</span>
        <span class="date-fact-value" :class="{ 'date-fact-value--empty': !order.deadline }">
          {{ order.deadline ? displayDeadline : $t('track.dateFacts.notRecorded') }}
        </span>
      </div>
      <div v-if="order.confirmedDeliveryDate" class="date-fact-row">
        <span class="date-fact-label">{{ $t('track.dateFacts.confirmed') }}</span>
        <span class="date-fact-value">{{ order.confirmedDeliveryDate.slice(0, 10) }}</span>
      </div>
    </div>

    <!-- 时区 + 单次 .ics：仅在非终态且 canGenerateBuyerIcs 三重校验通过时出现 -->
    <div v-if="icsAvailable" class="date-facts-calendar">
      <span class="date-facts-tz">
        {{ $t('track.dateFacts.tzLabel') }}<span class="date-facts-tz-value">{{ order.orderTimezone }}</span>
      </span>
      <div class="date-facts-actions">
        <button type="button" class="date-facts-ics-btn" @click="onAddCalendar">
          {{ $t('track.dateFacts.icsBtn') }}
        </button>
        <p class="date-facts-reschedule">{{ $t('track.dateFacts.icsRescheduleHint') }}</p>
      </div>
    </div>
    <!-- 有日期但时区缺失/非法（非终态）：中性提示，隐藏 .ics，绝不按设备时区推算 -->
    <div v-else-if="hasCalendarDate && !isFinal" class="date-facts-notice" role="note">
      {{ $t('track.dateFacts.noTimezone') }}
    </div>

    <!-- 日期变更时间线（按流水顺序；旧值 → 新值 + 附言 + 记录时间） -->
    <div v-if="historyRows.length" class="date-history">
      <h5 class="date-history-title">{{ $t('track.dateFacts.historyTitle') }}</h5>
      <div v-for="e in historyRows" :key="e.id" class="date-history-row">
        <span class="date-history-field">{{ fieldLabel(e.field) }}</span>
        <span class="date-history-change">
          <span class="date-history-old">{{ formatEventValue(e.field, e.oldValue) || $t('track.dateFacts.notRecorded') }}</span>
          <span class="date-history-arrow" aria-hidden="true">→</span>
          <span class="date-history-new">{{ formatEventValue(e.field, e.newValue) || $t('track.dateFacts.notRecorded') }}</span>
        </span>
        <p v-if="e.note" class="date-history-note">{{ $t('track.dateFacts.noteLabel') }}: {{ e.note }}</p>
        <span class="date-history-time">{{ formatDateTime(e.createdAt) }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { OrderDateEventDTO } from '../../api/types'
import { orderCalendarDay } from '../../utils/orderCalendarDay'
import { formatDateTime } from '../../utils/datetime'
import {
  buildBuyerOrderIcs,
  canGenerateBuyerIcs,
  downloadBuyerOrderIcs
} from '../../utils/buyerCalendarIcs'

/**
 * 本卡只消费这组字段（TrackOrder 的 OrderTrackResult 均已覆盖），
 * 单独收窄成接口以便单测构造轻量数据，不必拼整张订单。
 */
interface OrderDateFactsSource {
  orderNo: string
  status: string
  deadline: string | null
  orderTimezone?: string | null
  buyerExpectedDate?: string | null
  confirmedDeliveryDate?: string | null
  dateHistory?: OrderDateEventDTO[]
}

const props = defineProps<{ order: OrderDateFactsSource }>()

const { t, locale } = useI18n()

const isCancelled = computed(() => props.order.status === 'cancelled')
const isDelivered = computed(() => props.order.status === 'delivered')
const isFinal = computed(() => isCancelled.value || isDelivered.value)

const displayDeadline = computed(() => orderCalendarDay(props.order.deadline, props.order.orderTimezone)
  ?? props.order.deadline?.slice(0, 10))
const calendarDate = computed(() => props.order.confirmedDeliveryDate || props.order.deadline)

const hasCalendarDate = computed(() => Boolean(calendarDate.value))

/**
 * .ics 入口三重校验：非终态 + canGenerateBuyerIcs（时区合法 IANA + 日期合法 + 未取消）。
 * 任何一关不过就不出按钮，绝不回退设备时区。
 */
const icsAvailable = computed(() =>
  !isFinal.value &&
  canGenerateBuyerIcs({
    orderNo: props.order.orderNo,
    orderTimezone: props.order.orderTimezone,
    calendarDate: calendarDate.value,
    orderStatus: props.order.status
  })
)

/** 展示条件：终态必展示；否则需三轨日期任一有值或有变更历史（零数据老单不渲染） */
const shouldRender = computed(
  () =>
    isFinal.value ||
    Boolean(props.order.buyerExpectedDate || props.order.deadline || props.order.confirmedDeliveryDate) ||
    (props.order.dateHistory?.length ?? 0) > 0
)

const historyRows = computed(() => props.order.dateHistory ?? [])

const FIELD_LABEL_KEYS: Record<OrderDateEventDTO['field'], string> = {
  deadline: 'track.dateFacts.fields.deadline',
  start_date: 'track.dateFacts.fields.startDate',
  buyer_expected_date: 'track.dateFacts.fields.buyerExpectedDate',
  confirmed_delivery_date: 'track.dateFacts.fields.confirmedDeliveryDate',
  order_timezone: 'track.dateFacts.fields.orderTimezone'
}

function fieldLabel(field: OrderDateEventDTO['field']): string {
  return t(FIELD_LABEL_KEYS[field])
}

/** 日期流水与主日期使用同一订单时区；无法换算时保留原始日期。 */
function formatEventValue(field: OrderDateEventDTO['field'], value: string | null): string {
  if (!value) return ''
  if (field === 'order_timezone' || !/^\d{4}-\d{2}-\d{2}/.test(value)) return value
  return orderCalendarDay(value, props.order.orderTimezone) ?? value.slice(0, 10)
}

/** 点击生成并下载单次 .ics（入口出现前已过三重校验，此处再按 buildBuyerOrderIcs 结果兜底） */
function onAddCalendar() {
  const result = buildBuyerOrderIcs({
    locale: locale.value,
    orderNo: props.order.orderNo,
    orderTimezone: props.order.orderTimezone,
    calendarDate: calendarDate.value,
    orderStatus: props.order.status
  })
  if (result.ok) downloadBuyerOrderIcs(result.content, props.order.orderNo)
}
</script>

<style scoped>
/* ─── REQ-045 W7B: 交付日期事实卡（纸墨风变量，兼容 360px 窄屏） ─── */
.date-facts-block {
  margin-top: 20px; padding: 16px; border-radius: var(--r-l, 10px);
  background: var(--el-fill-color-light);
}
.date-facts-title { margin: 0 0 8px; color: var(--text-primary); font-size: 14px; }
/* 终态中性条：只用次要色，不借用告警/成功色，避免误导为可操作状态 */
.date-facts-notice {
  margin: 8px 0; padding: 8px 12px; border-radius: var(--r-m, 8px);
  border: 1px solid var(--border-color); background: var(--bg-page);
  color: var(--text-secondary); font-size: 13px; line-height: 1.6;
}
.date-facts-grid { display: flex; flex-direction: column; gap: 4px; }
.date-fact-row {
  display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px;
  font-size: 13px; line-height: 1.7;
}
.date-fact-label { color: var(--text-secondary); flex-shrink: 0; }
.date-fact-value { color: var(--text-primary); word-break: break-all; }
.date-fact-value--empty { color: var(--text-secondary); }
/* 时区 + 日历区：flex-wrap 防窄屏溢出，按钮 >= 44px 高触达 */
.date-facts-calendar { margin-top: 12px; display: flex; flex-direction: column; gap: 8px; }
.date-facts-tz { font-size: 12px; color: var(--text-secondary); }
.date-facts-tz-value {
  margin-left: 6px; padding: 2px 8px; border-radius: var(--r-pill, 999px);
  border: 1px solid var(--border-color); background: var(--bg-page);
}
.date-facts-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.date-facts-ics-btn {
  min-height: 44px; padding: 10px 16px; border-radius: var(--r-m, 8px);
  border: 1px solid var(--el-color-primary); background: transparent;
  color: var(--el-color-primary); font-size: 14px; cursor: pointer;
  transition: background var(--dur-fast), color var(--dur-fast);
}
.date-facts-ics-btn:hover { background: var(--el-color-primary); color: var(--on-accent, var(--el-color-white, #fff)); }
.date-facts-ics-btn:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
.date-facts-reschedule {
  margin: 0; flex-basis: 100%; font-size: 12px;
  color: var(--text-secondary); line-height: 1.6; word-break: break-word;
}
/* 变更时间线：纸签风竖排，旧值次要色、新值主色 */
.date-history { margin-top: 16px; padding-top: 12px; border-top: 1px solid var(--border-color); }
.date-history-title { margin: 0 0 8px; color: var(--text-primary); font-size: 13px; }
.date-history-row {
  display: flex; flex-direction: column; gap: 2px; padding: 6px 0;
  font-size: 12px; line-height: 1.6;
}
.date-history-row + .date-history-row { border-top: 1px dashed var(--border-color); }
.date-history-field { color: var(--text-secondary); }
.date-history-change { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px; }
.date-history-old { color: var(--text-secondary); word-break: break-all; }
.date-history-arrow { color: var(--text-secondary); }
.date-history-new { color: var(--text-primary); font-weight: 600; word-break: break-all; }
.date-history-note { margin: 0; color: var(--text-secondary); word-break: break-word; }
.date-history-time { color: var(--text-secondary); }
</style>
