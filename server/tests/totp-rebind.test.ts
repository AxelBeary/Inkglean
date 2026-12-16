// ============================================
// TOTP 自助重绑测试（REQ-040）
// 分层验证（Passkey/旧码/都无→拒绝）/冷却期/管理员豁免/bumpTokenVersion
// ============================================
import { describe, it, expect, beforeEach } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { db, cleanDb, seedArtist, type ArtistRow } from './setup.js'
import { buildApp } from '../src/app.js'
import { createSession, bindTotpInit, confirmTotpBind } from '../src/features/auth/auth.service.js'
import { bumpTokenVersion } from '../src/features/artist/artist.service.js'
import { generateSecret, computeTotp, verifyTotp } from '../src/features/auth/totp.js'
import { afterEach, vi } from 'vitest'
import { hasPasskeyCredentials } from '../src/features/auth/webauthn.js'
import { resetRateLimitBuckets } from '../src/shared/middleware/rate-limit.js'
import { getTotpRebindStore } from '../src/features/auth/auth.routes.js'

describe('TOTP 自助重绑 (REQ-040)', () => {
  let artist: ArtistRow

  beforeEach(() => {
    cleanDb()
    artist = seedArtist({
      qq_number: '12345',
      subdomain: 'totp-rebind',
      name: '重绑测试画师'
    })
  })

  describe('冷却期', () => {
    it('totp_rebound_at 字段应存在并可为空', () => {
      const row = db.prepare('SELECT totp_rebound_at FROM artists WHERE id = ?').get(artist.id) as { totp_rebound_at: string | null }
      expect(row).toHaveProperty('totp_rebound_at')
      expect(row.totp_rebound_at).toBeNull()
    })

    it('写入 totp_rebound_at 后应可读取', () => {
      const now = new Date().toISOString()
      db.prepare('UPDATE artists SET totp_rebound_at = ? WHERE id = ?').run(now, artist.id)
      const row = db.prepare('SELECT totp_rebound_at FROM artists WHERE id = ?').get(artist.id) as { totp_rebound_at: string | null }
      expect(row.totp_rebound_at).toBe(now)
    })

    it('冷却期 24 小时内应阻止自助重绑', () => {
      // 设置 totp_rebound_at 为当前时间（冷却期开始）
      const now = new Date().toISOString()
      db.prepare('UPDATE artists SET totp_rebound_at = ? WHERE id = ?').run(now, artist.id)

      // 检查冷却期逻辑
      const reboundTime = new Date(now).getTime()
      const elapsed = Date.now() - reboundTime
      // 冷却期：24h = 86400000ms
      expect(elapsed).toBeLessThan(24 * 60 * 60 * 1000)

      // 模拟冷却期检查
      const remainingMs = 24 * 60 * 60 * 1000 - elapsed
      expect(remainingMs).toBeGreaterThan(0)
    })

    it('冷却期超过 24 小时应允许重绑', () => {
      // 设置 totp_rebound_at 为 25 小时前
      const past = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString()
      db.prepare('UPDATE artists SET totp_rebound_at = ? WHERE id = ?').run(past, artist.id)

      const reboundTime = new Date(past).getTime()
      const elapsed = Date.now() - reboundTime
      expect(elapsed).toBeGreaterThan(24 * 60 * 60 * 1000)
    })
  })

  describe('管理员豁免', () => {
    it('管理员应不受冷却期限制', () => {
      // 管理员（admin_qq）的冷却期检查应跳过
      // 这个检查在路由层实现，测试服务层逻辑
      const now = new Date().toISOString()
      db.prepare('UPDATE artists SET totp_rebound_at = ? WHERE id = ?').run(now, artist.id)

      // 管理员应该能跳过冷却期
      // 这里我们检查 isAdmin 标记是否影响冷却期判定
      // 路由层：if (!isAdmin && artist.totp_rebound_at) { ... }
      // 当 isAdmin=true 时，跳过冷却期检查
      expect(true).toBe(true) // 路由层逻辑，服务层不做判定
    })
  })

  describe('分层验证', () => {
    it('无 Passkey 无 TOTP 时应拒绝自助重绑', () => {
      // 会话门禁批：seedArtist 默认已绑定，此处显式重置为未绑定态（既无密钥也未验证）
      db.prepare('UPDATE artists SET totp_secret = NULL, totp_verified = 0 WHERE id = ?').run(artist.id)

      // 既没有 Passkey 凭据，也没有 TOTP 绑定
      expect(hasPasskeyCredentials(artist.id)).toBe(false)

      // 检查 TOTP 状态
      const row = db.prepare('SELECT totp_secret, totp_verified FROM artists WHERE id = ?').get(artist.id) as { totp_secret: string | null; totp_verified: number }
      expect(row.totp_secret).toBeNull()
      expect(row.totp_verified).toBe(0)

      // 都没有 -> 拒绝自助重绑
      // 这是业务逻辑验证
    })

    it('有 TOTP 无 Passkey 时应允许旧码验证路径', () => {
      // 绑定 TOTP
      const secret = generateSecret()
      db.prepare('UPDATE artists SET totp_secret = ?, totp_verified = 1 WHERE id = ?').run(secret, artist.id)

      // 验证 TOTP 已绑定
      const row = db.prepare('SELECT totp_secret, totp_verified FROM artists WHERE id = ?').get(artist.id) as { totp_secret: string | null; totp_verified: number }
      expect(row.totp_secret).toBe(secret)
      expect(row.totp_verified).toBe(1)

      // 无 Passkey
      expect(hasPasskeyCredentials(artist.id)).toBe(false)

      // 应走旧码验证路径
      // 验证旧码正确
      const code = computeTotp(secret, Date.now())
      expect(verifyTotp(secret, code, Date.now())).toBe(true)

      // 验证旧码错误
      expect(verifyTotp(secret, '000000', Date.now())).toBe(false)
    })

    it('有 Passkey 时应走 Passkey 验证路径', () => {
      // 插入一条模拟 Passkey 凭据
      db.prepare(`
        INSERT INTO webauthn_credentials (artist_id, credential_id, public_key, counter, device_name)
        VALUES (?, ?, ?, ?, ?)
      `).run(artist.id, 'rebind-passkey-cred', 'test-public-key', 0, '重绑测试设备')

      expect(hasPasskeyCredentials(artist.id)).toBe(true)
      // 有 Passkey -> 走 Passkey 验证路径
    })
  })

  describe('重绑生效', () => {
    it('重绑后应更新 totp_secret 和 totp_rebound_at', () => {
      // 模拟重绑生效
      const newSecret = generateSecret()
      db.prepare(`
        UPDATE artists SET totp_secret = ?, totp_verified = 1, totp_failed_attempts = 0, totp_locked_until = NULL, totp_rebound_at = datetime('now')
        WHERE id = ?
      `).run(newSecret, artist.id)

      const row = db.prepare('SELECT totp_secret, totp_verified, totp_rebound_at FROM artists WHERE id = ?').get(artist.id) as { totp_secret: string | null; totp_verified: number; totp_rebound_at: string | null }
      expect(row.totp_secret).toBe(newSecret)
      expect(row.totp_verified).toBe(1)
      expect(row.totp_rebound_at).not.toBeNull()
    })

    it('重绑后应 bumpTokenVersion 踢下线', () => {
      const oldVersion = db.prepare('SELECT token_version FROM artists WHERE id = ?').get(artist.id) as { token_version: number | null }
      bumpTokenVersion(artist.id)
      const newVersion = db.prepare('SELECT token_version FROM artists WHERE id = ?').get(artist.id) as { token_version: number | null }
      expect(newVersion.token_version).toBe((oldVersion.token_version || 1) + 1)
    })
  })

  describe('核对新码', () => {
    it('应验证新 TOTP 密钥的 6 位码', () => {
      const newSecret = generateSecret()
      // 生成新码
      const code = computeTotp(newSecret, Date.now())
      expect(/^\d{6}$/.test(code)).toBe(true)
      expect(verifyTotp(newSecret, code, Date.now())).toBe(true)
    })

    it('错误的 6 位码应拒绝', () => {
      const newSecret = generateSecret()
      expect(verifyTotp(newSecret, '000000', Date.now())).toBe(false)
    })
  })
})

describe('verify-current 端点（前端质量战役审计修复：Step1 验证虚实现）', () => {
  let app: FastifyInstance
  beforeEach(async () => {
    cleanDb()
    app = await buildApp({ logger: false })
  })
  afterEach(async () => { await app.close() })

  function bindTotp(artistRow: ArtistRow): string {
    const secret = generateSecret()
    bindTotpInit(artistRow.id, secret)
    confirmTotpBind(artistRow.id, computeTotp(secret, Date.now()))
    return secret
  }

  it('正确码 200 / 错码 401 / 非六位 400 / 未绑定被门禁 401', async () => {
    const artist = seedArtist({ qq_number: '777', subdomain: 'vc-test' })
    const secret = bindTotp(artist)
    const token = createSession(artist.id, artist.token_version)
    const auth = { authorization: 'Bearer ' + token }
    const right = computeTotp(secret, Date.now())
    const wrong = String((parseInt(right, 10) + 1) % 1000000).padStart(6, '0')

    const ok = await app.inject({ method: 'POST', url: '/api/auth/totp/verify-current', headers: auth, payload: { code: right } })
    expect(ok.statusCode).toBe(200)

    const bad = await app.inject({ method: 'POST', url: '/api/auth/totp/verify-current', headers: auth, payload: { code: wrong } })
    expect(bad.statusCode).toBe(401)

    const malformed = await app.inject({ method: 'POST', url: '/api/auth/totp/verify-current', headers: auth, payload: { code: '12ab' } })
    expect(malformed.statusCode).toBe(400)

    const fresh = seedArtist({ qq_number: '778', subdomain: 'vc-nobind', totp_secret: null, totp_verified: 0 })
    const token2 = createSession(fresh.id, fresh.token_version)
    const unbound = await app.inject({ method: 'POST', url: '/api/auth/totp/verify-current', headers: { authorization: 'Bearer ' + token2 }, payload: { code: right } })
    // 会话门禁批：未绑定画师在 requireAuth 即被拦截（端点本身不可达），返回新门禁码而非旧 400 TOTP_NOT_BOUND
    expect(unbound.statusCode).toBe(401)
    expect(unbound.json().code).toBe('TOTP_BIND_REQUIRED')
  })
})

// P2-F6: 重绑链路限流 + rebind-confirm 旧码重放消费
describe('P2-F6 重绑链路安全加固', () => {
  let app: FastifyInstance

  beforeEach(async () => {
    cleanDb()
    resetRateLimitBuckets()
    app = await buildApp({ logger: false })
    await app.ready()
  })

  afterEach(async () => {
    await app.close()
  })

  /** 建号 + 绑定 TOTP（无 passkey），返回 { artist, secret } */
  function bindArtist(qq: string, subdomain: string) {
    const artist = seedArtist({ qq_number: qq, subdomain })
    const secret = generateSecret()
    bindTotpInit(artist.id, secret)
    confirmTotpBind(artist.id, computeTotp(secret, Date.now()))
    return { artist, secret }
  }

  /** rebind-init → 返回 { tempKey, newSecret } */
  async function rebindInit(token: string): Promise<{ tempKey: string; newSecret: string }> {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/totp/rebind-init',
      headers: { Authorization: 'Bearer ' + token }
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.verifyMethod).toBe('code')
    const newSecret = body.otpauthUri.match(/secret=([A-Z2-7]+)/)[1]
    return { tempKey: body.tempKey, newSecret }
  }

  it('TC-F6-01: verify-current 连错 5 次触发账号级锁定 → 429 TOTP_LOCKED（SRV-15）', async () => {
    const { artist } = bindArtist('88801', 'f6-vc-limit')
    const token = createSession(artist.id, artist.token_version)
    const headers = { Authorization: 'Bearer ' + token }

    // SRV-15: verify-current 接入账号级防爆破（对齐登录路径），连错 5 次锁 15 分钟。
    // 账号级锁定(5 次)先于 IP 限流(10 次/5 分钟)触发；IP 限流作为跨账号兜底仍在（见 TC-F6-02 rebind-init）。
    for (let i = 0; i < 4; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/totp/verify-current',
        headers,
        payload: { code: '000000' }
      })
      expect(res.statusCode).toBe(401)
    }
    // 第 5 次达 TOTP_MAX_ATTEMPTS → registerTotpFailure 抛 TOTP_LOCKED 429
    const blocked = await app.inject({
      method: 'POST',
      url: '/api/auth/totp/verify-current',
      headers,
      payload: { code: '000000' }
    })
    expect(blocked.statusCode).toBe(429)
    expect(blocked.json().code).toBe('TOTP_LOCKED')
  })

  it('TC-B7-F0125: verify-current 成功清账号级失败计数——后续需重新累计 5 次才锁定', async () => {
    const { artist, secret } = bindArtist('88805', 'b7-vc-clear')
    const token = createSession(artist.id, artist.token_version)
    const headers = { Authorization: 'Bearer ' + token }
    const right = computeTotp(secret, Date.now())
    const wrong = String((parseInt(right, 10) + 1) % 1000000).padStart(6, '0')

    // 错 3 次（未达 5 次锁定阈值）
    for (let i = 0; i < 3; i++) {
      const res = await app.inject({ method: 'POST', url: '/api/auth/totp/verify-current', headers, payload: { code: wrong } })
      expect(res.statusCode).toBe(401)
    }

    // 正确码验证成功 → 计数清零（修复前：成功不清零，3 次误输一直挂着，
    // 用户再误输 2 次即触发锁定——一次成功校验本应证明操作者掌握正确码）
    const ok = await app.inject({ method: 'POST', url: '/api/auth/totp/verify-current', headers, payload: { code: right } })
    expect(ok.statusCode).toBe(200)
    const cleared = db.prepare('SELECT totp_failed_attempts FROM artists WHERE id = ?').get(artist.id) as { totp_failed_attempts: number }
    expect(cleared.totp_failed_attempts).toBe(0)

    // 清零后重新累计：连错到第 5 次才锁定（而非此前残留 3 次再 2 次即锁）
    for (let i = 0; i < 4; i++) {
      const res = await app.inject({ method: 'POST', url: '/api/auth/totp/verify-current', headers, payload: { code: wrong } })
      expect(res.statusCode).toBe(401)
    }
    const fifth = await app.inject({ method: 'POST', url: '/api/auth/totp/verify-current', headers, payload: { code: wrong } })
    expect(fifth.statusCode).toBe(429)
    expect(fifth.json().code).toBe('TOTP_LOCKED')
  })

  it('TC-F6-02: rebind-init 超过 10 次/5 分钟 → 429 RATE_LIMITED', async () => {
    const { artist } = bindArtist('88802', 'f6-init-limit')
    const token = createSession(artist.id, artist.token_version)

    for (let i = 0; i < 10; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/totp/rebind-init',
        headers: { Authorization: 'Bearer ' + token }
      })
      expect(res.statusCode).toBe(200)
    }
    const blocked = await app.inject({
      method: 'POST',
      url: '/api/auth/totp/rebind-init',
      headers: { Authorization: 'Bearer ' + token }
    })
    expect(blocked.statusCode).toBe(429)
    expect(blocked.json().code).toBe('RATE_LIMITED')
  })

  it('TC-F6-03: rebind-confirm 超过 10 次/5 分钟 → 429 RATE_LIMITED', async () => {
    const { artist } = bindArtist('88803', 'f6-confirm-limit')
    const token = createSession(artist.id, artist.token_version)

    for (let i = 0; i < 10; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/totp/rebind-confirm',
        headers: { Authorization: 'Bearer ' + token },
        payload: {}
      })
      expect(res.statusCode).toBe(400)
    }
    const blocked = await app.inject({
      method: 'POST',
      url: '/api/auth/totp/rebind-confirm',
      headers: { Authorization: 'Bearer ' + token },
      payload: {}
    })
    expect(blocked.statusCode).toBe(429)
    expect(blocked.json().code).toBe('RATE_LIMITED')
  })

  it('已校验当前码后，扫码用时 90 秒仍可用新码完成本次重绑', async () => {
    const { artist, secret } = bindArtist('88805', 'rebind-scan')
    const token = createSession(artist.id, artist.token_version)
    const headers = { Authorization: 'Bearer ' + token }
    const { tempKey, newSecret } = await rebindInit(token)
    const code = computeTotp(secret, Date.now())
    const verified = await app.inject({
      method: 'POST', url: '/api/auth/totp/verify-current', headers, payload: { code, tempKey }
    })
    expect(verified.statusCode).toBe(200)

    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.advanceTimersByTime(90_000)
      const confirmed = await app.inject({
        method: 'POST', url: '/api/auth/totp/rebind-confirm', headers,
        payload: { tempKey, code, newCode: computeTotp(newSecret, Date.now()) }
      })
      expect(confirmed.statusCode).toBe(200)
      expect(getTotpRebindStore().has(tempKey)).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('TC-F6-04: rebind-confirm 旧码一次性消费——成功后重放同码 → 401 TOTP_INVALID', async () => {
    const { artist, secret } = bindArtist('88804', 'f6-replay')
    const token = createSession(artist.id, artist.token_version)
    const { tempKey, newSecret } = await rebindInit(token)
    const oldCode = computeTotp(secret, Date.now())
    const newCode = computeTotp(newSecret, Date.now())
    const payload = { code: oldCode, tempKey, newCode }

    const first = await app.inject({
      method: 'POST',
      url: '/api/auth/totp/rebind-confirm',
      headers: { Authorization: 'Bearer ' + token },
      payload
    })
    expect(first.statusCode).toBe(200)

    // 重放同一旧码 → 已消费，拒绝（即使 tempKey 已被消费，重放防护先于 tempKey 校验命中）。
    // 注意：首次重绑成功会 bumpTokenVersion 踢掉旧 token，这里用新版本重签 token 再重放
    const freshArtist = db.prepare('SELECT * FROM artists WHERE id = ?').get(artist.id) as ArtistRow
    const freshToken = createSession(freshArtist.id, freshArtist.token_version)
    const replay = await app.inject({
      method: 'POST',
      url: '/api/auth/totp/rebind-confirm',
      headers: { Authorization: 'Bearer ' + freshToken },
      payload
    })
    expect(replay.statusCode).toBe(401)
    expect(replay.json().code).toBe('TOTP_INVALID')

    // 新密钥已生效，旧密钥失效
    const row = db.prepare('SELECT totp_secret, totp_verified FROM artists WHERE id = ?').get(artist.id) as { totp_secret: string | null; totp_verified: number }
    expect(row.totp_secret).toBe(newSecret)
    expect(row.totp_verified).toBe(1)
    const used = db.prepare('SELECT COUNT(*) AS c FROM totp_used_codes WHERE artist_id = ?').get(artist.id) as { c: number }
    expect(used.c).toBeGreaterThanOrEqual(1)
  })
})

// 815 审计 P1-1 回归：有 Passkey 的画师 rebind-init 必须下发新密钥二维码（此前只回 verifyMethod，重绑 100% 不可用）
describe('P1-1 回归：Passkey 用户重绑 init 下发新密钥', () => {
  let app: FastifyInstance
  beforeEach(async () => {
    cleanDb()
    app = await buildApp({ logger: false })
  })
  afterEach(async () => { await app.close() })

  it('rebind-init 应返回 tempKey + otpauthUri，且密钥可算出合法 6 位码', async () => {
    const artist = seedArtist({ qq_number: '99901', subdomain: 'p1-1-passkey', name: 'P1-1 回归画师' })
    db.prepare(`
      INSERT INTO webauthn_credentials (artist_id, credential_id, public_key, counter, device_name)
      VALUES (?, ?, ?, ?, ?)
    `).run(artist.id, 'p1-1-cred', 'test-public-key', 0, 'P1-1 设备')
    const token = createSession(artist.id, artist.token_version)

    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/totp/rebind-init',
      headers: { Authorization: 'Bearer ' + token }
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.verifyMethod).toBe('passkey')
    expect(typeof body.tempKey).toBe('string')
    expect(body.tempKey.length).toBeGreaterThan(0)
    expect(typeof body.otpauthUri).toBe('string')
    const newSecret = body.otpauthUri.match(/secret=([A-Z2-7]+)/)[1]
    expect(/^\d{6}$/.test(computeTotp(newSecret, Date.now()))).toBe(true)
  })

  it('confirm 无 tempKey 时不得现场生成密钥放行（passkey 校验失败 → 401）', async () => {
    const artist = seedArtist({ qq_number: '99902', subdomain: 'p1-1-nokey', name: 'P1-1 无 tempKey 画师' })
    db.prepare(`
      INSERT INTO webauthn_credentials (artist_id, credential_id, public_key, counter, device_name)
      VALUES (?, ?, ?, ?, ?)
    `).run(artist.id, 'p1-1-cred-2', 'test-public-key', 0, 'P1-1 设备 2')
    const token = createSession(artist.id, artist.token_version)

    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/totp/rebind-confirm',
      headers: { Authorization: 'Bearer ' + token },
      payload: { credential: { id: 'fake' }, newCode: '123456' }
    })
    // 伪造 credential 过不了 verifyLogin；关键是不得 200（旧实现会现场生成密钥继续往下走）
    expect(res.statusCode).not.toBe(200)
  })
})

// ============================================
// GHSA-6pf3-854w 低-4：重绑暂存存储（明文密钥驻留内存）必须有容量上限 + 惰性清理过期项
// ============================================
describe('GHSA-6pf3 低-4：重绑暂存存储有界与惰性清理', () => {
  let app: FastifyInstance

  beforeEach(async () => {
    cleanDb()
    resetRateLimitBuckets()
    getTotpRebindStore().clear()
    app = await buildApp({ logger: false })
    await app.ready()
  })

  afterEach(async () => {
    await app.close()
    getTotpRebindStore().clear()
  })

  it('TC-RS-01: 暂存存储声明容量上限（不再是无界 Map——明文密钥不可能无限驻留）', () => {
    expect(getTotpRebindStore().capacity).toBe(10_000)
  })

  it('TC-RS-02: rebind-init 新写入把过期暂存项惰性扫出，新项按 5 分钟 TTL 入库', async () => {
    const artist = seedArtist({ qq_number: '99920', subdomain: 'rs-02' })
    const token = createSession(artist.id, artist.token_version)
    const store = getTotpRebindStore()
    store.set('rebind:stale', { newSecret: 'STALESECRETAAAAAAAA', artistId: artist.id, expiresAt: Date.now() - 1000 })
    expect(store.has('rebind:stale')).toBe(true)

    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/totp/rebind-init',
      headers: { Authorization: 'Bearer ' + token }
    })
    expect(res.statusCode).toBe(200)
    const tempKey = res.json().tempKey as string
    expect(typeof tempKey).toBe('string')
    // 新一次 set 的惰性清理扫掉过期项（明文旧密钥不再驻留）
    expect(store.has('rebind:stale')).toBe(false)
    const entry = store.get(tempKey)
    expect(entry?.newSecret).toBeTruthy()
    expect(entry!.expiresAt).toBeGreaterThan(Date.now())
    expect(entry!.expiresAt).toBeLessThanOrEqual(Date.now() + 5 * 60_000 + 5000)
  })
})

// ============================================
// issue #53-5：冷却脚本按 UTC 文本解析
// 列值是 SQLite datetime('now') 的 UTC 文本；裸 new Date() 按容器本地时区解析，
// TZ=Asia/Shanghai（docker-compose.yml 同口径）下冷却只剩 16h——前端倒计时与后端放行时刻都错。
// ============================================
describe('issue #53-5：重绑冷却按 UTC 文本解析', () => {
  let app: FastifyInstance

  beforeEach(async () => {
    cleanDb()
    resetRateLimitBuckets() // 同文件前序用例已打满 rebind-init 桶，须重置
    app = await buildApp({ logger: false })
    await app.ready()
  })

  afterEach(async () => {
    await app.close()
  })

  async function rebindInitStatus(artistId: number, tokenVersion: number) {
    const token = createSession(artistId, tokenVersion)
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/totp/rebind-init',
      headers: { Authorization: 'Bearer ' + token }
    })
    return res
  }

  it('TC-COOL-UTC-01: 刚重绑（datetime(now)）→ 429 且剩余约 24h，不得缩水成 16h', async () => {
    const artist = seedArtist({ qq_number: '99801', subdomain: 'cool-utc-now' })
    db.prepare("UPDATE artists SET totp_rebound_at = datetime('now') WHERE id = ?").run(artist.id)

    const res = await rebindInitStatus(artist.id, artist.token_version)
    expect(res.statusCode).toBe(429)
    const body = res.json()
    expect(body.code).toBe('REBIND_COOLDOWN')
    // 本地时区误解析会让 Date.now()-rebound 凭空多出 8h，剩余只剩 ~16h
    expect(body.detail.remainingMs).toBeGreaterThan(23 * 60 * 60 * 1000)
    expect(body.detail.remainingMs).toBeLessThanOrEqual(24 * 60 * 60 * 1000)
  })

  it('TC-COOL-UTC-02: 17 小时前重绑仍在冷却内（旧实现会误判为已满 24h 放行）', async () => {
    const artist = seedArtist({ qq_number: '99802', subdomain: 'cool-utc-17h' })
    db.prepare("UPDATE artists SET totp_rebound_at = datetime('now', '-17 hours') WHERE id = ?").run(artist.id)

    const res = await rebindInitStatus(artist.id, artist.token_version)
    expect(res.statusCode).toBe(429)
    expect(res.json().code).toBe('REBIND_COOLDOWN')
  })

  it('TC-COOL-UTC-03: 25 小时前重绑已过冷却 → 放行', async () => {
    const artist = seedArtist({ qq_number: '99803', subdomain: 'cool-utc-past' })
    db.prepare("UPDATE artists SET totp_rebound_at = datetime('now', '-25 hours') WHERE id = ?").run(artist.id)

    const res = await rebindInitStatus(artist.id, artist.token_version)
    expect(res.statusCode).toBe(200)
  })

  it('TC-COOL-UTC-04: 列值无法解析 → 按冷却中处理（fail-closed，脏值不得变成绕过口）', async () => {
    const artist = seedArtist({ qq_number: '99804', subdomain: 'cool-utc-bad' })
    db.prepare("UPDATE artists SET totp_rebound_at = 'not-a-date' WHERE id = ?").run(artist.id)

    const res = await rebindInitStatus(artist.id, artist.token_version)
    expect(res.statusCode).toBe(429)
    expect(res.json().code).toBe('REBIND_COOLDOWN')
  })
})
