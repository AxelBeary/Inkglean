import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { cleanDb, db, seedArtist, seedOrder, type ArtistRow } from './setup.js'
import { buildApp } from '../src/app.js'
import { createSession } from '../src/features/auth/auth.service.js'
import { writeAdminAction } from '../src/features/compliance/compliance.service.js'
import { resetRateLimitBuckets } from '../src/shared/middleware/rate-limit.js'

const publicUrl = '/api/public/capabilities'
const adminUrl = '/api/admin/site-capabilities'

function session(artist: ArtistRow, verified = false) {
  const token = createSession(artist.id, artist.token_version, verified
    ? { authLevel: 'admin_verified', adminVerifiedAt: new Date().toISOString() }
    : {})
  return { authorization: `Bearer ${token}` }
}

describe('站点目录开关', () => {
  let app: FastifyInstance
  let admin: ArtistRow

  beforeAll(async () => {
    app = await buildApp({ logger: false })
    await app.ready()
  })
  afterAll(async () => { await app.close() })
  beforeEach(() => {
    cleanDb()
    resetRateLimitBuckets()
    db.exec(`
      DELETE FROM platform_config WHERE key = 'directory_enabled';
      UPDATE platform_config SET value = '10001' WHERE key = 'admin_qq';
    `)
    admin = seedArtist({ qq_number: '10001', subdomain: 'site-admin' })
  })

  function put(directoryEnabled: boolean) {
    return app.inject({ method: 'PUT', url: adminUrl, headers: session(admin, true), payload: { directoryEnabled } })
  }

  it('旧站默认开启，公开与管理读只返回实时布尔值', async () => {
    const write = db.prepare("INSERT OR REPLACE INTO platform_config (key, value) VALUES ('directory_enabled', ?)")
    for (const [value, directoryEnabled] of [
      [undefined, true], ['0', false], ['1', true], ['false', false],
      ['true', true], ['TRUE', false], ['', false], ['unexpected', false]
    ] as const) {
      if (value !== undefined) write.run(value)
      const res = await app.inject({ method: 'GET', url: publicUrl })
      expect(res.statusCode).toBe(200)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.json()).toEqual({ directoryEnabled })
      const current = await app.inject({ method: 'GET', url: adminUrl, headers: session(admin, true) })
      expect(current.statusCode).toBe(200)
      expect(current.json()).toEqual({ directoryEnabled })
    }
  })

  it('公开能力独立限流，不消耗精选额度', async () => {
    for (let i = 0; i < 60; i++) {
      expect((await app.inject({ method: 'GET', url: publicUrl })).statusCode).toBe(200)
    }
    expect((await app.inject({ method: 'GET', url: publicUrl })).statusCode).toBe(429)
    for (let i = 0; i < 30; i++) {
      expect((await app.inject({ method: 'GET', url: '/api/public/showcase' })).statusCode).toBe(200)
    }
    expect((await app.inject({ method: 'GET', url: '/api/public/showcase' })).statusCode).toBe(429)
  })

  it('共享出口六人每十秒探测一次在新预算内全部放行', async () => {
    const start = Date.now()
    const now = vi.spyOn(Date, 'now').mockReturnValue(start)
    try {
      for (let second = 0; second <= 50; second += 10) {
        now.mockReturnValue(start + second * 1000)
        const responses = await Promise.all(Array.from({ length: 6 }, (_, user) =>
          app.inject({
            method: 'GET',
            url: publicUrl,
            headers: { 'user-agent': `shared-egress-user-${user}` }
          })
        ))
        expect(responses.map(res => res.statusCode), `第 ${second} 秒`).toEqual(Array(6).fill(200))
      }
    } finally {
      now.mockRestore()
    }
  })

  it('能力端点超过六十次仍限流，滑动窗口恢复后重新放行', async () => {
    const start = Date.now()
    const now = vi.spyOn(Date, 'now').mockReturnValue(start)
    try {
      const read = () => app.inject({ method: 'GET', url: publicUrl })
      expect((await read()).statusCode).toBe(200)
      now.mockReturnValue(start + 10_000)
      for (let i = 1; i < 60; i++) {
        expect((await read()).statusCode).toBe(200)
      }
      const limited = await read()
      expect(limited.statusCode).toBe(429)
      expect(limited.json()).toMatchObject({ code: 'RATE_LIMITED' })
      now.mockReturnValue(start + 59_999)
      expect((await read()).statusCode).toBe(429)
      // 首个请求刚出窗口，只恢复一个名额。
      now.mockReturnValue(start + 60_000)
      expect((await read()).statusCode).toBe(200)
      expect((await read()).statusCode).toBe(429)
    } finally {
      now.mockRestore()
    }
  })

  async function seedMixedActions() {
    expect((await put(false)).statusCode).toBe(200)
    writeAdminAction(admin.id, 'artist_profile_update', 'artist', admin.id, 'profile update')
  }

  it('管理动作列表精确筛选站点能力，旧动作与非法值保持原口径', async () => {
    await seedMixedActions()
    const siteOnly = await app.inject({
      method: 'GET',
      url: '/api/admin/admin-actions?action=site_capabilities_set',
      headers: session(admin, true)
    })
    expect(siteOnly.statusCode).toBe(200)
    expect(siteOnly.json()).toMatchObject({
      total: 1,
      rows: [expect.objectContaining({ action: 'site_capabilities_set', target_type: 'site', target_id: 0 })]
    })

    const profileOnly = await app.inject({
      method: 'GET',
      url: '/api/admin/admin-actions?action=artist_profile_update',
      headers: session(admin, true)
    })
    expect(profileOnly.statusCode).toBe(200)
    expect(profileOnly.json()).toMatchObject({
      total: 1,
      rows: [expect.objectContaining({ action: 'artist_profile_update', target_type: 'artist' })]
    })

    const invalidAction = await app.inject({
      method: 'GET',
      url: '/api/admin/admin-actions?action=invalid_action',
      headers: session(admin, true)
    })
    expect(invalidAction.statusCode).toBe(200)
    expect(invalidAction.json().total).toBe(2)
  })

  it('管理动作 CSV 精确筛选站点能力，排除资料更新及导出自身留痕', async () => {
    await seedMixedActions()
    const csv = await app.inject({
      method: 'GET',
      url: '/api/admin/admin-actions/export?action=site_capabilities_set',
      headers: session(admin, true)
    })
    expect(csv.statusCode).toBe(200)
    expect(csv.headers['cache-control']).toBe('no-store')
    expect(csv.headers['content-type']).toContain('text/csv')
    const csvText = csv.body.replace(/^\uFEFF/, '')
    expect(csvText).toContain('action,target_type,target_id')
    expect(csvText).toContain('site_capabilities_set,site,0')
    expect(csvText).not.toContain('artist_profile_update,artist')
    expect(csvText.trimEnd().split('\r\n')).toHaveLength(2)
  })

  it.each(['GET', 'PUT'] as const)('管理 %s 需要管理员且已二次验证', async method => {
    const artist = seedArtist()
    for (const [headers, status, code] of [
      [{}, 401, 'NOT_LOGGED_IN'],
      [session(artist, true), 403, 'ADMIN_REQUIRED'],
      [session(admin), 401, 'STEP_UP_REQUIRED']
    ] as const) {
      const res = await app.inject({
        method, url: adminUrl, headers,
        payload: method === 'PUT' ? { directoryEnabled: false } : undefined
      })
      expect(res.statusCode).toBe(status)
      expect(res.json()).toMatchObject({ code })
    }
    expect(db.prepare("SELECT value FROM platform_config WHERE key = 'directory_enabled'").get()).toBeUndefined()
    expect(db.prepare('SELECT id FROM admin_actions').all()).toEqual([])
  })

  it.each([
    '{}', 'null', '[]', '{"directoryEnabled":null}', '{"directoryEnabled":"true"}',
    '{"directoryEnabled":"false"}', '{"directoryEnabled":1}', '{"directoryEnabled":0}',
    '{"directoryEnabled":false,"extra":true}'
  ])('拒绝不符合契约的 JSON %s，不改配置或审计', async payload => {
    const res = await app.inject({
      method: 'PUT', url: adminUrl, headers: { ...session(admin, true), 'content-type': 'application/json' }, payload
    })
    expect(res.statusCode).toBe(400)
    expect(db.prepare("SELECT value FROM platform_config WHERE key = 'directory_enabled'").get()).toBeUndefined()
    expect(db.prepare('SELECT id FROM admin_actions').all()).toEqual([])
  })

  it('写入后立即生效，审计只记录开关的前后值', async () => {
    for (const directoryEnabled of [false, true]) {
      const res = await put(directoryEnabled)
      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual({ directoryEnabled })
      expect(db.prepare("SELECT value FROM platform_config WHERE key = 'directory_enabled'").get())
        .toEqual({ value: String(directoryEnabled) })
      expect((await app.inject({ method: 'GET', url: publicUrl })).json()).toEqual({ directoryEnabled })
    }
    const rows = db.prepare('SELECT admin_id, action, target_type, target_id, reason, admin_ip FROM admin_actions ORDER BY id').all()
    const action = { admin_id: admin.id, action: 'site_capabilities_set', target_type: 'site', target_id: 0, admin_ip: '127.0.0.1' }
    expect(rows).toEqual([
      { ...action, reason: 'directoryEnabled: true → false' },
      { ...action, reason: 'directoryEnabled: false → true' }
    ])
  })

  it('审计失败则撤回同一事务内的开关写入', async () => {
    db.exec(`CREATE TEMP TRIGGER reject_site_audit BEFORE INSERT ON admin_actions
      BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END`)
    try {
      expect((await put(false)).statusCode).toBe(500)
      expect(db.prepare("SELECT value FROM platform_config WHERE key = 'directory_enabled'").get()).toBeUndefined()
      expect(db.prepare('SELECT id FROM admin_actions').all()).toEqual([])
    } finally {
      db.exec('DROP TRIGGER reject_site_audit')
    }
  })

  it('关闭后目录与精选返回空列表，重开保留原编排', async () => {
    const artist = seedArtist()
    db.prepare("INSERT INTO artworks (artist_id, image_path) VALUES (?, 'images/a.webp')").run(artist.id)
    const style = db.prepare("INSERT INTO art_styles (artist_id, name, is_active) VALUES (?, '画风', 1)").run(artist.id)
    db.prepare("INSERT INTO style_sizes (art_style_id, name, base_price) VALUES (?, '头像', 10000)").run(style.lastInsertRowid)
    db.prepare('INSERT INTO artist_showcase (artist_id, sort_order) VALUES (?, 0)').run(artist.id)
    for (const enabled of [true, false, true]) {
      expect((await put(enabled)).statusCode).toBe(200)
      const directory = await app.inject({ method: 'GET', url: '/api/artists' })
      const showcase = await app.inject({ method: 'GET', url: '/api/public/showcase' })
      expect(directory.statusCode).toBe(200)
      expect(showcase.statusCode).toBe(200)
      const cards = enabled ? [expect.objectContaining({ id: artist.id })] : []
      expect(directory.json()).toEqual(cards)
      expect(showcase.json()).toEqual({ items: cards })
    }
  })

  it('关闭目录仍可直访休息画师、本人资料与旧单，隐藏和下架仍返回最小载荷', async () => {
    const artist = seedArtist({ status: 'break' })
    const order = seedOrder(artist.id)
    expect((await put(false)).statusCode).toBe(200)
    const url = '/api/artists/alice'
    const home = await app.inject({ method: 'GET', url })
    expect(home.json()).toMatchObject({ id: artist.id, status: 'break', artworks: [] })
    const profile = await app.inject({ method: 'GET', url: '/api/artist/profile', headers: session(artist) })
    expect(profile.json()).toMatchObject({ id: artist.id, status: 'break' })
    const track = await app.inject({
      method: 'GET', url: `/api/orders/track/${order.order_no}`, headers: { 'x-order-token': order.customerToken }
    })
    expect(track.statusCode).toBe(200)
    expect(track.json()).toMatchObject({ orderNo: order.order_no })
    const hidden = { id: artist.id, name: artist.name, subdomain: 'alice', status: 'hidden' }
    db.prepare("UPDATE artists SET status = 'hidden' WHERE id = ?").run(artist.id)
    expect((await app.inject({ method: 'GET', url })).json()).toEqual(hidden)
    db.prepare("UPDATE artists SET status = 'open', home_takedown_at = datetime('now') WHERE id = ?").run(artist.id)
    expect((await app.inject({ method: 'GET', url })).json()).toEqual(hidden)
    db.prepare('UPDATE artists SET is_banned = 1 WHERE id = ?').run(artist.id)
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(404)
  })
})
