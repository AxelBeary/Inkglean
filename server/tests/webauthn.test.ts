// ============================================
// WebAuthn Passkey 核心功能测试（REQ-040）
// 测试注册、认证、counter 递增、删除、challenge 过期、防枚举
// ============================================
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { verifyAuthenticationResponse } from '@simplewebauthn/server'
import { createHash, generateKeyPairSync, randomUUID } from 'crypto'
import type { FastifyInstance } from 'fastify'
import { db, cleanDb, seedArtist, type ArtistRow } from './setup.js'
import {
  generateRegisterOptions,
  verifyRegistration,
  generateLoginOptions,
  verifyLogin,
  getCredentials,
  updateCredentialName,
  deleteCredential,
  hasPasskeyCredentials,
  getExistingCredentialIds,
  generateDeviceNameFromUA,
  isCounterRegression,
  createBoundedTtlStore,
  assertWebauthnConfig,
  SUPPORTED_ALGORITHM_IDS
} from '../src/features/auth/webauthn.js'
import { AppError, E, ERROR_MESSAGES } from '../src/shared/errors.js'
import { buildApp } from '../src/app.js'
import { createSession, resetTotpLoginAttemptStore } from '../src/features/auth/auth.service.js'
import { computeTotp } from '../src/features/auth/totp.js'
import { resetRateLimitBuckets } from '../src/shared/middleware/rate-limit.js'

vi.mock('@simplewebauthn/server', { spy: true })

describe('WebAuthn Passkey (REQ-040)', () => {
  let artist: ArtistRow

  beforeEach(() => {
    cleanDb()
    artist = seedArtist({ qq_number: '12345', subdomain: 'webauthn-test', name: 'Passkey 测试画师' })
  })

  describe('注册流程', () => {
    it('应该生成注册选项', async () => {
      const options = await generateRegisterOptions(artist)
      expect(options).toHaveProperty('challenge')
      expect(options).toHaveProperty('rp')
      expect(options.rp.name).toBe('拾绘 Inkglean')
      expect(options).toHaveProperty('user')
      expect(options.user.name).toBe('12345')
    })

    it('注册选项应强制用户验证（公网报障修复：下发侧与验证侧两侧一致 required）', async () => {
      const options = await generateRegisterOptions(artist)
      expect(options.authenticatorSelection?.userVerification).toBe('required')
    })

    it('新凭据必须可被无凭据列表的公开登录发现，兼容旧浏览器', async () => {
      const options = await generateRegisterOptions(artist)
      expect(options.authenticatorSelection).toMatchObject({ residentKey: 'required', requireResidentKey: true })
      expect((await generateLoginOptions()).allowCredentials).toBeUndefined()
    })

    it('注册验证应拒绝无效 challenge', async () => {
      const fakeCredential = {
        id: 'fake-id',
        response: {
          clientDataJSON: Buffer.from(JSON.stringify({ challenge: 'invalid-challenge', origin: 'http://localhost', type: 'webauthn.create' })).toString('base64url'),
          attestationObject: Buffer.from('fake').toString('base64url')
        }
      }
      await expect(verifyRegistration(artist, fakeCredential)).rejects.toThrow()
    })

    it('注册验证应拒绝过期 challenge', async () => {
      // 生成选项但不消费 challenge（直接验证会因 challenge 不存在而失败）
      const options = await generateRegisterOptions(artist)
      const fakeCredential = {
        id: 'fake-id-2',
        response: {
          clientDataJSON: Buffer.from(JSON.stringify({ challenge: options.challenge, origin: 'http://localhost', type: 'webauthn.create' })).toString('base64url'),
          attestationObject: Buffer.from('fake').toString('base64url')
        }
      }
      // 由于 verifyRegistration 需要真实 WebAuthn 响应，这里检查会抛出 WEBAUTHN_REGISTRATION_FAILED
      // 因为 attestationObject 是伪造的
      await expect(verifyRegistration(artist, fakeCredential)).rejects.toThrow()
    })
  })

  describe('凭据管理', () => {
    it('设备标签使用报告的验证器类型，未知类型回落旧名', () => {
      const ua = 'Windows NT 10.0 Edg/120'
      expect(generateDeviceNameFromUA(ua, 'platform')).toBe('Edge · 本机验证器')
      expect(generateDeviceNameFromUA(ua, 'cross-platform')).toBe('Edge · 外部验证器')
      expect(generateDeviceNameFromUA(ua, 'unknown')).toBe('Edge · Windows 10')
    })

    it('缺少浏览器标识时仍保留验证器类型', () => {
      expect(generateDeviceNameFromUA(undefined, 'platform')).toMatch(/ · 本机验证器$/)
      expect(generateDeviceNameFromUA('', 'cross-platform')).toMatch(/ · 外部验证器$/)
      expect(generateDeviceNameFromUA()).toMatch(/^设备 [a-f0-9]{8}$/)
    })

    it('新画师凭据列表应为空', () => {
      const creds = getCredentials(artist.id)
      expect(creds).toHaveLength(0)
    })

    it('hasPasskeyCredentials 应返回 false（无凭据时）', () => {
      expect(hasPasskeyCredentials(artist.id)).toBe(false)
    })

    it('getExistingCredentialIds 应返回空数组', () => {
      const ids = getExistingCredentialIds(artist.id)
      expect(ids).toHaveLength(0)
    })

    it('更新不存在的凭据应抛出 404', () => {
      expect(() => updateCredentialName(999, artist.id, '新设备名')).toThrow(AppError)
      try {
        updateCredentialName(999, artist.id, '新设备名')
      } catch (e) {
        const err = e as AppError
        expect(err.statusCode).toBe(404)
        expect(err.code).toBe(E.WEBAUTHN_CREDENTIAL_NOT_FOUND)
      }
    })

    it('删除不存在的凭据应抛出 404', () => {
      expect(() => deleteCredential(999, artist.id)).toThrow(AppError)
      try {
        deleteCredential(999, artist.id)
      } catch (e) {
        const err = e as AppError
        expect(err.statusCode).toBe(404)
        expect(err.code).toBe(E.WEBAUTHN_CREDENTIAL_NOT_FOUND)
      }
    })
  })

  describe('认证流程', () => {
    it('应生成登录选项', async () => {
      const options = await generateLoginOptions()
      expect(options).toHaveProperty('challenge')
      expect(options).toHaveProperty('rpId')
      // 与验证侧 requireUserVerification:true 一致；无 UV 能力设备由浏览器提前拦截
      expect(options.userVerification).toBe('required')
    })

    it('登录验证应拒绝无效 challenge', async () => {
      const fakeCredential = {
        id: 'nonexistent-cred-id',
        response: {
          clientDataJSON: Buffer.from(JSON.stringify({ challenge: 'invalid-challenge', origin: 'http://localhost', type: 'webauthn.get' })).toString('base64url'),
          authenticatorData: Buffer.from('fake').toString('base64url'),
          signature: Buffer.from('fake').toString('base64url'),
          userHandle: ''
        }
      }
      await expect(verifyLogin(fakeCredential)).rejects.toThrow()
    })

    it('不存在的凭据应返回认证失败（防枚举）', async () => {
      // 先生成一个合法的 challenge
      const options = await generateLoginOptions()
      const fakeCredential = {
        id: 'nonexistent-cred-id',
        response: {
          clientDataJSON: Buffer.from(JSON.stringify({ challenge: options.challenge, origin: 'http://localhost', type: 'webauthn.get' })).toString('base64url'),
          authenticatorData: Buffer.from('fake').toString('base64url'),
          signature: Buffer.from('fake').toString('base64url'),
          userHandle: ''
        }
      }
      // 不存在的凭据应返回 WEBAUTHN_AUTHENTICATION_FAILED（与认证失败同响应，防枚举）
      await expect(verifyLogin(fakeCredential)).rejects.toMatchObject({ code: E.WEBAUTHN_AUTHENTICATION_FAILED })
    })
  })

  describe('防枚举', () => {
    it('未注册 QQ 的 login-options 应与正常返回相同结构', async () => {
      // login-options 不依赖 QQ 号是否注册，总是返回相同的 options 结构
      const options = await generateLoginOptions()
      expect(options).toHaveProperty('challenge')
      expect(options).toHaveProperty('rpId')
      expect(options).toHaveProperty('userVerification')
    })
  })

  describe('counter 防克隆回归判定（812 OOBE：Windows Hello 永远上报 0）', () => {
    it('双侧均 0 = 平台验证器，不判回归', () => {
      expect(isCounterRegression(0, 0)).toBe(false)
    })
    it('验证器有计数器且递增，不判回归', () => {
      expect(isCounterRegression(5, 3)).toBe(false)
    })
    it('验证器有计数器但回退/重复，判回归（疑似克隆）', () => {
      expect(isCounterRegression(3, 5)).toBe(true)
      expect(isCounterRegression(5, 5)).toBe(true)
    })
    it('曾上报过非零后归零，判回归', () => {
      expect(isCounterRegression(0, 5)).toBe(true)
    })
  })

  describe('Challenge 过期', () => {
    it('挑战不存在时应验证失败', async () => {
      // 生成一次挑战使 challenge store 处于非空态（fakeCredential 引用不存在的 challenge）
      await generateLoginOptions()
      const fakeCredential = {
        id: 'fake-cred-id',
        response: {
          clientDataJSON: Buffer.from(JSON.stringify({ challenge: 'nonexistent-challenge', origin: 'http://localhost', type: 'webauthn.get' })).toString('base64url'),
          authenticatorData: Buffer.from('fake').toString('base64url'),
          signature: Buffer.from('fake').toString('base64url'),
          userHandle: ''
        }
      }
      await expect(verifyLogin(fakeCredential)).rejects.toMatchObject({ code: E.WEBAUTHN_CHALLENGE_INVALID })
    })
  })
})

// 测试数据库凭据操作
describe('WebAuthn 数据库操作', () => {
  let artist: ArtistRow

  beforeEach(() => {
    cleanDb()
    artist = seedArtist({ qq_number: '54321', subdomain: 'webauthn-db' })
  })

  it('应能直接插入并读取凭据', () => {
    // 直接插入模拟凭据
    db.prepare(`
      INSERT INTO webauthn_credentials (artist_id, credential_id, public_key, counter, device_name)
      VALUES (?, ?, ?, ?, ?)
    `).run(artist.id, 'test-cred-1', 'test-public-key', 0, '测试设备')

    const creds = getCredentials(artist.id)
    expect(creds).toHaveLength(1)
    expect(creds[0].credential_id).toBe('test-cred-1')
    expect(creds[0].counter).toBe(0)
    expect(creds[0].device_name).toBe('测试设备')
    expect(hasPasskeyCredentials(artist.id)).toBe(true)
  })

  it('应能更新凭据设备名', () => {
    const result = db.prepare(`
      INSERT INTO webauthn_credentials (artist_id, credential_id, public_key, counter, device_name)
      VALUES (?, ?, ?, ?, ?)
    `).run(artist.id, 'test-cred-2', 'test-public-key-2', 0, '旧设备名')

    const pkId = Number(result.lastInsertRowid)
    const updated = updateCredentialName(pkId, artist.id, '新设备名')
    expect(updated.device_name).toBe('新设备名')
  })

  it('应能删除凭据', () => {
    const result = db.prepare(`
      INSERT INTO webauthn_credentials (artist_id, credential_id, public_key, counter, device_name)
      VALUES (?, ?, ?, ?, ?)
    `).run(artist.id, 'test-cred-3', 'test-public-key-3', 0, '待删除设备')

    const pkId = Number(result.lastInsertRowid)
    deleteCredential(pkId, artist.id)
    expect(getCredentials(artist.id)).toHaveLength(0)
    expect(hasPasskeyCredentials(artist.id)).toBe(false)
  })

  it('其他画师不能操作他人的凭据', () => {
    const artist2 = seedArtist({ qq_number: '99999', subdomain: 'webauthn-db2' })
    const result = db.prepare(`
      INSERT INTO webauthn_credentials (artist_id, credential_id, public_key, counter, device_name)
      VALUES (?, ?, ?, ?, ?)
    `).run(artist.id, 'test-cred-4', 'test-public-key-4', 0, '设备')

    const pkId = Number(result.lastInsertRowid)
    // artist2 尝试更新 artist 的凭据
    expect(() => updateCredentialName(pkId, artist2.id, '新名称')).toThrow(AppError)
    expect(() => deleteCredential(pkId, artist2.id)).toThrow(AppError)
  })
})

// 会话门禁批：动态口令未绑定（totp_verified=0）的画师禁止 Passkey 登录
describe('会话门禁批：Passkey 登录入口未绑定拦截', () => {
  function acceptAssertionOnce(credentialID: string) {
    vi.mocked(verifyAuthenticationResponse).mockResolvedValueOnce({
      verified: true,
      authenticationInfo: {
        credentialID, newCounter: 1, userVerified: true, credentialDeviceType: 'singleDevice',
        credentialBackedUp: false, origin: 'http://localhost', rpID: 'localhost'
      }
    })
  }

  afterEach(() => { vi.mocked(verifyAuthenticationResponse).mockReset() })

  function fakeCredential(credId: string, challenge: string) {
    return {
      id: credId,
      // 验证库要求 rawId===id 且 type='public-key'（否则报 not base64url-encoded）
      rawId: credId,
      type: 'public-key',
      response: {
        clientDataJSON: Buffer.from(JSON.stringify({ challenge, origin: 'http://localhost', type: 'webauthn.get' })).toString('base64url'),
        authenticatorData: Buffer.from('fake').toString('base64url'),
        signature: Buffer.from('fake').toString('base64url'),
        userHandle: ''
      }
    }
  }

  beforeEach(() => {
    cleanDb()
  })

  it.each([false, true])('无效凭据统一拒绝，验签通过后才返回未绑定或封禁状态（封禁=%s）', async (banned) => {
    const unbound = seedArtist({ qq_number: '30001', subdomain: 'pk-unbound', totp_secret: null, totp_verified: 0 })
    db.prepare(`
      INSERT INTO webauthn_credentials (artist_id, credential_id, public_key, counter, device_name)
      VALUES (?, ?, ?, ?, ?)
    `).run(unbound.id, 'gate-cred-1', 'test-public-key', 0, '门禁测试设备')
    const options = await generateLoginOptions()

    if (banned) db.prepare('UPDATE artists SET is_banned = 1 WHERE id = ?').run(unbound.id)
    await expect(verifyLogin(fakeCredential('gate-cred-1', options.challenge)))
      .rejects.toMatchObject({ code: E.WEBAUTHN_AUTHENTICATION_FAILED, statusCode: 401 })

    acceptAssertionOnce('gate-cred-1')
    const valid = await generateLoginOptions()
    await expect(verifyLogin(fakeCredential('gate-cred-1', valid.challenge)))
      .rejects.toMatchObject(banned ? { code: E.ARTIST_BANNED, statusCode: 403 } : { code: E.TOTP_BIND_REQUIRED, statusCode: 401 })
    expect(getCredentials(unbound.id)[0].counter).toBe(0)
  })

  it('服务层对照：已绑定画师伪造签名仍按既有口径抛 WEBAUTHN_AUTHENTICATION_FAILED', async () => {
    const bound = seedArtist({ qq_number: '30002', subdomain: 'pk-bound' })
    // 伪造签名要走真实验签路径（库返回 verified=false 才抛 AppError），
    // 需结构合法：rawId===id、authenticatorData 含正确 rpIdHash、COSE 公钥为真实曲线点、signature 为合法 DER。
    // 结构不合法时库抛出的异常也统一映射为身份验证失败。
    const credId = Buffer.from('gate-cred-2').toString('base64url')
    const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    const spki = publicKey.export({ type: 'spki', format: 'der' })
    const rawPoint = spki.subarray(spki.length - 65) // 0x04 || x(32) || y(32)
    const coseKey = Buffer.concat([
      Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]),
      rawPoint.subarray(1, 33),
      Buffer.from([0x22, 0x58, 0x20]),
      rawPoint.subarray(33, 65)
    ])
    db.prepare(`
      INSERT INTO webauthn_credentials (artist_id, credential_id, public_key, counter, device_name)
      VALUES (?, ?, ?, ?, ?)
    `).run(bound.id, credId, coseKey.toString('base64url'), 0, '对照设备')
    const options = await generateLoginOptions()

    // authenticatorData：32B rpIdHash（默认 rpId='localhost'）+ flags(UP|UV) + signCount
    const authData = Buffer.concat([
      createHash('sha256').update('localhost').digest(),
      Buffer.from([0x05]),
      Buffer.from([0, 0, 0, 0])
    ])
    // 合法 DER 结构但内容错误的签名 → 验签失败（而非解析报错）
    const badDerSignature = Buffer.concat([
      Buffer.from([0x30, 0x44, 0x02, 0x20]),
      Buffer.concat([Buffer.from([0x01]), Buffer.alloc(31, 0x02)]),
      Buffer.from([0x02, 0x20]),
      Buffer.concat([Buffer.from([0x03]), Buffer.alloc(31, 0x04)])
    ])
    const forgedCredential = {
      id: credId,
      rawId: credId,
      type: 'public-key',
      response: {
        clientDataJSON: Buffer.from(JSON.stringify({ challenge: options.challenge, origin: 'http://localhost', type: 'webauthn.get' })).toString('base64url'),
        authenticatorData: authData.toString('base64url'),
        signature: badDerSignature.toString('base64url'),
        userHandle: ''
      }
    }

    await expect(verifyLogin(forgedCredential))
      .rejects.toMatchObject({ code: E.WEBAUTHN_AUTHENTICATION_FAILED, statusCode: 401 })
  })

  it('路由层：login-verify 不吞新码，原样透传 401 + TOTP_BIND_REQUIRED + 契约文案', async () => {
    const app: FastifyInstance = await buildApp({ logger: false })
    await app.ready()
    resetRateLimitBuckets()
    try {
      const unbound = seedArtist({ qq_number: '30003', subdomain: 'pk-route', totp_secret: null, totp_verified: 0 })
      db.prepare(`
        INSERT INTO webauthn_credentials (artist_id, credential_id, public_key, counter, device_name)
        VALUES (?, ?, ?, ?, ?)
      `).run(unbound.id, 'gate-cred-3', 'test-public-key', 0, '路由透传设备')
      // 经路由下发 challenge（与 verify 同 host 口径）
      const optRes = await app.inject({ method: 'POST', url: '/api/auth/webauthn/login-options', payload: { qqNumber: '30003' } })
      expect(optRes.statusCode).toBe(200)
      const challenge = optRes.json().challenge as string

      const rejected = await app.inject({
        method: 'POST', url: '/api/auth/webauthn/login-verify', payload: fakeCredential('gate-cred-3', challenge)
      })
      expect(rejected.statusCode).toBe(401)
      expect(rejected.json().code).toBe(E.WEBAUTHN_AUTHENTICATION_FAILED)
      const next = await app.inject({ method: 'POST', url: '/api/auth/webauthn/login-options', payload: { qqNumber: '30003' } })
      acceptAssertionOnce('gate-cred-3')
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/webauthn/login-verify',
        payload: fakeCredential('gate-cred-3', next.json().challenge)
      })
      expect(res.statusCode).toBe(401)
      expect(res.json().code).toBe('TOTP_BIND_REQUIRED')
      expect(res.json().error).toBe(ERROR_MESSAGES[E.TOTP_BIND_REQUIRED])
    } finally {
      await app.close()
    }
  })
})

// ============================================
// GHSA-6pf3-854w S1 整改批：有界 TTL 存储底座 / WebAuthn 生产 fail-fast / reqHost 信任语义
// ============================================

describe('createBoundedTtlStore 有界 TTL 存储（GHSA-6pf3 低-4 底座，challengeStore/重绑暂存/登录防爆破共用）', () => {
  interface Entry {
    expiresAt: number
    tag: string
  }

  it('TC-BTTL-01: 写入时惰性清理过期项（challengeStore 同款语义）', () => {
    const store = createBoundedTtlStore<string, Entry>(100)
    store.set('stale', { expiresAt: Date.now() - 1000, tag: '过期' })
    store.set('fresh', { expiresAt: Date.now() + 60_000, tag: '新鲜' })
    // 第二次 set 的惰性清理把已过期的 stale 扫掉
    expect(store.has('stale')).toBe(false)
    expect(store.has('fresh')).toBe(true)
    expect(store.size).toBe(1)
  })

  it('TC-BTTL-02: 容量上限存在，满员按插入序淘汰最旧', () => {
    const store = createBoundedTtlStore<string, Entry>(3)
    const future = Date.now() + 600_000
    store.set('a', { expiresAt: future, tag: 'a' })
    store.set('b', { expiresAt: future, tag: 'b' })
    store.set('c', { expiresAt: future, tag: 'c' })
    store.set('d', { expiresAt: future, tag: 'd' })
    expect(store.capacity).toBe(3)
    expect(store.size).toBeLessThanOrEqual(3)
    expect(store.has('a')).toBe(false) // 最早插入者被淘汰
    expect(store.has('d')).toBe(true)
  })
})

describe('GHSA-6pf3 P1-2: WEBAUTHN_RP_ID/WEBAUTHN_ORIGIN 生产 fail-fast', () => {
  const saved = {
    nodeEnv: process.env.NODE_ENV,
    session: process.env.SESSION_SECRET,
    cookie: process.env.COOKIE_SECRET,
    rpId: process.env.WEBAUTHN_RP_ID,
    origin: process.env.WEBAUTHN_ORIGIN
  }

  afterEach(() => {
    vi.unstubAllEnvs()
    process.env.NODE_ENV = saved.nodeEnv
    if (saved.session === undefined) delete process.env.SESSION_SECRET
    else process.env.SESSION_SECRET = saved.session
    if (saved.cookie === undefined) delete process.env.COOKIE_SECRET
    else process.env.COOKIE_SECRET = saved.cookie
    if (saved.rpId === undefined) delete process.env.WEBAUTHN_RP_ID
    else process.env.WEBAUTHN_RP_ID = saved.rpId
    if (saved.origin === undefined) delete process.env.WEBAUTHN_ORIGIN
    else process.env.WEBAUTHN_ORIGIN = saved.origin
  })

  it('TC-WFF-01: 生产两者皆缺 → assertWebauthnConfig 抛错点名两个变量', () => {
    process.env.NODE_ENV = 'production'
    delete process.env.WEBAUTHN_RP_ID
    delete process.env.WEBAUTHN_ORIGIN
    expect(() => assertWebauthnConfig()).toThrow(/WEBAUTHN_RP_ID\/WEBAUTHN_ORIGIN 未设置/)
  })

  it('TC-WFF-02: 生产只缺 WEBAUTHN_ORIGIN → 抛错点名 ORIGIN', () => {
    process.env.NODE_ENV = 'production'
    process.env.WEBAUTHN_RP_ID = 'example.com'
    delete process.env.WEBAUTHN_ORIGIN
    expect(() => assertWebauthnConfig()).toThrow(/WEBAUTHN_ORIGIN 未设置/)
  })

  it('TC-WFF-03: 生产两者齐备 → 不抛（不误伤正确配置）', () => {
    process.env.NODE_ENV = 'production'
    process.env.WEBAUTHN_RP_ID = 'example.com'
    process.env.WEBAUTHN_ORIGIN = 'https://example.com'
    expect(() => assertWebauthnConfig()).not.toThrow()
  })

  it('TC-WFF-04: 非生产缺省 → 不抛（本地开发按 Host 推导的原行为保持）', () => {
    process.env.NODE_ENV = 'test'
    delete process.env.WEBAUTHN_RP_ID
    delete process.env.WEBAUTHN_ORIGIN
    expect(() => assertWebauthnConfig()).not.toThrow()
  })

  it('TC-WFF-05: 生产缺省时 getRpId/getRpOrigin 调用面拒绝按 Host 推导（纵深防线）', async () => {
    process.env.NODE_ENV = 'production'
    delete process.env.WEBAUTHN_RP_ID
    delete process.env.WEBAUTHN_ORIGIN
    await expect(generateLoginOptions('evil.example')).rejects.toThrow(/WEBAUTHN_RP_ID/)
    process.env.WEBAUTHN_RP_ID = 'good.example'
    // origin 面同样守住：verifyLogin 在消费 challenge 前即抛，不产出按 Host 拼装的期望 Origin
    await expect(verifyLogin({ id: 'no-such-cred' }, 'good.example')).rejects.toThrow(/WEBAUTHN_ORIGIN/)
  })

  it('TC-WFF-06: 生产缺时 buildApp 在 auth 路由注册期拒起（启动 fail-fast，同 SESSION_SECRET 口径）', async () => {
    process.env.NODE_ENV = 'production'
    vi.stubEnv('SETUP_TOKEN', randomUUID())
    // F0156（B6 批熵检测）连带适配：'f'.repeat(64) 低熵会被 isWeakSessionSecret 先拦，
    // 盖掉本用例的 WEBAUTHN fail-fast 断言；改用高熵 hex 只为通过密钥前置检查。
    process.env.SESSION_SECRET = '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08'
    process.env.COOKIE_SECRET = '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08'
    delete process.env.WEBAUTHN_RP_ID
    delete process.env.WEBAUTHN_ORIGIN
    await expect(buildApp({ logger: false })).rejects.toThrow(/WEBAUTHN_RP_ID\/WEBAUTHN_ORIGIN 未设置——生产环境拒绝启动/)
  })
})

describe('GHSA-6pf3 P1-2: reqHost 走 trustProxy 语义（不再裸读 x-forwarded-host）', () => {
  let app: FastifyInstance
  const saved = { rpId: process.env.WEBAUTHN_RP_ID, origin: process.env.WEBAUTHN_ORIGIN }

  beforeEach(async () => {
    cleanDb()
    resetRateLimitBuckets()
    vi.stubEnv('TRUST_PROXY', '10.0.0.5')
    // 本组用例验证「按 Host 推导」路径：显式清除钉死变量，防宿主环境误设改变行为
    delete process.env.WEBAUTHN_RP_ID
    delete process.env.WEBAUTHN_ORIGIN
    app = await buildApp({ logger: false })
    await app.ready()
  })

  afterEach(async () => {
    await app.close()
    vi.unstubAllEnvs()
    if (saved.rpId === undefined) delete process.env.WEBAUTHN_RP_ID
    else process.env.WEBAUTHN_RP_ID = saved.rpId
    if (saved.origin === undefined) delete process.env.WEBAUTHN_ORIGIN
    else process.env.WEBAUTHN_ORIGIN = saved.origin
  })

  it('TC-RH-01: 非信任来源伪造 X-Forwarded-Host 被忽略——rpId 不随伪造头走', async () => {
    // 相邻的内网地址不在本测试配置的信任清单内。
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/webauthn/login-options',
      remoteAddress: '10.0.0.6',
      headers: { 'x-forwarded-host': 'evil.example' },
      payload: { qqNumber: '12345' }
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().rpId).toBe('localhost')
  })

  it('TC-RH-02: 信任来源透传 X-Forwarded-Host 正常采纳（反代场景不回退）', async () => {
    // 只信任已显式配置的代理地址。
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/webauthn/login-options',
      remoteAddress: '10.0.0.5',
      headers: { 'x-forwarded-host': 'trusted.example' },
      payload: { qqNumber: '12345' }
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().rpId).toBe('trusted.example')
  })

})

describe('Passkey enrollment authorization', () => {
  it.each([false, true])('requires fresh account TOTP to issue a challenge (admin=%s)', async (admin) => {
    cleanDb()
    resetRateLimitBuckets()
    resetTotpLoginAttemptStore()
    const secret = 'JBSWY3DPEHPK3PXP'
    const artist = seedArtist({ totp_secret: secret })
    const other = seedArtist({ qq_number: '98765', subdomain: 'other-webauthn', totp_secret: 'GEZDGNBVGY3TQOJQ' })
    if (admin) db.prepare("UPDATE platform_config SET value = ? WHERE key = 'admin_qq'").run(artist.qq_number)
    const app = await buildApp({ logger: false })
    const now = Date.parse('2030-01-01T00:00:00Z')
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
    try {
      const options = (payload?: { code: string }) => app.inject({
        method: 'POST',
        url: '/api/auth/webauthn/register-options',
        headers: { authorization: `Bearer ${createSession(artist.id, artist.token_version)}` },
        payload
      })
      expect((await options()).statusCode).toBe(400)
      const accountCode = computeTotp(secret, now)
      const otherCode = computeTotp(other.totp_secret!, now)
      const denied = await options({ code: otherCode })
      expect(denied.statusCode).toBe(401)
      expect(denied.json()).not.toHaveProperty('challenge')

      const approved = await options({ code: accountCode })
      expect(approved.statusCode).toBe(200)
      expect(approved.json().challenge).toEqual(expect.any(String))

      const replay = await options({ code: accountCode })
      expect(replay.statusCode).toBe(401)
      expect(replay.json()).not.toHaveProperty('challenge')

      // 会话撤销后，即使新会话仍属于同一账号，也必须重新验证 TOTP。
      db.prepare('UPDATE artists SET token_version = token_version + 1 WHERE id = ?').run(artist.id)
      const stale = await app.inject({
        method: 'POST',
        url: '/api/auth/webauthn/register-verify',
        headers: { authorization: `Bearer ${createSession(artist.id, artist.token_version + 1)}` },
        payload: {
          response: {
            clientDataJSON: Buffer.from(JSON.stringify({ challenge: approved.json().challenge })).toString('base64url')
          }
        }
      })
      expect(stale.statusCode).toBe(400)
      expect(stale.json().code).toBe(E.WEBAUTHN_CHALLENGE_INVALID)
      expect(getCredentials(artist.id)).toHaveLength(0)
    } finally {
      clock.mockRestore()
      await app.close()
    }
  })
})

describe('密码学基线批（2026-12-03）：WebAuthn 公钥算法白名单显式化', () => {
  // 背景（读库源码 + 实跑确认）：v13.3.3 的下发侧默认 = [-8,-7,-257]（安全，本来就没有 SHA-1），
  // 但验证侧默认 = 全表 11 项，含 COSE -65535（RSASSA-PKCS1-v1_5 w/ SHA-1，库注释自称 Deprecated）。
  // 2026-12-03 起两侧统一钉死同一份显式白名单，验证侧因此不再放行 SHA-1。
  let artist: ArtistRow

  beforeEach(() => {
    cleanDb()
    artist = seedArtist({ qq_number: '12346', subdomain: 'webauthn-alg-test', name: '算法白名单测试画师' })
    // 固定到默认推导口径（localhost/http），避免受同文件其它 describe 改写 env 的残留影响
    delete process.env.WEBAUTHN_RP_ID
    delete process.env.WEBAUTHN_ORIGIN
  })

  // ─── 最小 CBOR 编码器（只覆盖本用例所需的 4 种主类型，不为测试引入第三方依赖） ───
  function cborHead(major: number, n: number): number[] {
    if (n < 24) return [(major << 5) | n]
    if (n < 256) return [(major << 5) | 24, n]
    return [(major << 5) | 25, (n >> 8) & 0xff, n & 0xff]
  }
  const cborInt = (n: number): number[] => (n >= 0 ? cborHead(0, n) : cborHead(1, -1 - n))
  const cborBytes = (b: Buffer): number[] => [...cborHead(2, b.length), ...b]
  const cborText = (s: string): number[] => {
    const b = Buffer.from(s, 'utf8')
    return [...cborHead(3, b.length), ...b]
  }
  const cborMap = (pairs: Array<[number[], number[]]>): number[] => [
    ...cborHead(5, pairs.length),
    ...pairs.flatMap(([k, v]) => [...k, ...v])
  ]

  /**
   * 构造一份 fmt='none' 的注册响应，真实走 verifyRegistration 完整链路。
   * 关键点：库对 none 格式直接判 verified=true（verifyRegistrationResponse.js:178-184），
   * 所以此构造只要「不被算法白名单拦下」就会**真的注册成功**——本用例因此具备鉴别力，
   * 而不是只断言一个常量数组。
   */
  function buildNoneAttestation(p: { challenge: string; alg: number; credId: Buffer; aaguid: Buffer }) {
    // flags = UP(0x01) | UV(0x04) | AT(0x40) = 0x45（验证侧 requireUserPresence/requireUserVerification 均 true）
    const rpIdHash = createHash('sha256').update('localhost').digest()
    const credIdLen = Buffer.from([(p.credId.length >> 8) & 0xff, p.credId.length & 0xff])
    const coseKey = Buffer.from(cborMap([
      [cborInt(1), cborInt(3)], // kty: RSA
      [cborInt(3), cborInt(p.alg)], // alg
      [cborInt(-1), cborBytes(Buffer.alloc(256, 0xab))], // n（占位：none 格式不做密钥运算）
      [cborInt(-2), cborBytes(Buffer.from([0x01, 0x00, 0x01]))] // e
    ]))
    const authData = Buffer.concat([
      rpIdHash,
      Buffer.from([0x45]),
      Buffer.alloc(4), // signCount
      p.aaguid,
      credIdLen,
      p.credId,
      coseKey
    ])
    const attestationObject = Buffer.from(cborMap([
      [cborText('fmt'), cborText('none')],
      [cborText('attStmt'), cborMap([])],
      [cborText('authData'), cborBytes(authData)]
    ]))
    const clientDataJSON = Buffer.from(JSON.stringify({
      type: 'webauthn.create',
      challenge: p.challenge,
      origin: 'http://localhost',
      crossOrigin: false
    }), 'utf8').toString('base64url')
    const id = p.credId.toString('base64url')
    return {
      id,
      rawId: id,
      type: 'public-key',
      response: { clientDataJSON, attestationObject: attestationObject.toString('base64url') }
    }
  }

  it('TC-ALG-01: 下发选项的 pubKeyCredParams 与白名单逐项一致（含顺序）', async () => {
    const options = await generateRegisterOptions(artist)
    const algs = (options.pubKeyCredParams ?? []).map(p => p.alg)
    expect(algs).toEqual(SUPPORTED_ALGORITHM_IDS)
  })

  it('TC-ALG-02: 白名单不含已废弃的 RSA-SHA1（COSE -65535）', () => {
    expect(SUPPORTED_ALGORITHM_IDS).not.toContain(-65535)
  })

  it('TC-ALG-03: 验证侧拒绝 alg=-65535(SHA-1) 的注册响应（库默认值会放行并注册成功）', async () => {
    const options = await generateRegisterOptions(artist)
    const credential = buildNoneAttestation({
      challenge: options.challenge,
      alg: -65535,
      credId: Buffer.alloc(16, 0x11),
      aaguid: Buffer.alloc(16, 0x22)
    })
    await expect(verifyRegistration(artist, credential)).rejects.toThrow(/alg/i)
  })

  it('TC-ALG-04: 同构响应换成 alg=-7(ES256) 能注册成功（对照组：证明被拒的是算法而非构造）', async () => {
    const options = await generateRegisterOptions(artist)
    const credId = Buffer.alloc(16, 0x33)
    const credential = buildNoneAttestation({
      challenge: options.challenge,
      alg: -7,
      credId,
      aaguid: Buffer.alloc(16, 0x44)
    })
    const row = await verifyRegistration(artist, credential)
    expect(row.credential_id).toBe(credId.toString('base64url'))
  })
})
