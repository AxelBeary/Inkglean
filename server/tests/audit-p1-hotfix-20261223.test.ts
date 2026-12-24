import { describe, it, expect, beforeEach } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { db, cleanDb, seedArtist, seedOrder, type ArtistRow } from './setup.js'
import { createSession } from '../src/features/auth/auth.service.js'
import { buildApp } from '../src/app.js'
import { gcDatabaseTtl } from '../src/db/gc-database-ttl.js'
import { getSchedule } from '../src/features/artist/dashboard.service.js'
import { updateArtist } from '../src/features/artist/artist-account.service.js'
import { addExtraItem, deleteExtraItem } from '../src/features/order/order-pricing.js'
import { saveSiteInfo } from '../src/features/legal/site-info.service.js'
import { toLocalDateString } from '../src/utils/date.js'

function localDateOffset(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return toLocalDateString(d)
}

describe('Audit P1 Hotfix 回归（2026-12-23）', () => {
  let app: FastifyInstance
  let admin: ArtistRow
  let artist: ArtistRow
  let other: ArtistRow

  beforeEach(async () => {
    cleanDb()
    db.prepare(
      "DELETE FROM platform_config WHERE key IN ('stats_enabled','stats_mode','artist_stats_visible','operator_name','directory_enabled')"
    ).run()
    admin = seedArtist({ qq_number: '10001', subdomain: 'admin-fix' })
    db.prepare("UPDATE platform_config SET value = ? WHERE key = 'admin_qq'").run('10001')
    artist = seedArtist({ qq_number: '20002', subdomain: 'artist-fix', name: '画师本人名' })
    other = seedArtist({ qq_number: '30003', subdomain: 'other-fix', name: '其他画师' })
    app = await buildApp({ logger: false })
    await app.ready()
  })

  function adminToken(): string {
    return createSession(admin.id, admin.token_version, {
      authLevel: 'admin_verified',
      adminVerifiedAt: Date.now() as unknown as string
    })
  }

  function artistToken(a: ArtistRow = artist): string {
    return createSession(a.id, a.token_version)
  }

  it('订单摘要使用站点运营者名称而非画师名，无偿单已收为 null 不误报 ¥0.00', async () => {
    saveSiteInfo({ operatorName: '拾绘测试站点' })
    const order = seedOrder(artist.id, { status: 'confirmed' })
    db.prepare(
      'UPDATE orders SET final_price_cents = NULL, total_price_cents = NULL, price_snapshot = NULL, paid_total_cents = 0 WHERE id = ?'
    ).run(order.id)

    const res = await app.inject({
      method: 'GET',
      url: `/api/artist/orders/${order.id}/summary`,
      headers: { Authorization: `Bearer ${artistToken()}` }
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.siteName).toBe('拾绘测试站点')
    expect(body.order.artistName).toBe('画师本人名')
    expect(body.order.pricing.finalPriceCents).toBeNull()
    expect(body.order.pricing.paidTotalCents).toBeNull()
  })

  it('gcDatabaseTtl 按 last_seen_at 清理 anon_tokens，活跃续期令牌不被误删', () => {
    db.prepare(
      "INSERT INTO anon_tokens (token, created_at, last_seen_at) VALUES ('active-tok', datetime('now', '-45 days'), datetime('now', '-1 days'))"
    ).run()
    db.prepare(
      "INSERT INTO anon_tokens (token, created_at, last_seen_at) VALUES ('stale-tok', datetime('now', '-45 days'), datetime('now', '-35 days'))"
    ).run()

    gcDatabaseTtl(app.log, {
      events: 90,
      anonTokens: 30,
      referenceUpload: 1,
      previewUpload: 1,
      activityAdmin: 180,
      activityAuth: 90,
      activityOther: 90,
      orderText: 180,
      exposure: 90
    })

    const remaining = db.prepare('SELECT token FROM anon_tokens ORDER BY token').all() as Array<{ token: string }>
    expect(remaining.map(r => r.token)).toEqual(['active-tok'])
  })

  it('PUT /api/admin/tracking-config 同时传 statsMode=off 与 artistStatsVisible=false 保持 off，且曝光上报同步停采', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/admin/tracking-config',
      headers: { Authorization: `Bearer ${adminToken()}` },
      payload: { statsMode: 'off', artistStatsVisible: false }
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().statsMode).toBe('off')

    const exp = await app.inject({
      method: 'POST',
      url: '/api/portal/exposure',
      payload: { events: [{ slug: artist.subdomain, kind: 'impression', surface: 'hub' }] }
    })
    expect(exp.statusCode).toBe(200)
    expect(exp.json()).toEqual({ ok: true, received: 0, ignored: 1 })
  })

  it('dashboard.getSchedule 包含跨越整个 7 日窗口的进行中大单', () => {
    const order = seedOrder(artist.id, { status: 'wip', order_no: 'SPAN-001' })
    db.prepare('UPDATE orders SET start_date = ?, deadline = ? WHERE id = ?')
      .run(localDateOffset(-10), localDateOffset(20), order.id)

    const bars = getSchedule(artist.id)
    expect(bars.some(b => b.orderNo === 'SPAN-001')).toBe(true)
  })

  it('updateArtist 拒绝跨画师头像路径，且公告过期日接受今天、拒绝 2026-02-31', () => {
    expect(() => updateArtist(artist.id, { avatar: `images/${other.id}/stolen.png` })).toThrow()
    const okAvatar = updateArtist(artist.id, { avatar: `images/${artist.id}/mine.png` })
    expect(okAvatar?.avatar).toBe(`images/${artist.id}/mine.png`)

    const todayStr = toLocalDateString(new Date())
    const okDate = updateArtist(artist.id, { announcement_expires_at: todayStr })
    expect(okDate?.announcement_expires_at).toBe(todayStr)

    expect(() => updateArtist(artist.id, { announcement_expires_at: '2026-02-31' })).toThrow()
  })

  it('deleteExtraItem 删除负价减项时备注写 +金额而非不计费，且账本类型为 extra_item', () => {
    const order = seedOrder(artist.id, { status: 'done' })
    db.prepare('UPDATE orders SET final_price_cents = 10000, total_price_cents = 10000, paid_total_cents = 0 WHERE id = ?')
      .run(order.id)
    addExtraItem(order.id, { name: '老客立减', priceCents: -1500 })
    const itemRow = db.prepare('SELECT id FROM order_extra_items WHERE order_id = ? ORDER BY id DESC LIMIT 1').get(order.id) as { id: number }
    deleteExtraItem(order.id, itemRow.id)

    const note = db.prepare(
      "SELECT content FROM order_notes WHERE order_id = ? AND created_by = 'system' ORDER BY id DESC LIMIT 1"
    ).get(order.id) as { content: string }
    expect(note.content).toContain('+¥15.00')
    expect(note.content).not.toContain('不计费')

    const ledger = db.prepare(
      'SELECT type, delta_cents FROM order_price_entries WHERE order_id = ? ORDER BY id DESC LIMIT 1'
    ).get(order.id) as { type: string; delta_cents: number }
    expect(ledger.type).toBe('extra_item')
    expect(ledger.delta_cents).toBe(1500)
  })

  it('PUT /api/artist/queue/reorder 保留 startDate 等 camelCase 字段', async () => {
    const o = seedOrder(artist.id, { status: 'confirmed' })
    db.prepare("UPDATE orders SET queue_zone = 'formal', queue_position = 1, start_date = '2026-12-25' WHERE id = ?").run(o.id)
    const res = await app.inject({
      method: 'PUT',
      url: '/api/artist/queue/reorder',
      headers: { Authorization: `Bearer ${artistToken()}` },
      payload: { orderedIds: [o.id] }
    })
    expect(res.statusCode).toBe(200)
    const items = res.json()
    expect(items[0].startDate).toBe('2026-12-25')
    expect(items[0]).toHaveProperty('currentStageId')
  })

  it('管理端分页防 1e309 Infinity 500，site-capabilities 留痕写 admin_ip，showcase_set 可被精确筛选', async () => {
    const r1 = await app.inject({
      method: 'GET',
      url: `/api/admin/artists/${artist.id}/orders?page=1e309`,
      headers: { Authorization: `Bearer ${adminToken()}` }
    })
    expect(r1.statusCode).toBe(200)

    const r2 = await app.inject({
      method: 'GET',
      url: '/api/admin/recycle-bin?page=1e309',
      headers: { Authorization: `Bearer ${adminToken()}` }
    })
    expect(r2.statusCode).toBe(200)

    const cap = await app.inject({
      method: 'PUT',
      url: '/api/admin/site-capabilities',
      headers: { Authorization: `Bearer ${adminToken()}` },
      remoteAddress: '10.20.30.40',
      payload: { directoryEnabled: false }
    })
    expect(cap.statusCode).toBe(200)
    const actionRow = db.prepare(
      "SELECT admin_ip FROM admin_actions WHERE action = 'site_capabilities_set' ORDER BY id DESC LIMIT 1"
    ).get() as { admin_ip: string | null }
    expect(actionRow.admin_ip).toBe('10.20.30.40')

    db.prepare(
      "INSERT INTO admin_actions (admin_id, action, target_type, target_id, reason) VALUES (?, 'showcase_set', 'site', 0, 'test')"
    ).run(admin.id)
    const filtered = await app.inject({
      method: 'GET',
      url: '/api/admin/admin-actions?action=showcase_set',
      headers: { Authorization: `Bearer ${adminToken()}` }
    })
    expect(filtered.statusCode).toBe(200)
    const payload = filtered.json()
    const rows = (Array.isArray(payload) ? payload : (payload.items ?? payload.actions ?? payload.rows ?? payload.data ?? [])) as Array<{ action: string }>
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every(r => r.action === 'showcase_set')).toBe(true)
  })
})
