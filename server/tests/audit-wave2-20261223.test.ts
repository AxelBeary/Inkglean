import { describe, it, expect, beforeEach } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { db, cleanDb, seedArtist, seedOrder, type ArtistRow } from './setup.js'
import { createSession } from '../src/features/auth/auth.service.js'
import { buildApp } from '../src/app.js'
import { AGREEMENT_VERSION } from '../src/shared/legal-versions.js'
import { deliverOrderWithoutFile } from '../src/features/order/order-gallery.service.js'
import { getArtistOrders } from '../src/features/order/order-read.js'

describe('Audit Wave 2 回归（三轨日期接线 + 买家摘要 + 交付锁分期 + LIKE 转义）', () => {
  let app: FastifyInstance
  let artist: ArtistRow

  beforeEach(async () => {
    cleanDb()
    artist = seedArtist({ qq_number: '50005', subdomain: 'wave2-artist', name: '二期画师' })
    app = await buildApp({ logger: false })
    await app.ready()
  })

  function artistToken(a: ArtistRow = artist): string {
    return createSession(a.id, a.token_version)
  }

  it('POST /api/orders 写入 orderTimezone 与 buyerExpectedDate 并留存 client 侧日期历史，拒绝非法值', async () => {
    const validConsent = {
      agreeRules: true,
      termsAgreed: true,
      crossBorderAgreed: true,
      agreementVersionDisplayed: AGREEMENT_VERSION,
      consentLocale: 'zh-CN'
    }

    const badTz = await app.inject({
      method: 'POST',
      url: '/api/orders',
      payload: {
        subdomain: artist.subdomain,
        clientQq: '123456',
        clientName: '买家A',
        description: '需求说明',
        orderTimezone: 'Mars/Olympus',
        ...validConsent
      }
    })
    expect(badTz.statusCode).toBe(400)

    const badDate = await app.inject({
      method: 'POST',
      url: '/api/orders',
      payload: {
        subdomain: artist.subdomain,
        clientQq: '123456',
        clientName: '买家A',
        description: '需求说明',
        buyerExpectedDate: '2026-02-31',
        ...validConsent
      }
    })
    expect(badDate.statusCode).toBe(400)

    const ok = await app.inject({
      method: 'POST',
      url: '/api/orders',
      payload: {
        subdomain: artist.subdomain,
        clientQq: '123456',
        clientName: '买家A',
        description: '需求说明',
        orderTimezone: 'America/Los_Angeles',
        buyerExpectedDate: '2027-03-15',
        ...validConsent
      }
    })
    expect(ok.statusCode).toBe(200)
    const { orderNo, customerToken } = ok.json() as { orderNo: string; customerToken: string }

    const row = db.prepare(
      'SELECT id, order_timezone, buyer_expected_date FROM orders WHERE order_no = ?'
    ).get(orderNo) as { id: number; order_timezone: string | null; buyer_expected_date: string | null }
    expect(row.order_timezone).toBe('America/Los_Angeles')
    expect(row.buyer_expected_date).toBe('2027-03-15')

    const events = db.prepare(
      'SELECT field, new_value, actor_role FROM order_date_events WHERE order_id = ? ORDER BY id ASC'
    ).all(row.id) as Array<{ field: string; new_value: string | null; actor_role: string }>
    expect(events).toEqual([
      { field: 'order_timezone', new_value: 'America/Los_Angeles', actor_role: 'client' },
      { field: 'buyer_expected_date', new_value: '2027-03-15', actor_role: 'client' }
    ])

    // 买家凭查单令牌导出脱敏摘要：含白名单字段且零 PII
    const summaryRes = await app.inject({
      method: 'GET',
      url: `/api/orders/track/${orderNo}/summary?locale=en`,
      headers: { 'x-order-token': customerToken }
    })
    expect(summaryRes.statusCode).toBe(200)
    const summary = summaryRes.json()
    expect(summary.format).toBe('inkglean-order-summary-v1')
    expect(summary.order.orderNo).toBe(orderNo)
    expect(summary.order.dateFact.orderTimezone).toBe('America/Los_Angeles')
    expect(JSON.stringify(summary)).not.toContain('123456')
    expect(JSON.stringify(summary)).not.toContain(customerToken)

    // 错令牌或缺失令牌一律 404
    const badSummary = await app.inject({
      method: 'GET',
      url: `/api/orders/track/${orderNo}/summary`,
      headers: { 'x-order-token': 'wrong-token' }
    })
    expect(badSummary.statusCode).toBe(404)
  })

  it('POST /api/artist/orders/manual 支持 orderTimezone 与 buyerExpectedDate 且历史记为 artist', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/artist/orders/manual',
      headers: { Authorization: `Bearer ${artistToken()}` },
      payload: {
        clientQq: '987654',
        clientName: '私单客户',
        description: '外接私单',
        orderTimezone: 'Asia/Tokyo',
        buyerExpectedDate: '2027-04-01'
      }
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.order_timezone).toBe('Asia/Tokyo')
    expect(body.buyer_expected_date).toBe('2027-04-01')

    const events = db.prepare(
      'SELECT field, new_value, actor_role FROM order_date_events WHERE order_id = ? ORDER BY id ASC'
    ).all(body.id) as Array<{ field: string; new_value: string | null; actor_role: string }>
    expect(events).toEqual([
      { field: 'order_timezone', new_value: 'Asia/Tokyo', actor_role: 'artist' },
      { field: 'buyer_expected_date', new_value: '2027-04-01', actor_role: 'artist' }
    ])
  })

  it('PUT /api/artist/orders/:id/deadline 支持 confirmedDeliveryDate、不传时保留、事件均带 dateNote', async () => {
    const order = seedOrder(artist.id, { status: 'confirmed' })

    const r1 = await app.inject({
      method: 'PUT',
      url: `/api/artist/orders/${order.id}/deadline`,
      headers: { Authorization: `Bearer ${artistToken()}` },
      payload: {
        deadline: '2027-05-10',
        orderTimezone: 'Asia/Shanghai',
        confirmedDeliveryDate: '2027-05-12',
        dateNote: '双方确认档期'
      }
    })
    expect(r1.statusCode).toBe(200)
    expect(r1.json().confirmedDeliveryDate).toBe('2027-05-12')

    const events1 = db.prepare(
      'SELECT field, new_value, note FROM order_date_events WHERE order_id = ? ORDER BY id ASC'
    ).all(order.id) as Array<{ field: string; new_value: string | null; note: string | null }>
    expect(new Set(events1.map(e => e.field))).toEqual(new Set(['deadline', 'confirmed_delivery_date', 'order_timezone']))
    expect(events1.every(e => e.note === '双方确认档期')).toBe(true)

    // 后续只改 deadline（不传 confirmedDeliveryDate）不应清空 confirmed_delivery_date
    const r2 = await app.inject({
      method: 'PUT',
      url: `/api/artist/orders/${order.id}/deadline`,
      headers: { Authorization: `Bearer ${artistToken()}` },
      payload: { deadline: '2027-05-15' }
    })
    expect(r2.statusCode).toBe(200)
    expect(r2.json().confirmedDeliveryDate).toBe('2027-05-12')
  })

  it('deliverOrderWithoutFile 直接交付时同步锁定节点分期', () => {
    db.prepare(
      "INSERT INTO artist_workflow_stages (artist_id, name, sort_order, takes_payment, basis_points) VALUES (?, '成图交付', 1, 1, 10000)"
    ).run(artist.id)
    const order = seedOrder(artist.id, { status: 'wip' })
    db.prepare('UPDATE orders SET final_price_cents = 10000, total_price_cents = 10000, paid_total_cents = 0 WHERE id = ?')
      .run(order.id)
    db.prepare(
      "INSERT INTO order_payment_installments (order_id, label, basis_points, amount_cents, sort_order, locked, locked_reason) VALUES (?, '交付尾款', 10000, 10000, 1, 0, NULL)"
    ).run(order.id)

    deliverOrderWithoutFile(order.id)

    const inst = db.prepare('SELECT locked, locked_reason FROM order_payment_installments WHERE order_id = ?')
      .get(order.id) as { locked: number; locked_reason: string | null }
    expect(inst.locked).toBe(1)
    expect(inst.locked_reason).toBe('completed')
  })

  it('getArtistOrders 搜索词包含 % 与 _ 时严格转义，不误匹配无关订单', () => {
    seedOrder(artist.id, { client_name: '100%_vip', description: '含通配符客户' })
    seedOrder(artist.id, { client_name: '10000Xvip', description: '普通客户' })

    const res = getArtistOrders(artist.id, undefined, { q: '100%_' })
    expect(res.items.map(i => i.client_name)).toEqual(['100%_vip'])
  })
})
