import { ref, computed, watch } from 'vue'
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

  /** 合法 IANA 时区校验（REQ-045 拍板口径：Intl.DateTimeFormat 严格校验） */
  function isValidTimezone(tz: string | null | undefined): tz is string {
    if (!tz) return false
    try {
      new Intl.DateTimeFormat(undefined, { timeZone: tz })
      return true
    } catch {
      return false
    }
  }

  /** 指定时区下的当天日历日（en-CA 输出 YYYY-MM-DD，与 deadline.slice(0,10) 同构可比） */
  function calendarDayIn(tz: string): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(new Date())
  }

  // ─── REQ-045 W7B: 剩余天数（严格订单时区日历日差） ───
  // 红线：仅非终态 + 合法 IANA orderTimezone 时按该时区日历日计算；
  // 时区缺失/非法或已终态返回 null——绝不按设备本地时区推算倒计或逾期。
  const daysLeft = computed(() => {
    const d = order.value?.deadline
    if (!d) return null
    if (isTerminalStatus()) return null
    const tz = order.value?.orderTimezone ?? order.value?.order_timezone
    if (!isValidTimezone(tz)) return null
    const due = new Date(String(d).slice(0, 10) + 'T00:00:00')
    const today = new Date(calendarDayIn(tz) + 'T00:00:00')
    return Math.round((due.getTime() - today.getTime()) / 86400000)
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
  const deadlinePicker = ref<string | null>(null)
  watch(() => order.value?.deadline, (val) => {
    deadlinePicker.value = val ? val.slice(0, 10) : null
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

  // 保存中状态（防连点；卡上「保存预计日期与说明」按钮 loading 同源）
  const savingDate = ref(false)

  // R51 + REQ-045 W7B: 保存预计交付日（可选透传 orderTimezone / dateNote，写入 order_date_events）
  async function changeDeadline(
    val: string | null,
    extra?: { orderTimezone?: string | null; dateNote?: string | null }
  ) {
    if (savingDate.value) return
    savingDate.value = true
    try {
      applyOrder(await artistApi.updateDeadline(routeId, val || null, { ...versionOpt(), ...extra })) // M-9: 统一写入口（旧快照拒收）
      ElMessage.success(t('orderDetail.deadlineSavedSync'))
    } catch (err) {
      const e = err as ApiError
      if (e?.code === 'ORDER_CONFLICT') {
        // 409：另一路已改过这单——提示后重拉服务端真相，picker 由 watcher 跟新值
        ElMessage.warning(t('common.orderConflict'))
        await onConflict?.()
        return
      }
      // T1: 保存失败时回弹 picker 显示值为 order 原值（watcher 同款截取逻辑，避免界面与数据不一致）
      deadlinePicker.value = order.value?.deadline ? order.value.deadline.slice(0, 10) : null
      ElMessage.error(e.message)
    } finally {
      savingDate.value = false
    }
  }

  // ─── v0.26 B: 开工日（date-picker 即时保存 + 自动填截稿日） ───
  const startDatePicker = ref<string | null>(null)
  // 兼容 PUT 返回 snake_case（start_date）和 GET 返回 camelCase（startDate）
  watch(() => order.value?.startDate ?? order.value?.start_date ?? null, (val) => {
    startDatePicker.value = val || null
  })

  async function changeStartDate(val: string | null) {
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
        applyOrder(await artistApi.updateDeadline(routeId, autoDeadline, versionOpt())) // M-9: 统一写入口（旧快照拒收）
        ElMessage.success(t('orderDetail.deadlineAutoSet'))
      }
    } catch (err) {
      const e = err as ApiError
      if (e?.code === 'ORDER_CONFLICT') {
        // 409：开工日已入库但自动回填截稿日撞上并发——重拉真相，不让旧 version 留在快照里反复撞
        ElMessage.warning(t('common.orderConflict'))
        await onConflict?.()
        return
      }
      // T1: 保存失败时回弹显示值。第一个 PUT 可能已成功（开工日已入库），两个 picker 都从 order 同步
      startDatePicker.value = order.value?.startDate ?? order.value?.start_date ?? null
      deadlinePicker.value = order.value?.deadline ? order.value.deadline.slice(0, 10) : null
      ElMessage.error(e.message)
    }
  }

  return {
    daysLeft, deadlineChip, deadlinePicker, disableDeadlineDate, disableStartDateDate,
    changeDeadline, startDatePicker, changeStartDate, savingDate
  }
}
