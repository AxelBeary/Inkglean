<template>
  <!-- REQ-045 三轨日期可选输入组（客户自助下单 & 画师手动录单共用单源）：
       使用轻量原生日期/时区输入（避免把 100KB+ el-date-picker/Popper 拉入公开下单页），
       严守时区铁律：默认留空（null），绝不从设备时区自动预填。 -->
  <div class="order-tz-date-fields">
    <el-form-item :label="$t('orderDetail.buyerExpectedDateLabel')" class="order-tz-date-item">
      <div class="otd-control">
        <input
          type="date"
          class="otd-input"
          :value="buyerExpectedDate || ''"
          :aria-label="$t('orderDetail.buyerExpectedDateLabel')"
          @input="onDateInput"
        >
        <button
          v-if="buyerExpectedDate"
          type="button"
          class="otd-clear"
          :aria-label="$t('common.clear')"
          @click="buyerExpectedDate = null"
        >
          ×
        </button>
      </div>
    </el-form-item>
    <el-form-item :label="$t('orderDetail.orderTimezoneLabel')" class="order-tz-date-item">
      <div class="otd-control">
        <input
          type="text"
          class="otd-input otd-input--tz"
          :class="{ 'otd-input--invalid': tzInvalid }"
          :list="listId"
          :value="tzDraft"
          :placeholder="$t('orderDetail.orderTimezonePlaceholder')"
          :aria-label="$t('orderDetail.orderTimezoneLabel')"
          :aria-invalid="tzInvalid ? 'true' : undefined"
          @input="onTzInput"
          @change="commitTimezone"
        >
        <datalist :id="listId">
          <option v-for="tz in COMMON_ORDER_TIMEZONES" :key="tz" :value="tz" />
        </datalist>
        <button
          v-if="tzDraft"
          type="button"
          class="otd-clear"
          :aria-label="$t('common.clear')"
          @click="clearTimezone"
        >
          ×
        </button>
      </div>
    </el-form-item>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { useI18n } from 'vue-i18n'
import { COMMON_ORDER_TIMEZONES, orderDayFormatter } from '../../utils/orderCalendarDay'

const buyerExpectedDate = defineModel<string | null>('buyerExpectedDate', { default: null })
const orderTimezone = defineModel<string | null>('orderTimezone', { default: null })

const { t } = useI18n()
const listId = `order-tz-${useId()}`
const tzDraft = ref(orderTimezone.value ?? '')
const tzInvalid = computed(() => {
  const trimmed = tzDraft.value.trim()
  return trimmed.length > 0 && !orderDayFormatter(trimmed)
})
watch(orderTimezone, (val) => {
  // 输入非法中间态时已把 model 清为 null，保留输入框草稿便于用户继续修改直到 blur/change 校验
  if (val === null && tzInvalid.value) return
  tzDraft.value = val ?? ''
})

function onDateInput(e: Event) {
  const raw = (e.target as HTMLInputElement).value.trim()
  buyerExpectedDate.value = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null
}

function onTzInput(e: Event) {
  const raw = (e.target as HTMLInputElement).value
  tzDraft.value = raw
  const trimmed = raw.trim()
  if (!trimmed) orderTimezone.value = null
  else if (orderDayFormatter(trimmed)) orderTimezone.value = trimmed
  else orderTimezone.value = null
}

function commitTimezone() {
  const trimmed = tzDraft.value.trim()
  if (!trimmed) {
    tzDraft.value = ''
    orderTimezone.value = null
    return
  }
  if (!orderDayFormatter(trimmed)) {
    ElMessage.error(t('orderDetail.orderTimezoneInvalid'))
    tzDraft.value = ''
    orderTimezone.value = null
    return
  }
  tzDraft.value = trimmed
  orderTimezone.value = trimmed
}

function clearTimezone() {
  tzDraft.value = ''
  orderTimezone.value = null
}
</script>

<style scoped>
.order-tz-date-fields {
  display: flex;
  flex-wrap: wrap;
  gap: 0 16px;
}
.order-tz-date-item {
  margin-bottom: 16px;
}
.otd-control {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.otd-input {
  height: 36px;
  padding: 0 12px;
  border: 1px solid var(--el-border-color, #dcdfe6);
  border-radius: var(--r-m, 4px);
  background: var(--el-fill-color-blank, #fff);
  color: var(--el-text-color-regular, #303133);
  font: inherit;
  font-size: 13px;
  width: 180px;
}
.otd-input--tz {
  width: 210px;
}
.otd-input--invalid {
  border-color: var(--el-color-danger, #f56c6c);
}
.otd-input:focus {
  outline: none;
  border-color: var(--el-color-primary, #28425b);
}
.otd-clear {
  border: none;
  background: transparent;
  color: var(--el-text-color-secondary, #909399);
  cursor: pointer;
  font-size: 15px;
  line-height: 1;
  padding: 4px 8px;
}
.otd-clear:hover {
  color: var(--el-text-color-primary, #303133);
}
</style>
