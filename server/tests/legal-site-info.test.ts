import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { db, cleanDb, seedArtist } from './setup.js'
import type { ArtistRow } from './setup.js'
import { buildApp } from '../src/app.js'
import { createSession } from '../src/features/auth/auth.service.js'
import { AGREEMENT_EFFECTIVE_AT, AGREEMENT_VERSION } from '../src/shared/legal-versions.js'
import { getSiteInfo, saveSiteInfo, SITE_INFO_MAX_LENGTH } from '../src/features/legal/site-info.service.js'
import type { FastifyInstance } from 'fastify'

/**
 * 合规整改（legal-audit-20261128 · 契约 §0.1/§0.2）：站方信息 + 法律信息端点
 *
 * 锁四件事：
 * 1. `GET /api/legal/info` 公开、缺省四键为 null（前端据此隐藏出境章与联系方式行）；
 * 2. 版本号来自服务端常量（唯一事实源）；
 * 3. `GET/PUT /api/admin/site-info` 需管理员 + step-up，PUT 校验邮箱格式与 120 字上限；
 * 4. 存储复用 platform_config 键值表（不建新表），入库消毒。
 */

/** cleanDb 不清 platform_config；站方信息用例之间必须自清，否则前一个 describe 的值会串场 */
function clearSiteInfo(): void {
  db.prepare("DELETE FROM platform_config WHERE key IN ('operator_name', 'contact_email', 'server_region', 'cloud_provider')").run()
}

function adminToken(artist: ArtistRow): string {
  return createSession(artist.id, artist.token_version, {
    authLevel: 'admin_verified',
    adminVerifiedAt: Date.now() as unknown as string
  })
}

describe('站方信息 service', () => {
  beforeEach(() => {
    cleanDb()
    clearSiteInfo()
  })

  it('TC-SITE-01: 四键缺省 → 全 null（不返回占位假值）', () => {
    expect(getSiteInfo()).toEqual({ operatorName: null, contactEmail: null, serverRegion: null, cloudProvider: null })
  })

  it('TC-SITE-02: 保存后读回；空串 = 清空（读回 null）', () => {
    saveSiteInfo({ operatorName: '拾绘 · 个人运营', contactEmail: 'hi@example.com', serverRegion: '美国', cloudProvider: 'Hetzner' })
    expect(getSiteInfo()).toEqual({
      operatorName: '拾绘 · 个人运营',
      contactEmail: 'hi@example.com',
      serverRegion: '美国',
      cloudProvider: 'Hetzner'
    })
    saveSiteInfo({ contactEmail: '' })
    expect(getSiteInfo().contactEmail).toBeNull()
    // 其余三键不受影响（缺省 ≠ 清空）
    expect(getSiteInfo().operatorName).toBe('拾绘 · 个人运营')
  })

  it('TC-SITE-03: 复用 platform_config 键值表四键，不建新表', () => {
    saveSiteInfo({ operatorName: '运营者' })
    const keys = db.prepare('SELECT key FROM platform_config').all() as Array<{ key: string }>
    expect(keys.map(k => k.key)).toContain('operator_name')
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%site%info%'").all()
    expect(tables).toEqual([])
  })
})

describe('GET /api/legal/info（公开）', () => {
  let app: FastifyInstance

  beforeEach(async () => {
    cleanDb()
    clearSiteInfo()
    app = await buildApp({ logger: false })
    await app.ready()
  })

  afterEach(async () => {
    await app.close()
  })

  it('TC-SITE-04: 缺省 → 版本号来自常量，四键全 null', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/legal/info' })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      agreementVersion: AGREEMENT_VERSION,
      effectiveAt: AGREEMENT_EFFECTIVE_AT,
      operatorName: null,
      contactEmail: null,
      serverRegion: null,
      cloudProvider: null
    })
  })

  it('TC-SITE-05: /api/legal/version 与 /api/legal/info 同源同值', async () => {
    const info = (await app.inject({ method: 'GET', url: '/api/legal/info' })).json() as Record<string, unknown>
    const ver = await app.inject({ method: 'GET', url: '/api/legal/version' })
    expect(ver.statusCode).toBe(200)
    expect(ver.json()).toEqual({ agreementVersion: info.agreementVersion, effectiveAt: info.effectiveAt })
  })

  it('TC-SITE-06: 无需登录即可读（前端首屏依赖）', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/legal/info' })
    expect(res.statusCode).toBe(200)
  })
})

describe('GET/PUT /api/admin/site-info（管理端）', () => {
  let app: FastifyInstance

  beforeEach(async () => {
    cleanDb()
    clearSiteInfo()
    app = await buildApp({ logger: false })
    await app.ready()
  })

  afterEach(async () => {
    await app.close()
  })

  function setAdmin(qqNumber = '10001'): ArtistRow {
    db.prepare("UPDATE platform_config SET value = ? WHERE key = 'admin_qq'").run(qqNumber)
    return seedArtist({ qq_number: qqNumber, subdomain: 'admin-site' })
  }

  it('TC-SITE-07: 未登录 401；非管理员 403；管理员未 step-up 401 STEP_UP_REQUIRED', async () => {
    const admin = setAdmin()
    const anon = await app.inject({ method: 'GET', url: '/api/admin/site-info' })
    expect(anon.statusCode).toBe(401)

    const pleb = seedArtist({ qq_number: '20002', subdomain: 'pleb-site' })
    const asPleb = await app.inject({
      method: 'GET',
      url: '/api/admin/site-info',
      headers: { Authorization: `Bearer ${createSession(pleb.id, pleb.token_version)}` }
    })
    expect(asPleb.statusCode).toBe(403)
    expect(asPleb.json().code).toBe('ADMIN_REQUIRED')

    const basic = await app.inject({
      method: 'PUT',
      url: '/api/admin/site-info',
      headers: { Authorization: `Bearer ${createSession(admin.id, admin.token_version)}` },
      payload: { operatorName: '运营者' }
    })
    expect(basic.statusCode).toBe(401)
    expect(basic.json().code).toBe('STEP_UP_REQUIRED')
  })

  it('TC-SITE-08: PUT 四键 → GET 读回；公开 /api/legal/info 同步下发', async () => {
    const admin = setAdmin()
    const auth = adminToken(admin)
    const put = await app.inject({
      method: 'PUT',
      url: '/api/admin/site-info',
      headers: { Authorization: `Bearer ${auth}` },
      payload: {
        operatorName: '拾绘 · 个人运营',
        contactEmail: 'hi@example.com',
        serverRegion: '美国',
        cloudProvider: 'Hetzner / AS24940'
      }
    })
    expect(put.statusCode).toBe(200)
    expect(put.json()).toEqual({
      operatorName: '拾绘 · 个人运营',
      contactEmail: 'hi@example.com',
      serverRegion: '美国',
      cloudProvider: 'Hetzner / AS24940'
    })

    const adminGet = await app.inject({
      method: 'GET',
      url: '/api/admin/site-info',
      headers: { Authorization: `Bearer ${auth}` }
    })
    expect(adminGet.json()).toEqual(put.json())

    const pub = await app.inject({ method: 'GET', url: '/api/legal/info' })
    expect(pub.json()).toMatchObject({
      agreementVersion: AGREEMENT_VERSION,
      operatorName: '拾绘 · 个人运营',
      contactEmail: 'hi@example.com',
      serverRegion: '美国',
      cloudProvider: 'Hetzner / AS24940'
    })
  })

  it('TC-SITE-09: 邮箱格式非法 → 400 VALIDATION（detail.field=contactEmail）', async () => {
    const admin = setAdmin()
    const res = await app.inject({
      method: 'PUT',
      url: '/api/admin/site-info',
      headers: { Authorization: `Bearer ${adminToken(admin)}` },
      payload: { contactEmail: 'not-an-email' }
    })
    expect(res.statusCode).toBe(400)
    const body = res.json() as { code: string; detail?: { field?: string } }
    expect(body.code).toBe('VALIDATION')
    expect(body.detail?.field).toBe('contactEmail')
  })

  it('TC-SITE-10: 超长（>120）→ 400 VALIDATION（detail.maxLength）', async () => {
    const admin = setAdmin()
    const res = await app.inject({
      method: 'PUT',
      url: '/api/admin/site-info',
      headers: { Authorization: `Bearer ${adminToken(admin)}` },
      payload: { operatorName: '运'.repeat(SITE_INFO_MAX_LENGTH + 1) }
    })
    expect(res.statusCode).toBe(400)
    const body = res.json() as { code: string; detail?: { maxLength?: number } }
    expect(body.code).toBe('VALIDATION')
    expect(body.detail?.maxLength).toBe(SITE_INFO_MAX_LENGTH)
    // 刚好 120 字可通过
    const ok = await app.inject({
      method: 'PUT',
      url: '/api/admin/site-info',
      headers: { Authorization: `Bearer ${adminToken(admin)}` },
      payload: { operatorName: '运'.repeat(SITE_INFO_MAX_LENGTH) }
    })
    expect(ok.statusCode).toBe(200)
  })

  it('TC-SITE-11: 部分字段 PUT 不清空其余键；显式 null 清空', async () => {
    const admin = setAdmin()
    const auth = adminToken(admin)
    await app.inject({
      method: 'PUT',
      url: '/api/admin/site-info',
      headers: { Authorization: `Bearer ${auth}` },
      payload: { operatorName: '运营者', contactEmail: 'a@example.com', serverRegion: '美国', cloudProvider: 'Hetzner' }
    })
    const partial = await app.inject({
      method: 'PUT',
      url: '/api/admin/site-info',
      headers: { Authorization: `Bearer ${auth}` },
      payload: { serverRegion: '德国' }
    })
    expect(partial.json()).toEqual({
      operatorName: '运营者',
      contactEmail: 'a@example.com',
      serverRegion: '德国',
      cloudProvider: 'Hetzner'
    })
    const cleared = await app.inject({
      method: 'PUT',
      url: '/api/admin/site-info',
      headers: { Authorization: `Bearer ${auth}` },
      payload: { cloudProvider: null }
    })
    expect(cleared.json().cloudProvider).toBeNull()
    expect(cleared.json().operatorName).toBe('运营者')
  })

  it('TC-SITE-12: 未知键被静默剥掉（全局 removeAdditional），不能借道写别的配置', async () => {
    const admin = setAdmin()
    const res = await app.inject({
      method: 'PUT',
      url: '/api/admin/site-info',
      headers: { Authorization: `Bearer ${adminToken(admin)}` },
      payload: { operatorName: '运营者', adminQq: '99999' }
    })
    // ajv removeAdditional=true 会剥掉未声明字段而不是报错（工程官附录 A #3 同一行为）；
    // 安全性由「剥掉后 service 只认四个白名单键」保证，此处钉死该事实
    expect(res.statusCode).toBe(200)
    expect(res.json().operatorName).toBe('运营者')
    expect(db.prepare("SELECT value FROM platform_config WHERE key = 'admin_qq'").get()).toEqual({ value: '10001' })
  })

  it('TC-SITE-13: 入库消毒——脚本标签只留纯文本', async () => {
    const admin = setAdmin()
    await app.inject({
      method: 'PUT',
      url: '/api/admin/site-info',
      headers: { Authorization: `Bearer ${adminToken(admin)}` },
      payload: { operatorName: '<script>alert(1)</script>拾绘' }
    })
    expect(getSiteInfo().operatorName).toBe('拾绘')
  })
})
