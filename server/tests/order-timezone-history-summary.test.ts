// REQ-045（W7A · v90）路由级测试：订单时区 + 日期变更历史 + 脱敏摘要真路由
//
// 全部走真实 Fastify buildApp 注入（含 preHandler / schema / 错误处理链），不直调 service。
// 覆盖：
//   - PUT /api/artist/orders/:id/deadline 带合法 Asia/Tokyo + dateNote
//     → 同事务落库、产生 order_date_events（deadline + order_timezone 两行）、
//       绝不覆盖已设置的 confirmed_delivery_date
//   - 非法时区（Mars/Olympus / UTC+8）→ 400 VALIDATION 且不产生任何历史行
//   - 乐观锁兼容：不传 version 照常成功（既有调用面零破坏）
//   - GET /api/orders/track/:orderNo → 三轨日期 + dateHistory，不泄露 artist_note
//   - GET /api/artist/orders/:id/summary → 本人 200 白名单摘要（零 trackToken/clientQq/artistNote）、
//     跨画师 404（requireOwnOrder 防枚举现行惯例，同 publish-artwork.test.ts 口径）、
//     未设时区单 dateFact.timezoneConfirmed === false
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { db, cleanDb, seedArtist, seedOrder, type ArtistRow } from './setup.js'
import { createSession } from '../src/features/auth/auth.service.js'
import { buildApp } from '../src/app.js'

interface DateEventRow {
  id: number
  field: string
  actor_role: string
  old_value: string | null
  new_value: string | null
  note: string | null
  order_timezone: string | null
}

function eventsOf(orderId: number): DateEventRow[] {
  return db.prepare(
    'SELECT id, field, actor_role, old_value, new_value, note, order_timezone FROM order_date_events WHERE order_id = ? ORDER BY id ASC'
  ).all(orderId) as DateEventRow[]
}

function tokenFor(artist: ArtistRow): string {
  return createSession(artist.id, artist.token_version ?? 0)
}

describe('REQ-045 W7A: 订单时区 + 日期变更历史 + 脱敏摘要真路由', () => {
  let app: FastifyInstance

  beforeAll(async () => {
    app = await buildApp({ logger: false })
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(() => {
    cleanDb()
  })

  it('TC-W7A-01: PUT deadline 带合法 Asia/Tokyo + dateNote → 落库 + 双行历史 + 不覆盖 confirmed_delivery_date', async () => {
    const artist = seedArtist({ qq_number: '45001', subdomain: 'w7a1' })
    const order = seedOrder(artist.id, { status: 'pending' })
    // 预设确认交付日：deadline 写路径绝不允许碰它
    db.prepare('UPDATE orders SET confirmed_delivery_date = ? WHERE id = ?').run('2026-12-25', order.id)

    const res = await app.inject({
      method: 'PUT',
      url: `/api/artist/orders/${order.id}/deadline`,
      headers: { authorization: `Bearer ${tokenFor(artist)}` },
      payload: { deadline: '2026-12-20T12:00:00Z', orderTimezone: 'Asia/Tokyo', dateNote: '买家要求按东京时间计算' }
    })
    expect(res.statusCode).toBe(200)

    const row = db.prepare(
      'SELECT deadline, order_timezone, confirmed_delivery_date, version FROM orders WHERE id = ?'
    ).get(order.id) as { deadline: string; order_timezone: string; confirmed_delivery_date: string; version: number }
    expect(row.order_timezone).toBe('Asia/Tokyo')
    expect(row.deadline).toBe('2026-12-20 12:00:00')
    // 三轨独立：确认交付日原样未动
    expect(row.confirmed_delivery_date).toBe('2026-12-25')

    const events = eventsOf(order.id)
    expect(events).toHaveLength(2)
    expect(events.map(e => e.field)).toEqual(['deadline', 'order_timezone'])
    for (const e of events) {
      expect(e.actor_role).toBe('artist')
      expect(e.note).toBe('买家要求按东京时间计算')
      expect(e.order_timezone).toBe('Asia/Tokyo')
    }
    expect(events[0].old_value).toBeNull()
    expect(events[0].new_value).toBe('2026-12-20 12:00:00')
    expect(events[1].old_value).toBeNull()
    expect(events[1].new_value).toBe('Asia/Tokyo')

    // 写路由直接返回的增强对象即携带最新 orderTimezone 与 dateHistory，前端直接覆盖 order 不丢失流水
    const putBody = res.json() as { orderTimezone: string | null; confirmedDeliveryDate: string | null; dateHistory: Array<{ field: string; note: string | null }> }
    expect(putBody.orderTimezone).toBe('Asia/Tokyo')
    expect(putBody.confirmedDeliveryDate).toBe('2026-12-25')
    expect(putBody.dateHistory).toHaveLength(2)
    expect(putBody.dateHistory[0].note).toBe('买家要求按东京时间计算')
  })

  it('TC-W7A-02: 传非法时区 Mars/Olympus 或 UTC+8 → 400 VALIDATION 且不产生历史行', async () => {
    const artist = seedArtist({ qq_number: '45002', subdomain: 'w7a2' })
    const order = seedOrder(artist.id, { status: 'pending' })

    for (const badTz of ['Mars/Olympus', 'UTC+8']) {
      const res = await app.inject({
        method: 'PUT',
        url: `/api/artist/orders/${order.id}/deadline`,
        headers: { authorization: `Bearer ${tokenFor(artist)}` },
        payload: { deadline: '2026-12-20T12:00:00Z', orderTimezone: badTz }
      })
      expect(res.statusCode, `时区 ${badTz} 应 400`).toBe(400)
      expect(res.json().code).toBe('VALIDATION')
    }

    // 校验在事务外先拒：单子没被改、一行历史都没有
    const row = db.prepare('SELECT deadline, order_timezone FROM orders WHERE id = ?').get(order.id) as { deadline: string | null; order_timezone: string | null }
    expect(row.deadline).toBeNull()
    expect(row.order_timezone).toBeNull()
    expect(eventsOf(order.id)).toHaveLength(0)
  })

  it('TC-W7A-03: 不传 orderTimezone 的旧式调用完全兼容（不碰时区，只记 deadline 历史）', async () => {
    const artist = seedArtist({ qq_number: '45003', subdomain: 'w7a3' })
    const order = seedOrder(artist.id, { status: 'pending' })

    const res = await app.inject({
      method: 'PUT',
      url: `/api/artist/orders/${order.id}/deadline`,
      headers: { authorization: `Bearer ${tokenFor(artist)}` },
      payload: { deadline: '2026-12-18T12:00:00Z' }
    })
    expect(res.statusCode).toBe(200)
    const row = db.prepare('SELECT deadline, order_timezone FROM orders WHERE id = ?').get(order.id) as { deadline: string; order_timezone: string | null }
    expect(row.order_timezone).toBeNull()
    const events = eventsOf(order.id)
    expect(events).toHaveLength(1)
    expect(events[0].field).toBe('deadline')
  })

  it('TC-W7A-04: GET /api/orders/track/:orderNo 返回三轨日期 + dateHistory，且不泄露 artist_note', async () => {
    const artist = seedArtist({ qq_number: '45004', subdomain: 'w7a4' })
    const order = seedOrder(artist.id, { status: 'pending' })
    // 埋一条画师内部备注（track 绝不允许下发）
    db.prepare("INSERT INTO order_notes (order_id, content, created_by) VALUES (?, ?, 'artist')").run(order.id, '内部排期备注，勿外传')
    db.prepare('UPDATE orders SET order_timezone = ?, buyer_expected_date = ?, confirmed_delivery_date = ? WHERE id = ?')
      .run('Asia/Tokyo', '2026-12-22', '2026-12-26', order.id)
    db.prepare(`INSERT INTO order_date_events (order_id, field, actor_role, old_value, new_value, note, order_timezone)
                VALUES (?, 'deadline', 'artist', NULL, '2026-12-20 00:00:00', '首次约定', 'Asia/Tokyo')`).run(order.id)

    const res = await app.inject({
      method: 'GET',
      url: `/api/orders/track/${order.order_no}`,
      headers: { 'x-order-token': order.customerToken }
    })
    expect(res.statusCode).toBe(200)
    const body = res.json() as Record<string, unknown>
    expect(body.orderTimezone).toBe('Asia/Tokyo')
    expect(body.buyerExpectedDate).toBe('2026-12-22')
    expect(body.confirmedDeliveryDate).toBe('2026-12-26')
    const history = body.dateHistory as Array<Record<string, unknown>>
    expect(history).toHaveLength(1)
    expect(history[0].field).toBe('deadline')
    expect(history[0].actorRole).toBe('artist')
    expect(history[0].oldValue).toBeNull()
    expect(history[0].newValue).toBe('2026-12-20 00:00:00')
    // 不泄露：手写白名单响应里不得出现 artist_note / notes
    expect(body.artistNote).toBeUndefined()
    expect(body.notes).toBeUndefined()
    expect(JSON.stringify(body)).not.toContain('内部排期备注')
    expect(JSON.stringify(body)).not.toContain('artist_note')
  })

  it('TC-W7A-05: GET /api/artist/orders/:id/summary 本人 200 白名单摘要（零 trackToken/clientQq/artistNote）', async () => {
    const artist = seedArtist({ qq_number: '45005', subdomain: 'w7a5', name: '测试画师五' })
    const order = seedOrder(artist.id, { status: 'pending' })
    db.prepare('UPDATE orders SET order_timezone = ? WHERE id = ?').run('Asia/Tokyo', order.id)
    db.prepare(`INSERT INTO order_date_events (order_id, field, actor_role, old_value, new_value, note, order_timezone)
                VALUES (?, 'order_timezone', 'artist', NULL, 'Asia/Tokyo', '东京', 'Asia/Tokyo')`).run(order.id)

    const res = await app.inject({
      method: 'GET',
      url: `/api/artist/orders/${order.id}/summary`,
      headers: { authorization: `Bearer ${tokenFor(artist)}` }
    })
    expect(res.statusCode).toBe(200)
    const body = res.json() as Record<string, unknown>
    expect(body.format).toBe('inkglean-order-summary-v1')
    expect(body.recordSource).toBe('site_recorded_facts_only')
    expect(body.orderTimezone).toBeUndefined() // 白名单结构：时区只存在于 dateFact

    const raw = JSON.stringify(body)
    for (const poison of ['trackToken', 'track_token', 'clientQq', 'client_qq', 'artistNote', 'artist_note', 'customer_token_hash']) {
      expect(raw, `摘要不得包含 ${poison}`).not.toContain(poison)
    }
    // 时区已确认 + 真实历史进 statements
    const o = body.order as Record<string, unknown>
    const dateFact = o.dateFact as Record<string, unknown>
    expect(dateFact.orderTimezone).toBe('Asia/Tokyo')
    expect(dateFact.timezoneConfirmed).toBe(true)
    const statements = o.statements as Array<Record<string, unknown>>
    expect(statements).toHaveLength(1)
    expect(statements[0].actor).toBe('artist')
    expect(String(statements[0].content)).toContain('order_timezone')
    expect(String(statements[0].content)).toContain('Asia/Tokyo')
  })

  it('TC-W7A-06: 跨画师访问 summary → 404（requireOwnOrder 防枚举现行惯例）', async () => {
    const owner = seedArtist({ qq_number: '45006', subdomain: 'w7a6' })
    const other = seedArtist({ qq_number: '45007', subdomain: 'w7a7' })
    const order = seedOrder(owner.id, { status: 'pending' })

    const res = await app.inject({
      method: 'GET',
      url: `/api/artist/orders/${order.id}/summary`,
      headers: { authorization: `Bearer ${tokenFor(other)}` }
    })
    expect(res.statusCode).toBe(404)
    expect(res.json().code).toBe('ORDER_NOT_FOUND')
  })

  it('TC-W7A-07: 未设时区单 summary → dateFact.timezoneConfirmed === false，且不做逾期判断', async () => {
    const artist = seedArtist({ qq_number: '45008', subdomain: 'w7a8' })
    const order = seedOrder(artist.id, { status: 'pending' })

    const res = await app.inject({
      method: 'GET',
      url: `/api/artist/orders/${order.id}/summary`,
      headers: { authorization: `Bearer ${tokenFor(artist)}` }
    })
    expect(res.statusCode).toBe(200)
    const o = (res.json() as Record<string, unknown>).order as Record<string, unknown>
    const dateFact = o.dateFact as Record<string, unknown>
    expect(dateFact.orderTimezone).toBeNull()
    expect(dateFact.timezoneConfirmed).toBe(false)
    expect(String(dateFact.calendarDayNote)).toContain('未确认')
    expect((o.statements as unknown[])).toHaveLength(0)
  })

  it('画师添加减价项后仍可导出摘要，保留抵扣金额且不泄露说明', async () => {
    const artist = seedArtist()
    const order = seedOrder(artist.id)
    db.prepare('UPDATE orders SET final_price_cents = 15000 WHERE id = ?').run(order.id)
    const headers = { authorization: `Bearer ${tokenFor(artist)}` }
    const added = await app.inject({
      method: 'POST',
      url: `/api/artist/orders/${order.id}/extra-items`,
      headers,
      payload: { name: '抵扣', priceCents: -5000, description: '内部说明' }
    })
    expect(added.statusCode).toBe(200)
    const res = await app.inject({ method: 'GET', url: `/api/artist/orders/${order.id}/summary`, headers })
    expect(res.statusCode).toBe(200)
    expect(res.json().order.pricing).toMatchObject({ isFreeOrder: false, finalPriceCents: 10000 })
    expect(res.json().order.pricing.extraItems).toEqual([{ name: '抵扣', priceCents: -5000 }])
    expect(res.body).not.toContain('内部说明')
  })

  it('摘要拒绝小数分的最终价，不能被旧单回退逻辑静默取整', async () => {
    const artist = seedArtist()
    const order = seedOrder(artist.id)
    db.prepare('UPDATE orders SET final_price_cents = 12.5, total_price_cents = 500 WHERE id = ?').run(order.id)
    const res = await app.inject({
      method: 'GET',
      url: `/api/artist/orders/${order.id}/summary`,
      headers: { authorization: `Bearer ${tokenFor(artist)}` }
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('VALIDATION')
  })

  it.each([
    { total: 2400, snapshot: 20, expected: 2400 },
    { total: null, snapshot: 18.35, expected: 1835 },
    { total: 0, snapshot: 25, expected: 0 },
    { total: null, snapshot: null, expected: null }
  ])('摘要缺最终价时按订单记录取价，总价 $total 分，快照 $snapshot 元', async ({ total, snapshot, expected }) => {
    const artist = seedArtist()
    const order = seedOrder(artist.id)
    db.prepare('UPDATE orders SET final_price_cents = NULL, total_price_cents = ?, price_snapshot = ? WHERE id = ?')
      .run(total, snapshot, order.id)
    const res = await app.inject({
      method: 'GET',
      url: `/api/artist/orders/${order.id}/summary`,
      headers: { authorization: `Bearer ${tokenFor(artist)}` }
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().order.pricing).toMatchObject({ finalPriceCents: expected, isFreeOrder: expected === null })
  })
})
