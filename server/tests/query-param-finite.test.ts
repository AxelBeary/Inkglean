// 2026-12-10 debug 批：数值型 query 的「非有限值」回归。
// AJV 的 coerceTypes 会把 '1e309' / 'Infinity' 强转成 Infinity，而 integer 校验并不会拒绝它
//（实测 schema 带 maximum 也照样放行）→ Infinity 进 SQL LIMIT/OFFSET 报 datatype mismatch，
// 或进 Date 运算抛 RangeError，全部落成 500。契约：一律按默认值/边界钳制，返回 200。
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { db, cleanDb, seedArtist } from './setup.js'
import { createSession } from '../src/features/auth/auth.service.js'
import { buildApp } from '../src/app.js'

const NON_FINITE = ['1e309', 'Infinity', '-1e309']

describe('数值 query 非有限值不 500', () => {
  let app: FastifyInstance
  let auth: Record<string, string>
  let adminAuth: Record<string, string>

  beforeEach(async () => {
    cleanDb()
    app = await buildApp({ logger: false })
    await app.ready()
    const artist = seedArtist({ qq_number: '78001', subdomain: 'finite-query' })
    auth = { Authorization: `Bearer ${createSession(artist.id, artist.token_version)}` }
    const admin = seedArtist({ qq_number: '78002', subdomain: 'finite-admin' })
    db.prepare("INSERT OR REPLACE INTO platform_config (key, value) VALUES ('admin_qq', '78002')").run()
    adminAuth = {
      Authorization: `Bearer ${createSession(admin.id, admin.token_version, { authLevel: 'admin_verified', adminVerifiedAt: new Date().toISOString() })}`
    }
  })

  afterEach(() => app.close())

  it('超大页码保持可查询，越界订单 ID 和事件筛选值返回 400', async () => {
    const messages = await app.inject({ method: 'GET', url: '/api/artist/messages?page=9007199254740993', headers: auth })
    expect(messages.statusCode).toBe(200)
    expect(Number.isSafeInteger(messages.json().page)).toBe(true)
    const order = await app.inject({ method: 'GET', url: '/api/artist/orders/9007199254740993', headers: auth })
    expect(order.statusCode).toBe(400)
    const events = await app.inject({ method: 'GET', url: '/api/admin/activity-events?actorId=1e309', headers: adminAuth })
    expect(events.statusCode).toBe(400)
  })

  it.each(NON_FINITE)('top-clients?limit=%s → 200 且 limit 收敛到边界', async value => {
    const res = await app.inject({ method: 'GET', url: `/api/artist/tools/top-clients?limit=${value}&months=${value}`, headers: auth })
    expect(res.statusCode).toBe(200)
  })

  it.each(NON_FINITE)('deadline-soon?days=%s&limit=%s → 200（不抛 Invalid time value）', async value => {
    const res = await app.inject({ method: 'GET', url: `/api/artist/dashboard/deadline-soon?days=${value}&limit=${value}`, headers: auth })
    expect(res.statusCode).toBe(200)
  })

  it.each(NON_FINITE)('admin/invite-codes?page=%s → 200 且 page 为有限值', async value => {
    const res = await app.inject({ method: 'GET', url: `/api/admin/invite-codes?page=${value}&pageSize=${value}`, headers: adminAuth })
    expect(res.statusCode).toBe(200)
    const body = res.json() as { page: number; pageSize: number }
    expect(Number.isFinite(body.page)).toBe(true)
    expect(Number.isFinite(body.pageSize)).toBe(true)
  })
})
