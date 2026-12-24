<template>
  <!-- REQ-045 W7B（I20）：日期卡三合一——开工日/预计交付日就地保存 + 订单时区与买家可见说明 + 日期变更流水；
       红线：无合法 IANA 订单时区时仅记录原始日期，不做倒计/逾期判断（chip 由父级 useOrderDeadline 按同口径输出 null） -->
  <el-card class="od-card date-card od-head-date">
    <template #header>
      <CardHead :title="$t('orderDetail.dateCardTitle')">
        <template #extra>
          <!-- I24：导出脱敏摘要（取数在父组件，本卡只发事件） -->
          <el-button size="small" text type="primary" :loading="summaryLoading" @click="emit('open-summary')">
            {{ $t('orderDetail.exportSummaryBtn') }}
          </el-button>
          <StatusChip v-if="deadlineChip" :type="deadlineChip.type">{{ deadlineChip.text }}</StatusChip>
        </template>
      </CardHead>
    </template>
    <div class="date-card-body">
      <!-- v0.26 B: 开工日（date-picker，可清除，即时保存 + 自动填截稿日） -->
      <div class="date-field">
        <span class="date-field-label">{{ $t('orderDetail.colStartDate') }}</span>
        <el-date-picker
          v-model="startDatePicker" type="date" value-format="YYYY-MM-DD"
          :placeholder="$t('orderDetail.startDatePlaceholder')"
          :disabled-date="disableStartDateDate" :disabled="savingDate || savingStartDate"
          clearable size="small" style="width: 170px"
          @change="onStartDateChange"
        />
      </div>
      <!-- R51: 预计交付日（date-picker，可清除，即时保存） -->
      <div class="date-field">
        <span class="date-field-label">{{ $t('orderDetail.colDeadline') }}</span>
        <el-date-picker
          v-model="deadlinePicker" type="date" value-format="YYYY-MM-DD"
          :placeholder="$t('orderDetail.deadlinePlaceholder')"
          :disabled-date="disableDeadlineDate" :disabled="savingStartDate"
          clearable size="small" style="width: 170px"
          @change="onDeadlineChange"
        />
      </div>
    </div>

    <!-- 只读事实：买家期望日期 / 双方确认交付日（修改预计日期不会覆盖双方确认日） -->
    <div v-if="buyerExpectedDate || confirmedDeliveryDate" class="date-readonly">
      <div v-if="buyerExpectedDate" class="date-readonly-row">
        <span class="date-readonly-label">{{ $t('orderDetail.buyerExpectedDateLabel') }}</span>
        <span class="date-readonly-value">{{ buyerExpectedDate }}</span>
      </div>
      <div v-if="confirmedDeliveryDate" class="date-readonly-row">
        <span class="date-readonly-label">{{ $t('orderDetail.confirmedDeliveryDateLabel') }}</span>
        <span class="date-readonly-value">{{ confirmedDeliveryDate }}</span>
      </div>
      <p v-if="confirmedDeliveryDate" class="date-readonly-note">{{ $t('orderDetail.confirmedDateNote') }}</p>
    </div>

    <!-- 订单时区 + 双方确认交付日 + 买家可见说明 + 保存（REQ-045 W7B 就地调整） -->
    <div class="date-tz-save">
      <div class="date-field">
        <span class="date-field-label">{{ $t('orderDetail.orderTimezoneLabel') }}</span>
        <el-select
          v-model="timezoneChoice" filterable allow-create clearable size="small" style="width: 200px"
          :placeholder="$t('orderDetail.orderTimezonePlaceholder')"
        >
          <el-option v-for="tz in COMMON_ORDER_TIMEZONES" :key="tz" :label="tz" :value="tz" />
        </el-select>
      </div>
      <div class="date-field">
        <span class="date-field-label">{{ $t('orderDetail.confirmedDeliveryDateLabel') }}</span>
        <el-date-picker
          v-model="confirmedChoice" type="date" value-format="YYYY-MM-DD"
          :placeholder="$t('orderDetail.deadlinePlaceholder')"
          :disabled="savingStartDate || savingDate"
          clearable size="small" style="width: 170px"
        />
      </div>
      <div class="date-field date-note-field">
        <span class="date-field-label">{{ $t('orderDetail.dateNoteLabel') }}</span>
        <el-input
          v-model="dateNoteInput" size="small" maxlength="200" style="width: 260px"
          :placeholder="$t('orderDetail.dateNotePlaceholder')"
        />
      </div>
      <el-button
        size="small" type="primary" plain :loading="savingStartDate || savingDate"
        class="date-save-btn" @click="onSave"
      >
        {{ $t('orderDetail.saveDeadlineBtn') }}
      </el-button>
    </div>
    <p v-if="!orderTzValid" class="date-tz-warning">{{ $t('orderDetail.orderTimezoneUnsetNote') }}</p>

    <p class="date-card-note">{{ $t('orderDetail.dateSyncNote') }}</p>

    <!-- REQ-045: 日期变更事实流水（order_date_events） -->
    <div v-if="dateHistory?.length" class="date-history">
      <p class="date-history-title">{{ $t('orderDetail.dateHistoryTitle') }}</p>
      <ul class="date-history-list">
        <li v-for="ev in dateHistory" :key="ev.id" class="date-history-item">
          <span class="date-history-meta">
            {{ fieldLabel(ev.field) }} · {{ actorLabel(ev.actorRole) }} · {{ formatDate(ev.createdAt) }}
          </span>
          <span class="date-history-change">
            {{ formatEventValue(ev.field, ev.oldValue) }} → {{ formatEventValue(ev.field, ev.newValue) }}
            <span v-if="ev.note" class="date-history-note">{{ ev.note }}</span>
          </span>
        </li>
      </ul>
    </div>
  </el-card>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { PropType } from 'vue'
import { ElMessage } from 'element-plus'
import { useI18n } from 'vue-i18n'
import CardHead from '../../visual/CardHead.vue'
import StatusChip from '../../visual/StatusChip.vue'
import type { OrderDateEventDTO } from '../../../../api/types'
import { COMMON_ORDER_TIMEZONES, orderCalendarDay, orderDayFormatter } from '../../../../utils/orderCalendarDay'

interface DeadlineChip { type: 'doing' | 'pend' | 'over'; text: string }

/** 「保存预计日期与说明」事件载荷 */
interface SaveDeadlinePayload {
  deadline: string | null
  orderTimezone: string | null
  confirmedDeliveryDate?: string | null
  dateNote: string | null
}

const props = defineProps({
  deadlineChip: { type: Object as PropType<DeadlineChip | null>, default: null },
  disableDeadlineDate: { type: Function as PropType<(d: Date) => boolean>, required: true },
  disableStartDateDate: { type: Function as PropType<(d: Date) => boolean>, required: true },
  orderTimezone: { type: String as PropType<string | null>, default: null },
  buyerExpectedDate: { type: String as PropType<string | null>, default: null },
  confirmedDeliveryDate: { type: String as PropType<string | null>, default: null },
  dateHistory: { type: Array as PropType<OrderDateEventDTO[] | null>, default: null },
  summaryLoading: { type: Boolean, default: false },
  savingDate: { type: Boolean, default: false },
  savingStartDate: { type: Boolean, default: false },
  deadlineSaveSeq: { type: Number, default: 0 },
  formatDate: { type: Function as PropType<(v: string | null | undefined) => string>, required: true }
})

const emit = defineEmits<{
  'open-summary': []
  'save-deadline': [payload: SaveDeadlinePayload]
  'change-deadline': [value: string | null]
  'change-start-date': [value: string | null]
}>()

const startDatePicker = defineModel<string | null>('startDatePicker', { default: null })
const deadlinePicker = defineModel<string | null>('deadlinePicker', { default: null })

const { t } = useI18n()

/** 订单已记录的时区是否合法（未设置/非法都视为「未设置订单时区」） */
const orderTzValid = computed(() => Boolean(orderDayFormatter(props.orderTimezone)))

/** 时区与双方确认交付日选择（默认带出订单已记录值；保存结束自动回正防失败/409 后滞留被拒值） */
const timezoneChoice = ref<string | null>(props.orderTimezone ?? null)
const confirmedChoice = ref<string | null>(props.confirmedDeliveryDate ?? null)
let dateFieldsSubmitted = false
watch(() => props.orderTimezone, (val) => { timezoneChoice.value = val ?? null })
watch(() => props.confirmedDeliveryDate, (val) => { confirmedChoice.value = val ?? null })
watch(() => props.savingDate, (saving, prev) => {
  if (prev && !saving && dateFieldsSubmitted) {
    timezoneChoice.value = props.orderTimezone ?? null
    confirmedChoice.value = props.confirmedDeliveryDate ?? null
    dateFieldsSubmitted = false
  }
})

/** 买家可见变更说明（可选，单行 200 字；仅在父级确认保存成功后清空，防失败/409 丢字） */
const dateNoteInput = ref('')
let pendingSubmittedNote: string | null = null
watch(() => props.deadlineSaveSeq, () => {
  if (dateNoteInput.value.trim() === pendingSubmittedNote) dateNoteInput.value = ''
  pendingSubmittedNote = null
})

function onStartDateChange(v: string | null) {
  emit('change-start-date', v)
}

function onDeadlineChange(v: string | null) {
  emit('change-deadline', v)
}

function onSave() {
  const tz = timezoneChoice.value?.trim() || null
  if (tz && !orderDayFormatter(tz)) {
    ElMessage.error(t('orderDetail.orderTimezoneInvalid'))
    return
  }
  const note = dateNoteInput.value.trim() || null
  const nextConfirmed = confirmedChoice.value || null
  const currentConfirmed = props.confirmedDeliveryDate ?? null
  pendingSubmittedNote = note
  dateFieldsSubmitted = true
  emit('save-deadline', {
    deadline: deadlinePicker.value ?? null,
    orderTimezone: tz,
    ...(nextConfirmed !== currentConfirmed ? { confirmedDeliveryDate: nextConfirmed } : {}),
    dateNote: note
  })
}

/** 变更流水字段名 → 展示标签 */
function fieldLabel(field: OrderDateEventDTO['field']): string {
  const map: Record<OrderDateEventDTO['field'], string> = {
    deadline: t('orderDetail.dateFieldDeadline'),
    start_date: t('orderDetail.dateFieldStartDate'),
    buyer_expected_date: t('orderDetail.dateFieldBuyerExpected'),
    confirmed_delivery_date: t('orderDetail.dateFieldConfirmedDelivery'),
    order_timezone: t('orderDetail.dateFieldOrderTimezone')
  }
  return map[field]
}

/** 变更操作主体 → 展示标签 */
function actorLabel(role: OrderDateEventDTO['actorRole']): string {
  const map: Record<OrderDateEventDTO['actorRole'], string> = {
    artist: t('orderDetail.dateHistoryActorArtist'),
    client: t('orderDetail.dateHistoryActorClient'),
    system: t('orderDetail.dateHistoryActorSystem')
  }
  return map[role]
}

/** 日期流水与主日期使用同一订单时区；无法换算时保留原始日期。 */
function formatEventValue(field: OrderDateEventDTO['field'], value: string | null): string {
  if (!value) return '—'
  if (field === 'order_timezone' || !/^\d{4}-\d{2}-\d{2}/.test(value)) return value
  return orderCalendarDay(value, props.orderTimezone) ?? value.slice(0, 10)
}
</script>

<style scoped>
/* ─── 日期卡样式自 OrderDetail.vue 原样搬入（值/选择器零改动）+ W7B 新增三段 ─── */
.date-card-body { display: flex; gap: 28px; flex-wrap: wrap; }
.date-field { display: flex; flex-direction: column; gap: 6px; }
.date-field-label { font-size: calc(var(--font-scale, 1) * 13px); color: var(--ink2); }
.date-card-note { font-size: calc(var(--font-scale, 1) * 12px); color: var(--ink3); margin: 12px 0 0; }

/* 只读日期事实（买家期望 / 双方确认交付日） */
.date-readonly { margin-top: 12px; display: flex; flex-direction: column; gap: 4px; }
.date-readonly-row { display: flex; gap: 8px; align-items: center; }
.date-readonly-label { font-size: calc(var(--font-scale, 1) * 13px); color: var(--ink2); }
.date-readonly-value { font-family: var(--f-d); font-size: calc(var(--font-scale, 1) * 13px); font-weight: 600; }
.date-readonly-note { margin: 2px 0 0; font-size: calc(var(--font-scale, 1) * 12px); color: var(--ink3); }

/* 时区 + 说明 + 保存三件套 */
.date-tz-save { margin-top: 12px; display: flex; gap: 16px; flex-wrap: wrap; align-items: flex-end; }
.date-note-field { flex: 0 1 280px; }
.date-save-btn { margin-bottom: 1px; }
.date-tz-warning {
  margin: 10px 0 0; padding: 8px 12px; border-radius: var(--r-s);
  background: var(--th-t); border: 1px dashed color-mix(in srgb, var(--th) 45%, transparent);
  font-size: calc(var(--font-scale, 1) * 12px); color: var(--ink2);
}

/* 日期变更流水 */
.date-history { margin-top: 12px; border-top: 1px dashed var(--line); padding-top: 10px; }
.date-history-title { margin: 0 0 6px; font-size: calc(var(--font-scale, 1) * 13px); font-weight: 600; color: var(--ink2); }
.date-history-list { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 6px; }
.date-history-item { display: flex; flex-direction: column; gap: 2px; padding: 6px 8px; background: var(--paper2); border: 1px solid var(--line); border-radius: var(--r-s); }
.date-history-meta { font-size: calc(var(--font-scale, 1) * 12px); color: var(--ink3); }
.date-history-change { font-size: calc(var(--font-scale, 1) * 13px); color: var(--ink); font-family: var(--f-d); }
.date-history-note { margin-left: 8px; color: var(--ink2); font-family: inherit; }
</style>
