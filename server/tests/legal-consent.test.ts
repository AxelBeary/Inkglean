import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import { db, cleanDb, seedArtist, CONSENT_FIELDS } from './setup.js'
import { buildApp } from '../src/app.js'
import { createSession } from '../src/features/auth/auth.service.js'
import { AGREEMENT_VERSION } from '../src/shared/legal-versions.js'
import { migration as v87 } from '../src/db/migrations/v87-legal-consent.js'
import { schema } from '../src/db/init.js'
import type { FastifyInstance } from 'fastify'

/**
 * 合规整改（legal-audit-20261128 · v87）：同意记录
 *
 * 锁四件事：
 * 1. 8 列的形状（orders/artists 各 4 列，全 TEXT NULL、无默认）与 orders 四列不进 schema.ts；
 * 2. 语义校验：严格 boolean（不吃 coerceTypes）、版本漂移 409、语种白名单；
 * 3. 落库：四列与订单同一条 INSERT，时间由服务端 CURRENT_TIMESTAMP 写、客户端时间不收；
 * 4. 幂等指纹含同意字段（同 key 换同意声明 → 409），代录单四列留 NULL。
 */

const CONSENT_COLUMNS = ['agreement_version', 'agreed_at', 'cross_border_agreed_at', 'consent_locale'] as const

interface ColumnRow {
  name: string
  type: string
  notnull: number
  dflt_value: string | null
}

function columnInfo(target: Database.Database, table: string): ColumnRow[] {
  return target.prepare(`PRAGMA table_info(${table})`).all() as ColumnRow[]
}

describe('v87 迁移：同意八列', () => {
  it('TC-V85-01: orders / artists 各有 4 列，全 TEXT、可空、无默认', () => {
    for (const table of ['orders', 'artists']) {
      const cols = columnInfo(db, table)
      for (const name of CONSENT_COLUMNS) {
        const col = cols.find(c => c.name === name)
        expect(col, `${table}.${name} 应存在`).toBeTruthy()
        expect(col!.type).toBe('TEXT')
        expect(col!.notnull, `${table}.${name} 不得 NOT NULL`).toBe(0)
        expect(col!.dflt_value, `${table}.${name} 不得有默认值（回填假事实）`).toBeNull()
      }
    }
  })

  it('TC-V85-02: orders 四列故意不写进 schema.ts（v50 重建雷），artists 四列在 schema 里', () => {
    const ordersStart = schema.indexOf('CREATE TABLE IF NOT EXISTS orders (')
    const ordersEnd = schema.indexOf('CREATE TABLE IF NOT EXISTS idempotency_keys')
    expect(ordersStart).toBeGreaterThan(0)
    expect(ordersEnd).toBeGreaterThan(ordersStart)
    const ordersBlock = schema.slice(ordersStart, ordersEnd)
    for (const name of CONSENT_COLUMNS) {
      expect(ordersBlock, `orders 建表语句不得声明 ${name}（否则 v50 重建报 no column named）`).not.toContain(name)
    }
    // artists 必须声明（v38 动态列重建不会踩 v50 的坑）
    const artistsBlock = schema.slice(schema.indexOf('CREATE TABLE IF NOT EXISTS artists ('), schema.indexOf('CREATE TABLE IF NOT EXISTS totp_used_codes'))
    for (const name of CONSENT_COLUMNS) {
      expect(artistsBlock, `artists 建表语句应声明 ${name}`).toContain(name)
    }
  })

  it('TC-V85-03: 迁移可重复执行（PRAGMA 守卫幂等，不会 duplicate column）', () => {
    const fresh = new Database(':memory:')
    try {
      fresh.exec(`
        CREATE TABLE orders (id INTEGER PRIMARY KEY AUTOINCREMENT, order_no TEXT);
        CREATE TABLE artists (id INTEGER PRIMARY KEY AUTOINCREMENT, qq_number TEXT NOT NULL);
      `)
      expect(() => v87.up(fresh)).not.toThrow()
      expect(() => v87.up(fresh)).not.toThrow()
      for (const table of ['orders', 'artists']) {
        const names = columnInfo(fresh, table).map(c => c.name)
        for (const name of CONSENT_COLUMNS) expect(names).toContain(name)
      }
    } finally {
      fresh.close()
    }
  })

  it('TC-V85-04: 存量订单/画师四列为 NULL（不回填「同意」）', () => {
    cleanDb()
    const artist = seedArtist({ qq_number: '66001', subdomain: 'legacy-v84' })
    // 直接用老版列清单插入 = 模拟 v84 存量行（新列不写 → 必须为 NULL）
    db.prepare("INSERT INTO orders (order_no, artist_id, client_qq, priority, status, source, queue_position, queue_zone) VALUES ('LEGACY-001', ?, '1', 'medium', 'pending', 'self', 1, 'formal')")
      .run(artist.id)
    const orderRow = db.prepare("SELECT * FROM orders WHERE order_no = 'LEGACY-001'").get() as Record<string, unknown>
    const artistRow = db.prepare('SELECT * FROM artists WHERE id = ?').get(artist.id) as Record<string, unknown>
    for (const name of CONSENT_COLUMNS) {
      expect(orderRow[name], `存量订单 ${name} 应为 NULL`).toBeNull()
      expect(artistRow[name], `存量画师 ${name} 应为 NULL`).toBeNull()
    }
  })
})

describe('POST /api/orders 同意校验与落库', () => {
  let app: FastifyInstance
  let ipCounter = 0

  function uniqueIp(): string {
    ipCounter += 1
    return `172.31.${ipCounter}.${ipCounter * 2}`
  }

  beforeEach(async () => {
    cleanDb()
    app = await buildApp({ logger: false })
    await app.ready()
  })

  afterEach(async () => {
    await app.close()
  })

  function createOrder(payload: Record<string, unknown>, headers: Record<string, string> = {}) {
    return app.inject({
      method: 'POST',
      url: '/api/orders',
      remoteAddress: uniqueIp(),
      headers,
      payload: { subdomain: 'consent-a', clientQq: '88001', agreeRules: true, ...payload }
    })
  }

  it('TC-CONSENT-01: 缺 agreementVersionDisplayed（老标签页）→ 409 LEGAL_UPDATED', async () => {
    seedArtist({ qq_number: '66010', subdomain: 'consent-a' })
    const res = await createOrder({ crossBorderAgreed: true, consentLocale: 'zh-CN' })
    expect(res.statusCode).toBe(409)
    expect(res.json().code).toBe('LEGAL_UPDATED')
    expect(db.prepare('SELECT COUNT(*) AS c FROM orders').get()).toEqual({ c: 0 })
  })

  it('TC-CONSENT-02: 版本漂移（展示旧版本）→ 409 LEGAL_UPDATED，不落库', async () => {
    seedArtist({ qq_number: '66011', subdomain: 'consent-a' })
    const res = await createOrder({ ...CONSENT_FIELDS, agreementVersionDisplayed: '2025-01-01' })
    expect(res.statusCode).toBe(409)
    expect(res.json().code).toBe('LEGAL_UPDATED')
    expect(db.prepare('SELECT COUNT(*) AS c FROM orders').get()).toEqual({ c: 0 })
  })

  it('TC-CONSENT-03: crossBorderAgreed=false → 400 CROSS_BORDER_NOT_AGREED', async () => {
    seedArtist({ qq_number: '66012', subdomain: 'consent-a' })
    const res = await createOrder({ ...CONSENT_FIELDS, crossBorderAgreed: false })
    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('CROSS_BORDER_NOT_AGREED')
  })

  it('TC-CONSENT-04: 严格 boolean——字符串 "true" / 数字 1 不被 coerceTypes 放过', async () => {
    seedArtist({ qq_number: '66013', subdomain: 'consent-a' })
    const asString = await createOrder({ ...CONSENT_FIELDS, crossBorderAgreed: 'true' })
    expect(asString.statusCode).toBe(400)
    expect(asString.json().code).toBe('CROSS_BORDER_NOT_AGREED')
    const asNumber = await createOrder({ ...CONSENT_FIELDS, crossBorderAgreed: 1 })
    expect(asNumber.statusCode).toBe(400)
    expect(asNumber.json().code).toBe('CROSS_BORDER_NOT_AGREED')
    expect(db.prepare('SELECT COUNT(*) AS c FROM orders').get()).toEqual({ c: 0 })
  })

  it('TC-CONSENT-05: consentLocale 缺失/非白名单 → 400 VALIDATION（field=consentLocale）', async () => {
    seedArtist({ qq_number: '66014', subdomain: 'consent-a' })
    // 只缺 consentLocale（termsAgreed 必须带上，否则会先撞 TERMS_NOT_AGREED，
    // 测不到本用例要验的 locale 校验）
    const withoutLocale = {
      agreementVersionDisplayed: CONSENT_FIELDS.agreementVersionDisplayed,
      termsAgreed: CONSENT_FIELDS.termsAgreed,
      crossBorderAgreed: CONSENT_FIELDS.crossBorderAgreed
    }
    const missing = await createOrder(withoutLocale)
    expect(missing.statusCode).toBe(400)
    const missingBody = missing.json() as { code: string; detail?: { field?: string } }
    expect(missingBody.code).toBe('VALIDATION')
    expect(missingBody.detail?.field).toBe('consentLocale')

    const bad = await createOrder({ ...CONSENT_FIELDS, consentLocale: 'fr' })
    expect(bad.statusCode).toBe(400)
    expect(bad.json().code).toBe('VALIDATION')
  })

  it('TC-CONSENT-06: 成功下单——四列与订单同一条 INSERT，时间由 CURRENT_TIMESTAMP 写', async () => {
    seedArtist({ qq_number: '66015', subdomain: 'consent-a' })
    const res = await createOrder({ ...CONSENT_FIELDS, consentLocale: 'en' })
    expect(res.statusCode).toBe(200)
    const row = db.prepare('SELECT * FROM orders WHERE order_no = ?').get(res.json().orderNo) as Record<string, unknown>
    expect(row.agreement_version).toBe(AGREEMENT_VERSION)
    expect(row.consent_locale).toBe('en')
    expect(row.source).toBe('self')
    const tsPattern = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/
    expect(row.agreed_at).toMatch(tsPattern)
    expect(row.cross_border_agreed_at).toMatch(tsPattern)
    // 同一语句两次 CURRENT_TIMESTAMP 取值相同
    expect(row.cross_border_agreed_at).toBe(row.agreed_at)
    // 与既有 DATETIME 列同格式：可直接字符串比较（不是 ISO 的 'T' 分隔）
    expect(String(row.agreed_at)).not.toContain('T')
  })

  it('TC-CONSENT-07: 客户端时间一律不收——伪造 agreedAt 被剥掉，落库仍是服务端时钟', async () => {
    seedArtist({ qq_number: '66016', subdomain: 'consent-a' })
    const res = await createOrder({
      ...CONSENT_FIELDS,
      // 三个典型伪造名：服务端 schema 不声明 → removeAdditional 静默剥掉
      agreedAt: '2000-01-01 00:00:00',
      crossBorderAgreedAt: '2000-01-01 00:00:00',
      consentAt: '2000-01-01 00:00:00'
    })
    expect(res.statusCode).toBe(200)
    const row = db.prepare('SELECT * FROM orders WHERE order_no = ?').get(res.json().orderNo) as Record<string, unknown>
    expect(String(row.agreed_at).startsWith('2000-01-01')).toBe(false)
    expect(row.agreed_at).toBe(row.cross_border_agreed_at)
  })

  it('TC-CONSENT-08: 幂等指纹含同意字段——同 key 换 consentLocale → 409 IDEMPOTENCY_CONFLICT', async () => {
    seedArtist({ qq_number: '66017', subdomain: 'consent-a' })
    const headers = { 'idempotency-key': 'consent-key-locale' }
    const first = await createOrder({ ...CONSENT_FIELDS, consentLocale: 'zh-CN' }, headers)
    expect(first.statusCode).toBe(200)
    const second = await createOrder({ ...CONSENT_FIELDS, consentLocale: 'en' }, headers)
    expect(second.statusCode).toBe(409)
    expect(second.json().code).toBe('IDEMPOTENCY_CONFLICT')
    // 冲突不新建单
    expect(db.prepare('SELECT COUNT(*) AS c FROM orders').get()).toEqual({ c: 1 })
  })

  it('TC-CONSENT-09: 同意校验在幂等之前——命中缓存同 key 重放也绕不过语义校验', async () => {
    seedArtist({ qq_number: '66018', subdomain: 'consent-a' })
    const headers = { 'idempotency-key': 'consent-key-bypass' }
    const first = await createOrder(CONSENT_FIELDS, headers)
    expect(first.statusCode).toBe(200)
    // 同 key + 未同意：若校验写在 exec 里会被回放跳过；实际必须先 400
    const second = await createOrder({ ...CONSENT_FIELDS, crossBorderAgreed: false }, headers)
    expect(second.statusCode).toBe(400)
    expect(second.json().code).toBe('CROSS_BORDER_NOT_AGREED')
    // 也不返回首次的订单号/令牌
    expect(second.json().orderNo).toBeUndefined()
  })

  it('TC-CONSENT-10: hidden 画师仍统一 404（同意字段不改变存在性语义）', async () => {
    seedArtist({ qq_number: '66019', subdomain: 'consent-a', status: 'hidden' })
    const res = await createOrder({ ...CONSENT_FIELDS })
    expect(res.statusCode).toBe(404)
    expect(res.json().code).toBe('ARTIST_NOT_FOUND')
  })

  it('TC-CONSENT-11: 画师代录单（source=manual）四列留 NULL——平台不代签', async () => {
    const artist = seedArtist({ qq_number: '66020', subdomain: 'consent-manual' })
    const res = await app.inject({
      method: 'POST',
      url: '/api/artist/orders/manual',
      headers: { Authorization: `Bearer ${createSession(artist.id, artist.token_version)}` },
      payload: { clientQq: '88002', description: '画师代录' }
    })
    expect(res.statusCode).toBe(200)
    // 代录响应体是订单 DTO（不是自助下单的 orderNo 包装），按最新一行取
    const row = db.prepare('SELECT * FROM orders ORDER BY id DESC LIMIT 1').get() as Record<string, unknown>
    expect(row.source).toBe('manual')
    for (const name of CONSENT_COLUMNS) expect(row[name]).toBeNull()
  })
})

describe('POST /api/invite/register 同意落库', () => {
  let app: FastifyInstance
  let ipCounter = 0
  let qqSeq = 70000

  function uniqueIp(): string {
    ipCounter += 1
    return `172.30.${ipCounter}.${ipCounter * 3}`
  }

  beforeEach(async () => {
    cleanDb()
    db.prepare("UPDATE platform_config SET value = 'invite' WHERE key = 'onboarding_mode'").run()
    app = await buildApp({ logger: false })
    await app.ready()
  })

  afterEach(async () => {
    await app.close()
  })

  async function newCode(): Promise<string> {
    // 懒加载，避免与本文件其它 describe 的 import 顺序耦合
    const { generateInviteCodes } = await import('../src/features/invite/invite.service.js')
    const [code] = generateInviteCodes(1, 3, 1)
    return code.code
  }

  function register(payload: Record<string, unknown>) {
    return app.inject({
      method: 'POST',
      url: '/api/invite/register',
      remoteAddress: uniqueIp(),
      payload
    })
  }

  it('TC-CONSENT-12: 入驻成功——artists 四列写入，时间格式与 CURRENT_TIMESTAMP 一致', async () => {
    const code = await newCode()
    qqSeq += 1
    const res = await register({ ...CONSENT_FIELDS, consentLocale: 'en', code, qqNumber: String(qqSeq), name: '入驻画师', subdomain: 'consentreg' })
    expect(res.statusCode).toBe(201)
    const row = db.prepare('SELECT * FROM artists WHERE qq_number = ?').get(String(qqSeq)) as Record<string, unknown>
    expect(row.agreement_version).toBe(AGREEMENT_VERSION)
    expect(row.consent_locale).toBe('en')
    expect(row.agreed_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
    expect(row.cross_border_agreed_at).toBe(row.agreed_at)
  })

  it('TC-CONSENT-13: 未同意出境 → 400 CROSS_BORDER_NOT_AGREED，且不建号不消费邀请码', async () => {
    const code = await newCode()
    qqSeq += 1
    const res = await register({ ...CONSENT_FIELDS, crossBorderAgreed: false, code, qqNumber: String(qqSeq), name: '未同意', subdomain: 'notagree' })
    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('CROSS_BORDER_NOT_AGREED')
    expect(db.prepare('SELECT COUNT(*) AS c FROM artists WHERE qq_number = ?').get(String(qqSeq))).toEqual({ c: 0 })
    expect(db.prepare('SELECT status FROM invite_codes WHERE code = ?').get(code)).toEqual({ status: 'unused' })
  })

  it('TC-CONSENT-14: 版本漂移 → 409 LEGAL_UPDATED（先于建号）', async () => {
    const code = await newCode()
    qqSeq += 1
    const res = await register({ ...CONSENT_FIELDS, agreementVersionDisplayed: '2024-06-01', code, qqNumber: String(qqSeq), name: '旧版', subdomain: 'stalereg' })
    expect(res.statusCode).toBe(409)
    expect(res.json().code).toBe('LEGAL_UPDATED')
    expect(db.prepare('SELECT COUNT(*) AS c FROM artists WHERE qq_number = ?').get(String(qqSeq))).toEqual({ c: 0 })
  })
})
