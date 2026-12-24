import { ref, computed, watch } from 'vue'
import { orderCalendarDay } from '../utils/orderCalendarDay'
import type { Ref } from 'vue'
import { ElMessage } from 'element-plus'
import { useI18n } from 'vue-i18n'
import { artistApi, type ApiError } from '../api/index'
import type { EnrichedOrderDetail } from '../api/types'

/**
 * 截稿日/开工日（从 OrderDetail.vue 拆分，纯搬移零行为变化）
 * REQ-045 W7B（I20）：严格订单时区红线——倒计/逾期仅在非终态且存在合法 IANA orderTimezone
 * 时按该时区日历日计算；缺失/非法/终态一律返回 null，绝不按画师设备本地时区推算。
 * @param ctx
 * @param ctx.order - 订单 ref
 * @param ctx.routeId - 订单 id（route.params.id）
 * @param ctx.applyOrder - M-9（审计 260830）：统一写入口——响应 version 单调不回退，
 *        防本处写回与 loadOrder 并发时晚到旧快照覆盖新状态（诱发 409 误报）
 * @param ctx.onConflict - 409 ORDER_CONFLICT 后重拉服务端真相（与 useOrderWorkflow 同口径）
 */
export function useOrderDeadline({ order, routeId, applyOrder, onConflict }: {
  order: Ref<EnrichedOrderDetail | null>
  routeId: number
  applyOrder: (next: EnrichedOrderDetail | null) => void
  onConflict?: () => Promise<unknown> | void
}) {
  const { t } = useI18n()

  /** 乐观锁：带上当前快照 version（缺失时不带，沿用服务端当前版本） */
  function versionOpt(): { version?: number } {
    const v = order.value?.version
    return v != null ? { version: v } : {}
  }

  /** 订单是否已终态（交付/取消后不再做倒计或逾期判断） */
  function isTerminalStatus(): boolean {
    return order.value?.status === 'delivered' || order.value?.status === 'cancelled'
  }

  const timezone = computed(() => order.value?.orderTimezone ?? order.value?.order_timezone)
  const dueDay = computed(() => orderCalendarDay(order.value?.deadline, timezone.value))
  // 时区未知时，仅展示原始日期，不推算倒计时。
  const displayDay = computed(() => dueDay.value ?? order.value?.deadline?.slice(0, 10) ?? null)
  const daysLeft = computed(() => {
    if (!dueDay.value || !timezone.value || isTerminalStatus()) return null
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone.value, year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(new Date())
    return (Date.parse(dueDay.value) - Date.parse(today)) / 86400000
  })

  // 日期卡头 chip：剩 N 天(花青=进行中) / 今天截稿(藤黄=待确认) / 逾期 N 天(朱砂=逾期)——7 色语义一对一
  const deadlineChip = computed<{ type: 'doing' | 'pend' | 'over'; text: string } | null>(() => {
    const days = daysLeft.value
    if (days === null) return null
    if (days > 0) return { type: 'doing', text: t('orderDetail.daysLeft', { n: days }) }
    if (days === 0) return { type: 'pend', text: t('orderDetail.daysToday') }
    return { type: 'over', text: t('orderDetail.daysOverdue', { n: -days }) }
  })

  // ─── R51: 截稿日（date-picker 即时保存，null = 清除） ───
  // 本地 ref + watcher 同步：v-model 需要真实 setter——日历点选时 EP 发出 update:modelValue，
  // setter 必须写入，否则 props.modelValue 不变 → @change 永不触发 → API 不调用（画师反馈的 Bug）。
  // 实际保存走 changeDeadline；API 返回后 order 更新 → watcher 同步回 ref。
  const deadlinePicker = ref(displayDay.value)
  const savingDate = ref(false)
  watch(displayDay, val => {
    if (!savingDate.value) deadlinePicker.value = val
  })

  // REQ-018: 截稿日不可早于开工日（有开工日时灰掉之前的）
  function disableDeadlineDate(d: Date): boolean {
    if (!startDatePicker.value) return false
    const start = new Date(startDatePicker.value + 'T00:00:00')
    return d < start
  }

  // REQ-018: 开工日不可晚于截稿日（有截稿日时灰掉之后的）
  function disableStartDateDate(d: Date): boolean {
    if (!deadlinePicker.value) return false
    const end = new Date(deadlinePicker.value + 'T00:00:00')
    return d > end
  }

  // 保存日期说明的成功回执，普通自动保存不能清掉尚未提交的输入。
  const deadlineSaveSeq = ref(0)
  type DeadlineExtra = { orderTimezone?: string | null; confirmedDeliveryDate?: string | null; dateNote?: string | null }
  let pending: { day: string | null; extra?: DeadlineExtra } | null = null

  // 只改时区或说明时，保留排期板写入的完整时刻，避免额外产生改期记录。
  function submittedDeadline(day: string | null) {
    const raw = order.value?.deadline
    if (raw && raw.length > 10 && day === displayDay.value) {
      return raw[10] === ' ' ? raw.replace(' ', 'T') + 'Z' : raw
    }
    return day
  }

  // 串行保存，日期取最后一次，时区与说明按字段合并，用前次回执的版本继续写。
  async function changeDeadline(day: string | null, extra?: DeadlineExtra) {
    pending = { day, extra: extra ? { ...pending?.extra, ...extra } : pending?.extra }
    if (savingDate.value) return
    savingDate.value = true
    let version = versionOpt()
    try {
      while (pending) {
        const current = pending
        pending = null
        const next = await artistApi.updateDeadline(routeId, submittedDeadline(current.day), { ...version, ...current.extra })
        applyOrder(next)
        version = { version: next.version }
        if (current.extra) deadlineSaveSeq.value++
      }
      ElMessage.success(t('orderDetail.deadlineSavedSync'))
    } catch (err) {
      const e = err as ApiError
      if (e?.code === 'ORDER_CONFLICT') {
        ElMessage.warning(t('common.orderConflict'))
        await onConflict?.()
      } else {
        ElMessage.error(e.message)
      }
    } finally {
      // 请求失败或冲突重拉期间仍可能有新编辑。避免用旧版本自动覆盖，提示用户核对后重新保存。
      if (pending) ElMessage.warning(t('orderDetail.deadlineQueueFailed'))
      pending = null
      savingDate.value = false
      deadlinePicker.value = displayDay.value
    }
  }

  // ─── v0.26 B: 开工日（date-picker 即时保存 + 自动填截稿日） ───
  const startDatePicker = ref<string | null>(null)
  const savingStartDate = ref(false)
  // 兼容 PUT 返回 snake_case（start_date）和 GET 返回 camelCase（startDate）
  watch(() => order.value?.startDate ?? order.value?.start_date ?? null, (val) => {
    startDatePicker.value = val || null
  })

  async function changeStartDate(val: string | null) {
    if (savingStartDate.value) return
    savingStartDate.value = true
    try {
      const updated = await artistApi.updateStartDate(routeId, val || null, versionOpt())
      applyOrder(updated) // M-9: 统一写入口（旧快照拒收）
      ElMessage.success(t('orderDetail.startDateSavedSync'))
      // 自动填截稿日：截稿日为空 + 有开工日 + 档位有工期
      if (val && !updated.deadline && updated.tier_work_days) {
        const start = new Date(val + 'T00:00:00')
        start.setDate(start.getDate() + updated.tier_work_days)
        // 本地日期格式化（toISOString 转 UTC 会 off-by-one，UTC+8 下 08-15→08-14）
        const y = start.getFullYear()
        const m = String(start.getMonth() + 1).padStart(2, '0')
        const d = String(start.getDate()).padStart(2, '0')
        const autoDeadline = `${y}-${m}-${d}`
        const nextVOpt = { version: updated.version }
        applyOrder(await artistApi.updateDeadline(routeId, autoDeadline, nextVOpt)) // M-9: 统一写入口（旧快照拒收）
        ElMessage.success(t('orderDetail.deadlineAutoSet'))
      }
    } catch (err) {
      const e = err as ApiError
      if (e?.code === 'ORDER_CONFLICT') {
        // 409：开工日已入库但自动回填截稿日撞上并发——重拉真相，并同步 picker 避免服务端值未变时界面停在被拒日期
        ElMessage.warning(t('common.orderConflict'))
        await onConflict?.()
        startDatePicker.value = order.value?.startDate ?? order.value?.start_date ?? null
        deadlinePicker.value = displayDay.value
        return
      }
      // T1: 保存失败时回弹显示值。第一个 PUT 可能已成功（开工日已入库），两个 picker 都从 order 同步
      startDatePicker.value = order.value?.startDate ?? order.value?.start_date ?? null
      deadlinePicker.value = displayDay.value
      ElMessage.error(e.message)
    } finally {
      savingStartDate.value = false
    }
  }

  return {
    daysLeft, deadlineChip, deadlinePicker, disableDeadlineDate, disableStartDateDate,
    changeDeadline, startDatePicker, changeStartDate, savingDate, savingStartDate, deadlineSaveSeq
  }
}
