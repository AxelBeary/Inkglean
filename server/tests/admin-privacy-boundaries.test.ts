import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../src/app.js'
import db from '../src/db/connection.js'
import * as auth from '../src/features/auth/auth.service.js'
import { computeTotp, generateSecret } from '../src/features/auth/totp.js'
import { rateLimit, resetRateLimitBuckets } from '../src/shared/middleware/rate-limit.js'
import { redactOrderForAdmin } from '../src/features/admin/admin-redaction.js'

function headers(artistId: number) {
  const token = auth.createSession(artistId, 1, {
    authLevel: 'admin_verified',
    adminVerifiedAt: new Date().toISOString()
  })
  return { authorization: `Bearer ${token}` }
}

describe('管理员授权与隐私边界', () => {
  let app: FastifyInstance
  let ownerId: number
  let regularId: number
  let supportId: number
  const remoteAddress = '127.0.0.7'

  beforeEach(async () => {
    app = await buildApp({ logger: false })
    db.prepare('DELETE FROM admin_roles').run()
    db.prepare('DELETE FROM orders').run()
    db.prepare('DELETE FROM artists').run()
    db.prepare("INSERT OR REPLACE INTO platform_config (key, value) VALUES ('setup_completed', '1'), ('admin_qq', '100001')").run()
    const insert = db.prepare(`
      INSERT INTO artists (qq_number, name, subdomain, status, totp_verified, token_version)
      VALUES (?, ?, ?, 'open', 1, 1)
    `)
    ownerId = Number(insert.run('100001', '站长', 'ownerart').lastInsertRowid)
    regularId = Number(insert.run('200002', '普通画师', 'regularart').lastInsertRowid)
    supportId = Number(insert.run('300003', '客服', 'supportart').lastInsertRowid)
    const result = await app.inject({
      method: 'PUT',
      url: `/api/admin/roles/${supportId}`,
      headers: headers(ownerId),
      payload: { role: 'support', privacy: { contacts: true } }
    })
    expect(result.statusCode).toBe(200)
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    resetRateLimitBuckets()
    await app.close()
  })

  it('无私稿授权时隐藏报价快照，联系人授权不能替代私稿授权', async () => {
    const snapshot = JSON.stringify({ note: '画稿要求' })
    db.prepare(`
      INSERT INTO orders (order_no, artist_id, client_qq, client_name, description, status, quote_snapshot)
      VALUES ('ORD-PRIVATE', ?, '400004', '买家', '私稿', 'wip', ?)
    `).run(regularId, snapshot)
    const url = `/api/admin/artists/${regularId}/orders`
    const owner = await app.inject({ url, headers: headers(ownerId) })
    expect(owner.statusCode).toBe(200)
    expect(owner.json().items[0].quote_snapshot).toBe(snapshot)
    const support = await app.inject({ url, headers: headers(supportId) })
    expect(support.statusCode).toBe(200)
    expect(support.json().items[0]).toMatchObject({
      quote_snapshot: null, description: null, privateRedacted: true, client_name: '买家'
    })
    expect(redactOrderForAdmin({ description: '私稿', quote_snapshot: snapshot }, undefined).quote_snapshot).toBeNull()
  })

  it.each(['banned', 'deleted'])('站长可查看并撤销 %s 账号的历史授权，但不能重新授权', async accountStatus => {
    if (accountStatus === 'deleted') {
      db.prepare('UPDATE artists SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?').run(supportId)
    } else {
      db.prepare('UPDATE artists SET is_banned = 1 WHERE id = ?').run(supportId)
    }
    const url = '/api/admin/roles'
    const owner = headers(ownerId)
    const snapshot = await app.inject({ url, headers: owner })
    expect(snapshot.statusCode).toBe(200)
    expect(snapshot.json().members).toMatchObject([{ artistId: supportId, role: 'support', accountStatus }])
    const member = `${url}/${supportId}`
    const revoked = await app.inject({ method: 'DELETE', url: member, headers: owner })
    expect(revoked.statusCode).toBe(200)
    expect(revoked.json().snapshot.members).toEqual([])
    expect(revoked.json().snapshot.candidates).toMatchObject([{ artistId: regularId }])
    const grant = await app.inject({ method: 'PUT', url: member, headers: owner, payload: { role: 'support' } })
    expect(grant.statusCode).toBe(accountStatus === 'deleted' ? 404 : 400)
  })

  it.each(['ip', 'artist'])('管理员代绑定在 %s 限额耗尽时保留待绑定状态', async dimension => {
    const secret = generateSecret()
    auth.bindTotpInit(regularId, secret)
    const ipLimit = dimension === 'ip'
    const key = ipLimit ? `admin-bind-ip:${remoteAddress}` : `admin-bind-artist:${regularId}`
    const max = ipLimit ? 10 : 5
    for (let i = 0; i < max; i++) expect(rateLimit(key, max, 5 * 60_000)).toBe(true)
    const confirm = () => app.inject({
      method: 'POST',
      url: `/api/admin/artists/${regularId}/totp/bind-confirm`,
      remoteAddress,
      headers: headers(ownerId),
      payload: { code: computeTotp(secret, Date.now()) }
    })
    expect((await confirm()).statusCode).toBe(429)
    const status = db.prepare('SELECT totp_verified FROM artists WHERE id = ?')
    expect(status.get(regularId)).toEqual({ totp_verified: 0 })
    resetRateLimitBuckets()
    expect((await confirm()).statusCode).toBe(200)
    expect(status.get(regularId)).toEqual({ totp_verified: 1 })
  })

  it('站长转让双方的验证均使用请求来源', async () => {
    const verify = vi.spyOn(auth, 'verifyTotpLogin')
    const current = generateSecret()
    const next = generateSecret()
    const bind = db.prepare('UPDATE artists SET totp_secret = ? WHERE id = ?')
    bind.run(current, ownerId)
    bind.run(next, regularId)
    const now = Date.now()
    const result = await app.inject({
      method: 'POST',
      url: '/api/admin/transfer',
      remoteAddress,
      headers: headers(ownerId),
      payload: { newQq: '200002', currentCode: computeTotp(current, now), newCode: computeTotp(next, now) }
    })
    expect(result.statusCode).toBe(200)
    expect(verify.mock.calls.map(args => args[2])).toEqual([remoteAddress, remoteAddress])
  })
})
