import { ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { artistApi } from '../../../api/index'
import type { ApiError } from '../../../api/index'
import { formatCents } from '../../../utils/money'

/** 队列卡片取消路径所需的最小订单字段 */
export interface CancelableQueueOrder {
  id: number
  orderNo?: string | null
  order_no?: string | null
  version?: number | null
}

/** 取消后 5 秒撤销窗口提示态（issue #53-4：seq 递增确保同订单二次取消重挂提示） */
export interface CancelUndoState {
  visible: boolean
  orderId: number | null
  label: string
  windowMs: number
  seq: number
}

export interface UseQueueSlideCancelOptions {
  t: (key: string, params?: Record<string, unknown>) => string
  onRefreshQueue: () => void
}

/**
 * 排期队列卡片滑块取消 + 5 秒撤销窗口 + 已收款 409 二次确认状态机。
 * 拆自 QueueBoardList.vue（REQ-046 W4-2），零行为变化。
 */
export function useQueueSlideCancel({ t, onRefreshQueue }: UseQueueSlideCancelOptions) {
  const cancellingId = ref<number | null>(null)
  /** 取消请求在途锁（防滑块/按钮重复触发；409 二次确认期间同样上锁） */
  const cancellingBusyId = ref<number | null>(null)
  const slideProgress = ref(0)
  let slideRect: DOMRect | null = null

  const cancelUndo = ref<CancelUndoState>({
    visible: false,
    orderId: null,
    label: '',
    windowMs: 5000,
    seq: 0
  })

  function openSlideCancel(order: CancelableQueueOrder) {
    if (cancellingBusyId.value !== null) return
    cancellingId.value = order.id
    slideProgress.value = 0
  }

  function closeSlideCancel() {
    cancellingId.value = null
    slideProgress.value = 0
  }

  function onSlideStart(e: PointerEvent) {
    if (cancellingBusyId.value !== null) return
    const thumb = e.currentTarget as HTMLElement
    const track = thumb.closest('.slide-cancel') as HTMLElement | null
    if (!track) return
    slideRect = track.getBoundingClientRect()
    thumb.setPointerCapture(e.pointerId)
  }

  function onSlideMove(e: PointerEvent) {
    if (cancellingBusyId.value !== null) return
    if (!slideRect) return
    const x = e.clientX - slideRect.left - 20
    const span = slideRect.width - 40
    slideProgress.value = span > 0 ? Math.max(0, Math.min(1, x / span)) : 0
  }

  async function onSlideEnd(_e: PointerEvent, order: CancelableQueueOrder) {
    if (cancellingBusyId.value !== null) return
    if (!slideRect) return
    slideRect = null
    if (slideProgress.value >= 0.9) {
      closeSlideCancel()
      await doCancelWithUndo(order)
    } else {
      slideProgress.value = 0
    }
  }

  /** 键盘等价：滑块取消的替代按钮路径（与滑到底行为一致） */
  async function confirmSlideCancel(order: CancelableQueueOrder) {
    closeSlideCancel()
    await doCancelWithUndo(order)
  }

  async function doCancelWithUndo(order: CancelableQueueOrder) {
    if (cancellingBusyId.value === order.id) return
    cancellingBusyId.value = order.id
    // 815 审计 P1-3：取消同为订单写路径——携带 version，冲突时提示并重拉队列
    const vOpt = order.version != null ? { version: order.version } : {}
    try {
      const res = await artistApi.cancelOrder(order.id, vOpt)
      cancelUndo.value = {
        visible: true,
        orderId: order.id,
        label: res.order_no || order.orderNo || String(order.id),
        windowMs: res.undoWindowMs ?? 5000,
        seq: cancelUndo.value.seq + 1
      }
      ElMessage.success(t('queue.statusUpdated'))
      onRefreshQueue()
    } catch (err) {
      // 已收款取消：后端 409 CANCEL_WITH_PAYMENT + detail.paidCents → 二次确认后带 confirmPaidCancel 重发
      const apiErr = err as ApiError
      if (apiErr.code === 'ORDER_CONFLICT') {
        ElMessage.warning(t('common.orderConflict'))
        onRefreshQueue()
      } else if (apiErr.code === 'CANCEL_WITH_PAYMENT' && apiErr.detail?.paidCents != null) {
        try {
          await ElMessageBox.confirm(
            t('orderDetail.cancelPaidConfirm', { amount: formatCents(apiErr.detail.paidCents as number) }),
            t('orderDetail.confirmTitle'),
            { type: 'warning', confirmButtonText: t('common.confirm'), cancelButtonText: t('common.cancel') }
          )
        } catch {
          return // 用户取消二次确认：不取消订单
        }
        try {
          const res = await artistApi.cancelOrder(order.id, { ...vOpt, confirmPaidCancel: true })
          cancelUndo.value = {
            visible: true,
            orderId: order.id,
            label: res.order_no || order.orderNo || String(order.id),
            windowMs: res.undoWindowMs ?? 5000,
            seq: cancelUndo.value.seq + 1
          }
          ElMessage.success(t('queue.statusUpdated'))
          onRefreshQueue()
        } catch (err2) {
          const apiErr2 = err2 as ApiError
          if (apiErr2.code === 'ORDER_CONFLICT') {
            ElMessage.warning(t('common.orderConflict'))
            onRefreshQueue()
          } else {
            ElMessage.error((err2 as Error).message)
          }
        }
      } else {
        ElMessage.error((err as Error).message)
      }
    } finally {
      cancellingBusyId.value = null
    }
  }

  async function onUndoCancel() {
    const id = cancelUndo.value.orderId
    cancelUndo.value.visible = false
    if (id == null) return
    try {
      await artistApi.undoCancelOrder(id)
      ElMessage.success(t('orderDetail.cancelUndone'))
    } catch (err) {
      ElMessage.error(
        (err as ApiError).code === 'CANCEL_UNDO_EXPIRED'
          ? t('orderDetail.cancelUndoExpired')
          : (err as Error).message
      )
    }
    onRefreshQueue()
  }

  return {
    cancellingId,
    cancellingBusyId,
    slideProgress,
    cancelUndo,
    openSlideCancel,
    closeSlideCancel,
    onSlideStart,
    onSlideMove,
    onSlideEnd,
    confirmSlideCancel,
    onUndoCancel
  }
}
