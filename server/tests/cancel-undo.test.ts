// ============================================
// 815 拍板 #1：取消 5 秒撤销（窗口存 DB）回归
// ①取消带窗口 ②窗口内撤销恢复原状 ③过期 410 ④只撤最近一次（新取消作废旧窗口）
// ⑤窗口期内队列不动、结算后重排 ⑥路由层 cancel/cancel-undo 契约
// ⑦撤销复活后补队列重排防撞号（M-2）⑧作废旧窗口立即补结队列（L-10）——审计批 260830
// ============================================
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as orderRead from '../src/features/order/order-read.js'
import type { FastifyInstance } from 'fastify'
import { db, cleanDb, seedArtist, seedOrder, type ArtistRow } from './setup.js'
import { buildApp } from '../src/app.js'
import { createSession } from '../src/features/auth/auth.service.js'
import * as orderService from '../src/features/order/order.service.js'

/** cancel_undo_windows 行（测试消费字段） */
interface UndoWindowRow {
  prev_status: string
  consumed: number
}

/** order_activity_logs 行（detail_json 字段） */
interface LogRow {
  detail_json: string | null
}

/** 读取订单当前队列位次 */
const pos = (orderId: number): number =>
  (db.prepare('SELECT queue_position FROM orders WHERE id = ?').get(orderId) as { queue_position: number }).queue_position

describe('取消 5 秒撤销（815 拍板 #1）', () => {
  let artist: ArtistRow

  beforeEach(() => {
    cleanDb()
    artist = seedArtist()
  })

  const windowRows = (orderId: number): UndoWindowRow[] =>
    db.prepare('SELECT * FROM cancel_undo_windows WHERE order_id = ? ORDER BY id DESC').all(orderId) as UndoWindowRow[]

  it('TC-CU-01: 取消写窗口；窗口内撤销恢复原状态并留痕', () => {
    const order = seedOrder(artist.id, { order_no: 'CU-001', status: 'wip' })

    const cancelled = orderService.cancelOrderWithUndo(order.id)
    expect(cancelled.status).toBe('cancelled')
    expect(windowRows(order.id)).toHaveLength(1)
    expect(windowRows(order.id)[0].prev_status).toBe('wip')
    expect(windowRows(order.id)[0].consumed).toBe(0)

    const restored = orderService.undoCancelOrder(order.id, artist.id)
    expect(restored.status).toBe('wip')
    expect(windowRows(order.id)[0].consumed).toBe(1)
    // 撤销留痕（status_change + undo 标记）
    const logs = db.prepare(
      "SELECT detail_json FROM order_activity_logs WHERE order_id = ? AND action_type = 'status_change'"
    ).all(order.id) as LogRow[]
    const undoLog = logs.filter(l => l.detail_json && JSON.parse(l.detail_json).undo === true)
    expect(undoLog).toHaveLength(1)
  })

  it('两个请求读到同一活动快照时，未传版本的后写不能替换先写的撤销窗口', () => {
    const order = seedOrder(artist.id, { order_no: 'CU-RACE', status: 'wip' })
    const snapshot = orderRead.getOrder(order.id)!
    orderService.cancelOrderWithUndo(order.id)
    const windows = windowRows(order.id)
    // 模拟第二个写入者在第一个事务提交前已读过这一单。
    const read = vi.spyOn(orderRead, 'getOrder').mockReturnValueOnce(snapshot)
    try {
      expect(() => orderService.cancelOrderWithUndo(order.id)).toThrow('ORDER_CONFLICT')
      expect(windowRows(order.id)).toEqual(windows)
    } finally {
      read.mockRestore()
    }
    expect(orderService.undoCancelOrder(order.id, artist.id).status).toBe('wip')
  })

  it.each(['omitted', 'current', 'stale'])('重复取消不替换可撤销窗口（%s）', mode => {
    const order = seedOrder(artist.id, { order_no: 'CU-RETRY', status: 'wip' })
    const cancelled = orderService.cancelOrderWithUndo(order.id)
    const windows = windowRows(order.id)
    const version = mode === 'omitted' ? undefined : cancelled.version - Number(mode === 'stale')

    expect(() => orderService.cancelOrderWithUndo(order.id, false, version)).toThrow('ORDER_CONFLICT')
    expect(windowRows(order.id)).toEqual(windows)
    expect(orderService.undoCancelOrder(order.id, artist.id).status).toBe('wip')
  })

  it('TC-CU-02: 窗口过期后撤销 → 410', () => {
    const order = seedOrder(artist.id, { order_no: 'CU-002', status: 'wip' })
    orderService.cancelOrderWithUndo(order.id)
    // 把窗口拨到过去
    db.prepare('UPDATE cancel_undo_windows SET expires_at = ? WHERE order_id = ?').run(Date.now() - 1000, order.id)

    expect(() => orderService.undoCancelOrder(order.id, artist.id)).toThrow('CANCEL_UNDO_EXPIRED')
    // 订单保持已取消
    expect((db.prepare('SELECT status FROM orders WHERE id = ?').get(order.id) as { status: string }).status).toBe('cancelled')
  })

  it('TC-CU-03: 只撤最近一次——新取消作废旧窗口', () => {
    const o1 = seedOrder(artist.id, { order_no: 'CU-003', status: 'wip' })
    const o2 = seedOrder(artist.id, { order_no: 'CU-004', status: 'wip' })

    orderService.cancelOrderWithUndo(o1.id)
    orderService.cancelOrderWithUndo(o2.id)

    // o1 的窗口已被作废（consumed=2），不可再撤
    expect(windowRows(o1.id)[0].consumed).toBe(2)
    expect(() => orderService.undoCancelOrder(o1.id, artist.id)).toThrow('CANCEL_UNDO_EXPIRED')
    // o2 的窗口有效
    expect(orderService.undoCancelOrder(o2.id, artist.id).status).toBe('wip')
  })

  it('TC-CU-04: 窗口期内队列位置不动，过期结算后重排', () => {
    const o1 = seedOrder(artist.id, { order_no: 'CU-005', status: 'wip', queue_position: 1 })
    const o2 = seedOrder(artist.id, { order_no: 'CU-006', status: 'wip', queue_position: 2 })

    orderService.cancelOrderWithUndo(o1.id)
    // 撤销期内：o2 位置保持原样（队列未重排）
    expect(pos(o2.id)).toBe(2)

    // 窗口拨到过去后结算
    db.prepare('UPDATE cancel_undo_windows SET expires_at = ? WHERE order_id = ?').run(Date.now() - 1000, o1.id)
    orderService.settleExpiredUndoWindows(artist.id)
    expect(pos(o2.id)).toBe(1)
    expect(windowRows(o1.id)[0].consumed).toBe(2)
  })

  it('TC-CU-05: 已收款取消仍需显式确认（409）', () => {
    const order = seedOrder(artist.id, { order_no: 'CU-007', status: 'wip' })
    db.prepare('UPDATE orders SET paid_total_cents = 5000 WHERE id = ?').run(order.id)

    expect(() => orderService.cancelOrderWithUndo(order.id)).toThrow('CANCEL_WITH_PAYMENT')
    expect(orderService.cancelOrderWithUndo(order.id, true).status).toBe('cancelled')
  })

  // ─── 审计批 260830：M-2 / L-10 队列补结回归 ───

  it('TC-CU-07: M-2——窗口期内其他单已重排，撤销复活后补重排不撞号', () => {
    const o1 = seedOrder(artist.id, { order_no: 'CU-011', status: 'wip', queue_position: 1 })
    const o2 = seedOrder(artist.id, { order_no: 'CU-012', status: 'wip', queue_position: 2 })
    const o3 = seedOrder(artist.id, { order_no: 'CU-013', status: 'wip', queue_position: 3 })

    orderService.cancelOrderWithUndo(o1.id)
    // 窗口期内另一单交付 → updateOrderStatus 触发全局重排：o3 顶到 1
    orderService.updateOrderStatus(o2.id, 'delivered')
    expect(pos(o3.id)).toBe(1)

    // 撤销复活 o1——旧位次 1 与 o3 撞号；修复后撤销时补一次重排
    const restored = orderService.undoCancelOrder(o1.id, artist.id)
    expect(restored.status).toBe('wip')
    // 活跃单（o1、o3）位次必须是 1..2 的排列——无重复、无空洞
    const positions = [pos(o1.id), pos(o3.id)].sort((a, b) => a - b)
    expect(positions).toEqual([1, 2])
  })

  it('TC-CU-08: L-10——新取消作废旧窗口时立即补结队列（不等结算扫描）', () => {
    const o1 = seedOrder(artist.id, { order_no: 'CU-014', status: 'wip', queue_position: 1 })
    const o2 = seedOrder(artist.id, { order_no: 'CU-015', status: 'wip', queue_position: 2 })
    const o3 = seedOrder(artist.id, { order_no: 'CU-016', status: 'wip', queue_position: 3 })

    orderService.cancelOrderWithUndo(o1.id)
    // 首次取消无旧窗口可作废 → 队列延迟结算语义不变：o3 保持 3（同 TC-CU-04）
    expect(pos(o3.id)).toBe(3)

    // 第二次取消作废 o1 的窗口 → 被作废窗口立即补结：o3 顶到 1
    orderService.cancelOrderWithUndo(o2.id)
    expect(windowRows(o1.id)[0].consumed).toBe(2) // o1 窗口已作废（不再被结算扫描重复处理）
    expect(pos(o3.id)).toBe(1) // 旧缺口：此处会滞留为 3 直到下次队列写操作
    // o2 的新窗口有效，仍可撤销
    expect(orderService.undoCancelOrder(o2.id, artist.id).status).toBe('wip')
  })
})

describe('取消撤销与分区名额', () => {
  beforeEach(() => cleanDb())

  function setupQueue(formal: number, buffer: number, autoPromote = true) {
    const artist = seedArtist()
    db.prepare('UPDATE artists SET batch_limit = ?, buffer_limit = ?, auto_promote = ? WHERE id = ?')
      .run(formal, buffer, Number(autoPromote), artist.id)
    const create = () => orderService.createOrder({ artistId: artist.id, clientQq: '123456', source: 'manual' }).id
    const undo = (id: number) => orderService.undoCancelOrder(id, artist.id)
    const zone = (id: number) => orderService.getOrder(id)?.queue_zone
    return { artist, create, undo, zone }
  }

  it('候补空位被新单占用则拒绝恢复；不消费窗口，扩容后可重试', () => {
    const { artist, create, undo, zone } = setupQueue(1, 1)
    create()
    const b = create()
    const cancelled = orderService.cancelOrderWithUndo(b)
    const c = create()
    expect(zone(c)).toBe('buffer')
    expect(() => undo(b)).toThrow(expect.objectContaining({ code: 'BATCH_FULL_ACTION', statusCode: 409 }))
    expect(orderService.getOrder(b)).toMatchObject({ status: 'cancelled', version: cancelled.version })
    db.prepare('UPDATE artists SET buffer_limit = 2 WHERE id = ?').run(artist.id)
    expect(undo(b)).toMatchObject({ status: 'pending', queue_zone: 'buffer' })
  })

  it('关闭名额限制后，旧候补仍可恢复', () => {
    const { artist, create, undo } = setupQueue(1, 1)
    create()
    const b = create()
    orderService.cancelOrderWithUndo(b)
    db.prepare('UPDATE artists SET batch_limit = NULL, buffer_limit = 0 WHERE id = ?').run(artist.id)
    expect(undo(b)).toMatchObject({ status: 'pending', queue_zone: 'buffer' })
  })

  it('连续取消正式单只补旧空位，最新取消可撤销', () => {
    const { create, undo, zone } = setupQueue(2, 2)
    const a = create(), b = create(), c = create(), d = create()
    orderService.cancelOrderWithUndo(a)
    orderService.cancelOrderWithUndo(b)
    expect(zone(c)).toBe('formal')
    expect(zone(d)).toBe('buffer')
    expect(undo(b)).toMatchObject({ status: 'pending', queue_zone: 'formal' })
    expect(zone(d)).toBe('buffer')
  })

  it('连续取消后最新窗口过期，结算补满余位', () => {
    const { artist, create, zone } = setupQueue(2, 2)
    const a = create(), b = create(), c = create(), d = create()
    orderService.cancelOrderWithUndo(a)
    orderService.cancelOrderWithUndo(b)
    expect(zone(d)).toBe('buffer')
    db.prepare('UPDATE cancel_undo_windows SET expires_at = ? WHERE order_id = ?').run(Date.now() - 1, b)
    orderService.settleExpiredUndoWindows(artist.id)
    expect([zone(c), zone(d)]).toEqual(['formal', 'formal'])
  })

  it.each([true, false])('过期后直接建单，按自动递补开关分区（autoPromote=%s）', autoPromote => {
    const { create, zone } = setupQueue(1, 1, autoPromote)
    const a = create(), b = create()
    orderService.cancelOrderWithUndo(a)
    db.prepare('UPDATE cancel_undo_windows SET expires_at = ? WHERE order_id = ?').run(Date.now() - 1, a)
    const c = create()
    expect([zone(b), zone(c)]).toEqual(autoPromote ? ['formal', 'buffer'] : ['buffer', 'formal'])
  })

  it('未过期时建单不提前触发自动递补', () => {
    const { create, zone } = setupQueue(1, 1)
    const a = create(), b = create()
    orderService.cancelOrderWithUndo(a)
    const c = create()
    expect([zone(b), zone(c)]).toEqual(['buffer', 'formal'])
  })

  it('第二次取消的是候补单，不应保留正式名额', () => {
    const { create, undo, zone } = setupQueue(1, 2)
    const a = create(), b = create(), c = create()
    orderService.cancelOrderWithUndo(a)
    orderService.cancelOrderWithUndo(b)
    expect(zone(c)).toBe('formal')
    expect(undo(b)).toMatchObject({ status: 'pending', queue_zone: 'buffer' })
  })
})

describe('取消撤销路由层（815 拍板 #1）', () => {
  let app: FastifyInstance

  beforeEach(async () => {
    cleanDb()
    app = await buildApp({ logger: false })
    await app.ready()
  })

  afterEach(async () => { await app.close() })

  it('TC-CU-06: POST /cancel 返回 undoWindowMs；/cancel-undo 恢复状态', async () => {
    const artist = seedArtist()
    const order = seedOrder(artist.id, { order_no: 'CU-010', status: 'wip' })
    const token = createSession(artist.id, artist.token_version)
    const headers = { Authorization: `Bearer ${token}` }

    const cancelRes = await app.inject({
      method: 'POST',
      url: `/api/artist/orders/${order.id}/cancel`,
      headers,
      payload: {}
    })
    expect(cancelRes.statusCode).toBe(200)
    expect(cancelRes.json().status).toBe('cancelled')
    expect(cancelRes.json().undoWindowMs).toBe(5000)

    const undoRes = await app.inject({
      method: 'POST',
      url: `/api/artist/orders/${order.id}/cancel-undo`,
      headers
    })
    expect(undoRes.statusCode).toBe(200)
    expect(undoRes.json().status).toBe('wip')

    // 二次撤销：订单已恢复非 cancelled，状态检查先行拦截（400）
    const again = await app.inject({
      method: 'POST',
      url: `/api/artist/orders/${order.id}/cancel-undo`,
      headers
    })
    expect(again.statusCode).toBe(400)
    expect(again.json().code).toBe('INVALID_TRANSITION')
  })

  it('TC-CU-09: 窗口期内名额被递补填满 → 撤销取消被拒（审计 #21 补充 B）', () => {
    const artist = seedArtist({ qq_number: '99809', subdomain: 'cu-009' })
    db.prepare('UPDATE artists SET batch_limit = 1 WHERE id = ?').run(artist.id)
    const a = seedOrder(artist.id, { order_no: 'CU-009', status: 'wip', queue_zone: 'formal', queue_position: 1 })
    const b = seedOrder(artist.id, { order_no: 'CU-010', status: 'pending', queue_zone: 'buffer', queue_position: 1 })

    orderService.cancelOrderWithUndo(a.id)
    // 窗口期内把缓冲区订单递补进来，占掉唯一名额
    orderService.promoteOrder(b.id)

    expect(() => orderService.undoCancelOrder(a.id, artist.id)).toThrow('BATCH_FULL_ACTION')
    const after = db.prepare('SELECT status FROM orders WHERE id = ?').get(a.id) as { status: string }
    expect(after.status).toBe('cancelled')
  })
})
