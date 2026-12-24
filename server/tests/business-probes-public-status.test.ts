// REQ-045 §7 / T12 & T22 真路由测试：五条无副作用业务探针 + 公开服务状态页接口（零隐私泄露、独立限流）
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { cleanDb, db, seedArtist, type ArtistRow } from './setup.js'
import { buildApp } from '../src/app.js'
import { createSession } from '../src/features/auth/auth.service.js'
import { resetRateLimitBuckets } from '../src/shared/middleware/rate-limit.js'

function adminHeaders(artist: ArtistRow) {
  const token = createSession(artist.id, artist.token_version, {
    authLevel: 'admin_verified',
    adminVerifiedAt: new Date().toISOString()
  })
  return { authorization: `Bearer ${token}` }
}

describe('REQ-045 Wave 7 (T12/T22): 五条无副作用业务探针与公开状态接口', () => {
  let app: FastifyInstance
  let admin: ArtistRow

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
    db.exec("UPDATE platform_config SET value = '10001' WHERE key = 'admin_qq'")
    admin = seedArtist({ qq_number: '10001', subdomain: 'probe-admin', name: 'SecretAdminName' })
  })

  it('GET /api/public/status 免登录可读，返回五条探针且无副作用、绝不泄露隐私或内部路径', async () => {
    const ordersBefore = (db.prepare('SELECT COUNT(*) AS c FROM orders').get() as { c: number }).c
    const artistsBefore = (db.prepare('SELECT COUNT(*) AS c FROM artists').get() as { c: number }).c

    const res = await app.inject({ method: 'GET', url: '/api/public/status' })
    expect(res.statusCode).toBe(200)
    expect(res.headers['cache-control']).toBe('no-store')

    const body = res.json()
    expect(body.source).toBe('in-app-probe')
    expect(['operational', 'degraded', 'outage']).toContain(body.status)
    expect(typeof body.checkedAt).toBe('string')
    expect(body.services.map((s: { id: string }) => s.id)).toEqual([
      'showcase', 'order', 'track', 'upload', 'delivery'
    ])
    for (const svc of body.services as Array<Record<string, unknown>>) {
      // 公开载荷严禁包含 detail / error / path 等内部字段
      expect(Object.keys(svc).sort()).toEqual(['id', 'latencyMs', 'status'])
    }
    const raw = JSON.stringify(body)
    expect(raw).not.toContain('SecretAdminName')
    expect(raw).not.toContain('probe-admin')
    expect(raw).not.toContain('commission.db')

    // 探测零副作用：订单数与画师数完全不变
    const ordersAfter = (db.prepare('SELECT COUNT(*) AS c FROM orders').get() as { c: number }).c
    const artistsAfter = (db.prepare('SELECT COUNT(*) AS c FROM artists').get() as { c: number }).c
    expect(ordersAfter).toBe(ordersBefore)
    expect(artistsAfter).toBe(artistsBefore)
  })

  it('GET /api/admin/health 同时返回 8 项系统检查与 5 条业务探针', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/admin/health',
      headers: adminHeaders(admin)
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(Array.isArray(body.checks)).toBe(true)
    expect(body.checks).toHaveLength(8)
    expect(body.businessProbes.map((p: { id: string }) => p.id)).toEqual([
      'showcase', 'order', 'track', 'upload', 'delivery'
    ])
  })

  it('GET /api/public/status 独立限流（30 次/分钟后 429）', async () => {
    for (let i = 0; i < 30; i++) {
      expect((await app.inject({ method: 'GET', url: '/api/public/status' })).statusCode).toBe(200)
    }
    expect((await app.inject({ method: 'GET', url: '/api/public/status' })).statusCode).toBe(429)
  })
})
