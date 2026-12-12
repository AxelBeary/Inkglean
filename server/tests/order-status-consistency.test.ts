import { beforeEach, describe, expect, it } from 'vitest'
import { cleanDb, db, seedArtist, seedOrder } from './setup.js'
import { seedArtistStages } from '../src/features/artist/workflow.service.js'
import * as orders from '../src/features/order/order.service.js'
import { advanceStage } from '../src/features/order/order-workflow.service.js'

function locks(orderId: number) {
  return db.prepare(
    'SELECT locked, locked_reason FROM order_payment_installments WHERE order_id = ? ORDER BY sort_order'
  ).all(orderId)
}

describe('订单状态与分期、流程和撤销结算的一致性', () => {
  let artistId: number

  beforeEach(() => {
    cleanDb()
    artistId = seedArtist().id
    seedArtistStages(artistId)
  })

  it('手动完结和走到末节点一样，全部分期按完成锁定', () => {
    const order = seedOrder(artistId, { status: 'wip' })
    db.prepare('UPDATE orders SET total_price_cents = 10000 WHERE id = ?').run(order.id)
    orders.generateInstallmentsForOrder(order.id)
    expect(locks(order.id)).toHaveLength(2)

    orders.updateOrderStatus(order.id, 'done')
    expect(locks(order.id)).toEqual([
      { locked: 1, locked_reason: 'completed' },
      { locked: 1, locked_reason: 'completed' }
    ])
  })

  it('递补生成分期时立即锁定已付清的定金，尾款保持未锁', () => {
    const order = seedOrder(artistId, { queue_zone: 'buffer' })
    db.prepare('UPDATE orders SET total_price_cents = 10000, paid_total_cents = 3000 WHERE id = ?').run(order.id)
    expect(locks(order.id)).toEqual([])

    orders.promoteOrder(order.id)
    expect(locks(order.id)).toEqual([
      { locked: 1, locked_reason: 'paidOff' },
      { locked: 0, locked_reason: null }
    ])
  })

  it('撤销窗口到期时若重排失败，窗口仍可重试结算', () => {
    const first = seedOrder(artistId, { queue_position: 1 })
    const second = seedOrder(artistId, { queue_position: 2 })
    orders.cancelOrderWithUndo(first.id)
    db.prepare('UPDATE cancel_undo_windows SET expires_at = 0 WHERE order_id = ?').run(first.id)
    const window = db.prepare('SELECT consumed FROM cancel_undo_windows WHERE order_id = ?')
    db.exec(
      "CREATE TEMP TRIGGER fail_reorder BEFORE UPDATE OF queue_position ON orders BEGIN SELECT RAISE(ABORT, 'reorder failed'); END"
    )
    try {
      expect(() => orders.settleExpiredUndoWindows(artistId)).toThrow('reorder failed')
    } finally {
      db.exec('DROP TRIGGER fail_reorder')
    }
    expect(window.get(first.id)).toEqual({ consumed: 0 })
    orders.settleExpiredUndoWindows()
    expect(window.get(first.id)).toEqual({ consumed: 2 })
    expect(orders.getOrder(second.id)?.queue_position).toBe(1)
  })

  it('提前手动开工后可推进到第二个节点，状态不倒退', () => {
    const order = orders.createOrder({ artistId, clientQq: '111' })
    const second = db.prepare(
      'SELECT id FROM artist_workflow_stages WHERE artist_id = ? ORDER BY sort_order LIMIT 1 OFFSET 1'
    ).get(artistId) as { id: number }
    orders.updateOrderStatus(order.id, 'wip')
    expect(advanceStage(order.id, second.id)).toMatchObject({ current_stage_id: second.id, status: 'wip' })
    expect(() => orders.updateOrderStatus(order.id, 'confirmed')).toThrow('INVALID_TRANSITION')
    const pending = orders.createOrder({ artistId, clientQq: '222' })
    expect(advanceStage(pending.id, second.id).status).toBe('confirmed')
  })
})
