// REQ-045 §7 / T17 真路由测试：站长站点预设（personal / studio / platform）、配置中心与默认恢复
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { cleanDb, db, seedArtist, type ArtistRow } from './setup.js'
import { buildApp } from '../src/app.js'
import { createSession } from '../src/features/auth/auth.service.js'
import { resetRateLimitBuckets } from '../src/shared/middleware/rate-limit.js'

function authHeaders(artist: ArtistRow, verified = false) {
  const token = createSession(artist.id, artist.token_version, verified
    ? { authLevel: 'admin_verified', adminVerifiedAt: new Date().toISOString() }
    : {})
  return { authorization: `Bearer ${token}` }
}

describe('REQ-045 Wave 6 (T17): 站长站点预设与能力配置中心', () => {
  let app: FastifyInstance
  let admin: ArtistRow
  let regularArtist: ArtistRow

  beforeAll(async () => {
    app = await buildApp({ logger: false })
    await app.ready()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(() => {
    cleanDb()
    resetRateLimitBuckets()
    db.exec(`
      DELETE FROM platform_config WHERE key IN ('directory_enabled', 'stats_mode', 'artist_stats_visible', 'stats_enabled', 'site_preset');
      UPDATE platform_config SET value = 'invite' WHERE key = 'onboarding_mode';
      UPDATE platform_config SET value = '10001' WHERE key = 'admin_qq';
    `)
    admin = seedArtist({ qq_number: '10001', subdomain: 'site-cfg-admin', status: 'open' })
    regularArtist = seedArtist({ qq_number: '20002', subdomain: 'site-cfg-artist', status: 'open' })
  })

  it('未登录/非管理员/未完成 step-up 均无法读写 /api/admin/site-config*', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/admin/site-config' })).statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: '/api/admin/site-config', headers: authHeaders(regularArtist) })).statusCode).toBe(403)
    expect((await app.inject({ method: 'GET', url: '/api/admin/site-config', headers: authHeaders(admin, false) })).statusCode).toBe(401)
  })

  it('切换 personal 预设真正关闭目录、邀请入驻与统计采集，且绝不改动既有画师状态并写留痕', async () => {
    const hiddenArtist = seedArtist({ qq_number: '30003', subdomain: 'stay-hidden', status: 'hidden' })
    const headers = authHeaders(admin, true)

    const initial = await app.inject({ method: 'GET', url: '/api/admin/site-config', headers })
    expect(initial.statusCode).toBe(200)
    expect(initial.json().preset).toBe('studio')

    const applied = await app.inject({
      method: 'PUT',
      url: '/api/admin/site-config/preset',
      headers,
      payload: { preset: 'personal' }
    })
    expect(applied.statusCode).toBe(200)
    expect(applied.json()).toMatchObject({
      preset: 'personal',
      values: { directoryEnabled: false, onboardingMode: 'manual', statsMode: 'off', statsEnabled: false }
    })

    // 真实下游生效验证：目录关闭、邀请关闭、埋点与曝光均立即停采
    const capRes = await app.inject({ method: 'GET', url: '/api/public/capabilities' })
    expect(capRes.json()).toEqual({ directoryEnabled: false })

    const inviteRes = await app.inject({ method: 'GET', url: '/api/invite/status' })
    expect(inviteRes.json()).toEqual({ enabled: false })

    const eventsRes = await app.inject({
      method: 'POST',
      url: '/api/events',
      payload: { events: [{ name: 'page_view', ts: Date.now() }] }
    })
    expect(eventsRes.statusCode).toBe(200)
    expect(eventsRes.json()).toEqual({ ok: true, received: 0, rejected: 0 })

    const exposureRes = await app.inject({
      method: 'POST',
      url: '/api/portal/exposure',
      payload: { events: [{ slug: regularArtist.subdomain, kind: 'visit', surface: 'hub' }] }
    })
    expect(exposureRes.statusCode).toBe(200)
    expect(exposureRes.json()).toEqual({ ok: true, received: 0, ignored: 1 })

    // 安全边界：既有画师账号、状态与可见性丝毫不变
    const rows = db.prepare('SELECT id, status, is_banned, deleted_at FROM artists WHERE id IN (?, ?) ORDER BY id')
      .all(regularArtist.id, hiddenArtist.id) as Array<{ id: number; status: string; is_banned: number; deleted_at: string | null }>
    expect(rows).toEqual([
      { id: regularArtist.id, status: 'open', is_banned: 0, deleted_at: null },
      { id: hiddenArtist.id, status: 'hidden', is_banned: 0, deleted_at: null }
    ])

    // 审计留痕可经 /api/admin/admin-actions?action=site_preset_apply 精确筛到
    const auditRes = await app.inject({
      method: 'GET',
      url: '/api/admin/admin-actions?action=site_preset_apply&targetType=site',
      headers
    })
    expect(auditRes.statusCode).toBe(200)
    expect(auditRes.json().rows).toHaveLength(1)
    expect(auditRes.json().rows[0].reason).toContain('preset=personal')
  })

  it('单改一项能力后 preset 诚实解析为 custom；reset 恢复默认并写 site_config_reset 留痕', async () => {
    const headers = authHeaders(admin, true)

    await app.inject({
      method: 'PUT',
      url: '/api/admin/site-config/preset',
      headers,
      payload: { preset: 'platform' }
    })
    // 单独关闭目录，此时组合不再等于任何预设，应诚实报 custom
    await app.inject({
      method: 'PUT',
      url: '/api/admin/site-capabilities',
      headers,
      payload: { directoryEnabled: false }
    })
    const customRes = await app.inject({ method: 'GET', url: '/api/admin/site-config', headers })
    expect(customRes.json().preset).toBe('custom')

    const resetRes = await app.inject({ method: 'PUT', url: '/api/admin/site-config/reset', headers })
    expect(resetRes.statusCode).toBe(200)
    expect(resetRes.json()).toMatchObject({
      preset: 'studio',
      values: { directoryEnabled: true, onboardingMode: 'invite', statsMode: 'hidden', statsEnabled: false }
    })

    const auditRes = await app.inject({
      method: 'GET',
      url: '/api/admin/admin-actions?action=site_config_reset',
      headers
    })
    expect(auditRes.statusCode).toBe(200)
    expect(auditRes.json().rows).toHaveLength(1)
  })

  it('非法预设名或多余字段一律返回 400 不落库', async () => {
    const headers = authHeaders(admin, true)
    const badName = await app.inject({
      method: 'PUT',
      url: '/api/admin/site-config/preset',
      headers,
      payload: { preset: 'enterprise' }
    })
    expect(badName.statusCode).toBe(400)

    const extraField = await app.inject({
      method: 'PUT',
      url: '/api/admin/site-config/preset',
      headers,
      payload: { preset: 'personal', extra: true }
    })
    expect(extraField.statusCode).toBe(400)
  })
})
