import { describe, it, expect, vi, beforeEach } from 'vitest'
import { useQueueSlideCancel } from '../useQueueSlideCancel'

const { cancelOrder, undoCancelOrder, msgSuccess, msgWarning, msgError, confirmBox } = vi.hoisted(() => ({
  cancelOrder: vi.fn(),
  undoCancelOrder: vi.fn(),
  msgSuccess: vi.fn(),
  msgWarning: vi.fn(),
  msgError: vi.fn(),
  confirmBox: vi.fn()
}))

vi.mock('../../../../api/index', () => ({
  artistApi: { cancelOrder, undoCancelOrder }
}))

vi.mock('element-plus', () => ({
  ElMessage: { success: msgSuccess, warning: msgWarning, error: msgError },
  ElMessageBox: { confirm: confirmBox }
}))

const t = (key: string) => key

describe('useQueueSlideCancel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('confirmSlideCancel 成功打开 5 秒撤销窗并递增 seq，随后可撤销', async () => {
    cancelOrder.mockResolvedValue({ order_no: 'ORD-001', undoWindowMs: 5000 })
    undoCancelOrder.mockResolvedValue({})
    const onRefreshQueue = vi.fn()
    const c = useQueueSlideCancel({ t, onRefreshQueue })

    c.openSlideCancel({ id: 10, orderNo: 'ORD-001', version: 3 })
    expect(c.cancellingId.value).toBe(10)

    await c.confirmSlideCancel({ id: 10, orderNo: 'ORD-001', version: 3 })
    expect(cancelOrder).toHaveBeenCalledWith(10, { version: 3 })
    expect(c.cancellingId.value).toBeNull()
    expect(c.cancelUndo.value).toEqual({
      visible: true,
      orderId: 10,
      label: 'ORD-001',
      windowMs: 5000,
      seq: 1
    })
    expect(onRefreshQueue).toHaveBeenCalledTimes(1)

    await c.onUndoCancel()
    expect(undoCancelOrder).toHaveBeenCalledWith(10)
    expect(c.cancelUndo.value.visible).toBe(false)
    expect(msgSuccess).toHaveBeenCalledWith('orderDetail.cancelUndone')
    expect(onRefreshQueue).toHaveBeenCalledTimes(2)
  })

  it('已收款订单 409 CANCEL_WITH_PAYMENT 弹二次确认；确认后带 confirmPaidCancel 重发', async () => {
    const paidErr = Object.assign(new Error('paid'), { code: 'CANCEL_WITH_PAYMENT', detail: { paidCents: 12000 } })
    cancelOrder.mockRejectedValueOnce(paidErr).mockResolvedValueOnce({ order_no: 'ORD-002', undoWindowMs: 5000 })
    confirmBox.mockResolvedValue('confirm')
    const onRefreshQueue = vi.fn()
    const c = useQueueSlideCancel({ t, onRefreshQueue })

    await c.confirmSlideCancel({ id: 20, version: 2 })
    expect(confirmBox).toHaveBeenCalledTimes(1)
    expect(cancelOrder).toHaveBeenNthCalledWith(2, 20, { version: 2, confirmPaidCancel: true })
    expect(c.cancelUndo.value.visible).toBe(true)
    expect(onRefreshQueue).toHaveBeenCalledTimes(1)
  })

  it('409 ORDER_CONFLICT 提示冲突并刷新队列；撤销过期显示专用提示', async () => {
    cancelOrder.mockRejectedValueOnce(Object.assign(new Error('conflict'), { code: 'ORDER_CONFLICT' }))
    const onRefreshQueue = vi.fn()
    const c = useQueueSlideCancel({ t, onRefreshQueue })

    await c.confirmSlideCancel({ id: 30, version: 1 })
    expect(msgWarning).toHaveBeenCalledWith('common.orderConflict')
    expect(onRefreshQueue).toHaveBeenCalledTimes(1)

    c.cancelUndo.value = { visible: true, orderId: 30, label: 'ORD-030', windowMs: 5000, seq: 1 }
    undoCancelOrder.mockRejectedValueOnce(Object.assign(new Error('expired'), { code: 'CANCEL_UNDO_EXPIRED' }))
    await c.onUndoCancel()
    expect(msgError).toHaveBeenCalledWith('orderDetail.cancelUndoExpired')
    expect(onRefreshQueue).toHaveBeenCalledTimes(2)
  })
})
