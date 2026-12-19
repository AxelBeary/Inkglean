// ============================================
// 2026-12-05 后端深度审计修复回归套件（10 项零歧义实锤修复）
// 覆盖：A01-01 + A03-01 / A01-07 / A01-02 / A01-03 / A01-04 /
//       A02-01 / A02-02 / A02-03 / A03-04 / A03-05 / A04-04
// ============================================
import crypto from 'crypto'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import Database from 'better-sqlite3'
import type { FastifyBaseLogger, FastifyInstance } from 'fastify'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { db, cleanDb, seedArtist, seedOrder } from './setup.js'
import { initDatabase } from '../src/db/init.js'
import { purgeOrderTextOn } from '../src/db/order-text-ttl.js'
import { gcDatabaseTtl } from '../src/db/gc-database-ttl.js'
import { buildApp } from '../src/app.js'
import { isAdminQq } from '../src/shared/middleware/auth.js'
import { STEP_UP_REQUIRED } from '../src/shared/middleware/step-up.js'
import { createSession } from '../src/features/auth/auth.service.js'
import { registerDesktopDevice, touchDesktopDevice } from '../src/features/auth/devices.service.js'
import { base32Decode } from '../src/features/auth/totp.js'
import { validateSetupToken } from '../src/features/setup/setup.service.js'
import { seedArtistStages } from '../src/features/artist/workflow.service.js'
import { buildIcs } from '../src/features/artist/calendar-feed.service.js'
import * as orderService from '../src/features/order/order.service.js'
import * as orderWorkflowService from '../src/features/order/order-workflow.service.js'
import { createDiscountCode, validateDiscountCode } from '../src/features/pricing/discount.service.js'

describe('2026-12-05 后端审计修复回归', () => {
  beforeEach(() => {
    cleanDb()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  // ─── 1. A01-01 + A03-01：取消单写 completed_at + 90 天清理参考图/焦点图 + 跨单复用保护 ───

  it('TC-AUD-01 (A03-01): 取消订单写 completed_at；撤销取消时非 done 重置 NULL、done 保留原值', () => {
    const artist = seedArtist({ qq_number: '91001', subdomain: 'aud-cancel' })

    // 路径①：updateOrderStatus 迁入 cancelled → 写入 completed_at
    const o1 = seedOrder(artist.id, { order_no: 'AUD-C1', status: 'wip' })
    expect(orderService.getOrder(o1.id)?.completed_at).toBeNull()
    const cancelled1 = orderService.updateOrderStatus(o1.id, 'cancelled')
    expect(cancelled1.status).toBe('cancelled')
    expect(cancelled1.completed_at).toBeTruthy()

    // 路径②：cancelOrderWithUndo(wip) → 写 completed_at；undoCancelOrder → 重置为 NULL
    const o2 = seedOrder(artist.id, { order_no: 'AUD-C2', status: 'wip' })
    const cancelled2 = orderService.cancelOrderWithUndo(o2.id)
    expect(cancelled2.completed_at).toBeTruthy()
    const restored2 = orderService.undoCancelOrder(o2.id, artist.id)
    expect(restored2.status).toBe('wip')
    expect(restored2.completed_at).toBeNull()

    // 路径③：cancelOrderWithUndo(done) → 保留原 completed_at；undoCancelOrder → 仍保留原 completed_at
    const o3 = seedOrder(artist.id, { order_no: 'AUD-C3', status: 'done' })
    db.prepare("UPDATE orders SET completed_at = '2026-01-01 00:00:00' WHERE id = ?").run(o3.id)
    const cancelled3 = orderService.cancelOrderWithUndo(o3.id)
    expect(cancelled3.completed_at).toBe('2026-01-01 00:00:00')
    const restored3 = orderService.undoCancelOrder(o3.id, artist.id)
    expect(restored3.status).toBe('done')
    expect(restored3.completed_at).toBe('2026-01-01 00:00:00')
  })

  it('TC-AUD-02 (A01-01): initDatabase 真实建库下 90 天清理 order_references/reference_uploads/focus_image_path 并保护跨单复用', () => {
    const mem = new Database(':memory:')
    mem.pragma('foreign_keys = ON')
    try {
      initDatabase(mem)
      mem.prepare(
        "INSERT INTO artists (id, qq_number, name, subdomain) VALUES (701, '91002', '隐私TTL画师', 'aud-ttl')"
      ).run()

      // 到期已交付单（100 天前）：含文本、焦点图、独享参考图 + 与活跃单共享参考图
      const expiredId = Number(mem.prepare(`
        INSERT INTO orders (order_no, artist_id, client_qq, client_name, description, status, completed_at, focus_image_path, focus_image_mode)
        VALUES ('AUD-TTL-OLD', 701, '80001', '客户旧', '旧需求文本', 'delivered', datetime('now', '-100 days'), 'references/701/only-old.png', 'ref')
      `).run().lastInsertRowid)
      mem.prepare("INSERT INTO order_references (order_id, file_path) VALUES (?, 'references/701/only-old.png')").run(expiredId)
      mem.prepare("INSERT INTO order_references (order_id, file_path) VALUES (?, 'references/701/shared.png')").run(expiredId)
      mem.prepare("INSERT INTO reference_uploads (anon_id, file_path, order_id) VALUES (1, 'references/701/only-old.png', ?)").run(expiredId)
      mem.prepare("INSERT INTO reference_uploads (anon_id, file_path, order_id) VALUES (1, 'references/701/shared.png', ?)").run(expiredId)

      // 存量取消单（completed_at IS NULL，但 updated_at 为 120 天前 → COALESCE 兜底命中）
      const legacyCancelId = Number(mem.prepare(`
        INSERT INTO orders (order_no, artist_id, client_qq, client_name, description, status, completed_at, updated_at, focus_image_path, focus_image_mode)
        VALUES ('AUD-TTL-LEGACY-CANCEL', 701, '80002', '客户取消', '取消单需求', 'cancelled', NULL, datetime('now', '-120 days'), 'references/701/cancel-focus.png', 'ref')
      `).run().lastInsertRowid)
      mem.prepare("INSERT INTO order_references (order_id, file_path) VALUES (?, 'references/701/cancel-focus.png')").run(legacyCancelId)

      // 活跃单（wip）复用同一张参考图 references/701/shared.png
      const activeId = Number(mem.prepare(`
        INSERT INTO orders (order_no, artist_id, client_qq, client_name, description, status, focus_image_path, focus_image_mode)
        VALUES ('AUD-TTL-WIP', 701, '80003', '活跃客户', '活跃需求', 'wip', 'references/701/shared.png', 'ref')
      `).run().lastInsertRowid)
      mem.prepare("INSERT INTO order_references (order_id, file_path) VALUES (?, 'references/701/shared.png')").run(activeId)

      // 未超期已交付单（30 天前）
      const recentId = Number(mem.prepare(`
        INSERT INTO orders (order_no, artist_id, client_qq, client_name, description, status, completed_at, focus_image_path, focus_image_mode)
        VALUES ('AUD-TTL-RECENT', 701, '80004', '近期客户', '近期需求', 'delivered', datetime('now', '-30 days'), 'references/701/recent.png', 'ref')
      `).run().lastInsertRowid)
      mem.prepare("INSERT INTO order_references (order_id, file_path) VALUES (?, 'references/701/recent.png')").run(recentId)

      const first = purgeOrderTextOn(mem, 90)
      expect(first.cleared).toBe(2)
      expect(first.referencesDeleted).toBe(3)
      expect(first.referenceUploadsDeleted).toBe(2)

      // 到期单与存量取消单：文本、姓名、焦点图清空且模式重置 off；参考图与登记行清空
      for (const id of [expiredId, legacyCancelId]) {
        const row = mem.prepare(
          'SELECT description, client_name, focus_image_path, focus_image_mode FROM orders WHERE id = ?'
        ).get(id) as { description: string | null; client_name: string | null; focus_image_path: string | null; focus_image_mode: string }
        expect(row).toEqual({ description: null, client_name: null, focus_image_path: null, focus_image_mode: 'off' })
        expect((mem.prepare('SELECT COUNT(*) AS c FROM order_references WHERE order_id = ?').get(id) as { c: number }).c).toBe(0)
        expect((mem.prepare('SELECT COUNT(*) AS c FROM reference_uploads WHERE order_id = ?').get(id) as { c: number }).c).toBe(0)
      }

      // 跨单复用保护：活跃单对 shared.png 的 order_references 与 focus_image_path 完好无损
      const activeRefs = mem.prepare('SELECT file_path FROM order_references WHERE order_id = ?').all(activeId) as Array<{ file_path: string }>
      expect(activeRefs.map(r => r.file_path)).toEqual(['references/701/shared.png'])
      const activeOrder = mem.prepare('SELECT description, focus_image_path FROM orders WHERE id = ?').get(activeId) as { description: string | null; focus_image_path: string | null }
      expect(activeOrder).toEqual({ description: '活跃需求', focus_image_path: 'references/701/shared.png' })

      // 未超期单完好
      expect((mem.prepare('SELECT COUNT(*) AS c FROM order_references WHERE order_id = ?').get(recentId) as { c: number }).c).toBe(1)

      // 幂等：二次运行全部归零
      expect(purgeOrderTextOn(mem, 90)).toEqual({ cleared: 0, referencesDeleted: 0, referenceUploadsDeleted: 0 })
    } finally {
      mem.close()
    }
  })

  it('TC-AUD-03 (A01-07): gcDatabaseTtl 事件流水日志输出 ACTIVITY_ADMIN_TTL_DAYS 而非 ADMIN_ACTIONS_TTL_DAYS', () => {
    const oldAt = Date.now() - 400 * 86_400_000
    db.prepare(
      "INSERT INTO activity_events (at, actor_kind, action) VALUES (?, 'admin', 'admin_transfer')"
    ).run(oldAt)

    const infos: string[] = []
    const mockLog = {
      info: (msg: string) => { infos.push(msg) },
      warn: () => {}
    } as unknown as FastifyBaseLogger

    gcDatabaseTtl(mockLog, {
      events: 180,
      anonTokens: 30,
      referenceUpload: 3,
      previewUpload: 3,
      activityAdmin: 365,
      activityAuth: 180,
      activityOther: 90,
      orderText: 90,
      exposure: 90
    })

    const activityLog = infos.find(line => line.includes('activity_events 删除'))
    expect(activityLog).toBeDefined()
    expect(activityLog).toContain('管理动作 1/365 天')
    expect(activityLog).not.toContain('/1095 天')
  })

  // ─── 2. A01-02：WEB_DIST 存在但缺 index.html → 503 JSON + Cache-Control: no-store ───

  it('TC-AUD-04 (A01-02): WEB_DIST 目录缺 index.html 时 SPA fallback 返回 503 WEB_DIST_INCOMPLETE 且不带 text/html', async () => {
    const emptyWebDist = mkdtempSync(join(tmpdir(), 'web-dist-missing-index-'))
    const prevWebDist = process.env.WEB_DIST
    let app: FastifyInstance | null = null
    try {
      process.env.WEB_DIST = emptyWebDist
      app = await buildApp({ logger: false })
      await app.ready()

      for (const url of ['/dashboard', '/artist/alice']) {
        const res = await app.inject({
          method: 'GET',
          url,
          headers: { accept: 'text/html,application/xhtml+xml' }
        })
        expect(res.statusCode).toBe(503)
        expect(res.headers['cache-control']).toBe('no-store')
        expect(String(res.headers['content-type'])).toContain('application/json')
        expect(res.json()).toEqual({ error: '前端静态资源未完整构建', code: 'WEB_DIST_INCOMPLETE' })
      }
    } finally {
      if (app) await app.close()
      if (prevWebDist === undefined) delete process.env.WEB_DIST
      else process.env.WEB_DIST = prevWebDist
      rmSync(emptyWebDist, { recursive: true, force: true })
    }
  })

  // ─── 3. A01-03：管理员空串越权边界 ───

  it('TC-AUD-05 (A01-03): admin_qq 为空/空白时 isAdminQq 恒 false，且空 QQ 画师不可通过 requireAdmin 或拿到 isAdmin=true', async () => {
    db.prepare("UPDATE platform_config SET value = '' WHERE key = 'admin_qq'").run()
    expect(isAdminQq('')).toBe(false)
    expect(isAdminQq('   ')).toBe(false)
    expect(isAdminQq(null)).toBe(false)
    expect(isAdminQq(undefined)).toBe(false)
    expect(isAdminQq('10001')).toBe(false)

    db.prepare("UPDATE platform_config SET value = '   ' WHERE key = 'admin_qq'").run()
    expect(isAdminQq('   ')).toBe(false)

    // 真实路由核验：库中即使存在 qq_number='' 的异常行，在 admin_qq='' 时也不得越权
    db.prepare("UPDATE platform_config SET value = '' WHERE key = 'admin_qq'").run()
    const emptyQqArtist = seedArtist({ qq_number: '', subdomain: 'aud-empty-qq' })
    const token = createSession(emptyQqArtist.id, emptyQqArtist.token_version, {
      authLevel: 'admin_verified',
      adminVerifiedAt: new Date().toISOString()
    })
    const app = await buildApp({ logger: false })
    try {
      await app.ready()
      const meRes = await app.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: { Authorization: `Bearer ${token}` }
      })
      expect(meRes.statusCode).toBe(200)
      expect(meRes.json().isAdmin).toBe(false)

      const adminRes = await app.inject({
        method: 'GET',
        url: '/api/admin/artists',
        headers: { Authorization: `Bearer ${token}` }
      })
      expect(adminRes.statusCode).toBe(403)
      expect(adminRes.json().code).toBe('ADMIN_REQUIRED')
    } finally {
      await app.close()
    }

    // 正常配置下精确匹配（兼容前后空白）
    db.prepare("UPDATE platform_config SET value = '10001' WHERE key = 'admin_qq'").run()
    expect(isAdminQq('10001')).toBe(true)
    expect(isAdminQq(' 10001 ')).toBe(true)
    expect(isAdminQq('10002')).toBe(false)
    expect(isAdminQq('')).toBe(false)
  })

  // ─── 4. A01-04：Step-Up 时钟回拨/未来时间戳绕过 ───

  it('TC-AUD-06 (A01-04): step-up 拒绝超前 >5s 的未来时间戳（ISO 与 number 均拦截），容忍 ≤5s 漂移并兼容 number', async () => {
    db.prepare("UPDATE platform_config SET value = '91006' WHERE key = 'admin_qq'").run()
    const admin = seedArtist({ qq_number: '91006', subdomain: 'aud-stepup' })
    const app = await buildApp({ logger: false })
    try {
      await app.ready()

      const futureIsoToken = createSession(admin.id, admin.token_version, {
        authLevel: 'admin_verified',
        adminVerifiedAt: new Date(Date.now() + 60_000).toISOString()
      })
      const r1 = await app.inject({
        method: 'GET',
        url: '/api/admin/stepup-status',
        headers: { Authorization: `Bearer ${futureIsoToken}` }
      })
      expect(r1.statusCode).toBe(401)
      expect(r1.json().code).toBe(STEP_UP_REQUIRED)

      const futureNumToken = createSession(admin.id, admin.token_version, {
        authLevel: 'admin_verified',
        adminVerifiedAt: (Date.now() + 60_000) as unknown as string
      })
      const r2 = await app.inject({
        method: 'GET',
        url: '/api/admin/stepup-status',
        headers: { Authorization: `Bearer ${futureNumToken}` }
      })
      expect(r2.statusCode).toBe(401)
      expect(r2.json().code).toBe(STEP_UP_REQUIRED)

      // 容忍 ≤5s 轻微时钟超前（3s）
      const slightSkewToken = createSession(admin.id, admin.token_version, {
        authLevel: 'admin_verified',
        adminVerifiedAt: new Date(Date.now() + 3_000).toISOString()
      })
      const r3 = await app.inject({
        method: 'GET',
        url: '/api/admin/stepup-status',
        headers: { Authorization: `Bearer ${slightSkewToken}` }
      })
      expect(r3.statusCode).toBe(200)

      // 兼容既有测试传 Date.now() 数值类型
      const numericNowToken = createSession(admin.id, admin.token_version, {
        authLevel: 'admin_verified',
        adminVerifiedAt: Date.now() as unknown as string
      })
      const r4 = await app.inject({
        method: 'GET',
        url: '/api/admin/stepup-status',
        headers: { Authorization: `Bearer ${numericNowToken}` }
      })
      expect(r4.statusCode).toBe(200)
    } finally {
      await app.close()
    }
  })

  // ─── 5. A02-01：桌面设备重登清除 touchCache ───

  it('TC-AUD-07 (A02-01): registerDesktopDevice 同设备重登清除旧 touchCache，后续 touch 不再按旧过期时间误触发改账', () => {
    const DAY_MS = 24 * 60 * 60 * 1000
    const t0 = new Date('2026-06-01T12:00:00Z').getTime()
    vi.useFakeTimers({ now: t0, toFake: ['Date'] })

    const artist = seedArtist({ qq_number: '91007', subdomain: 'aud-desktop' })
    const uuid = 'aaaa1111-2222-3333-4444-555566667777'

    // 首次登录并模拟账目距过期 8 天（尚未进 7 天顺延窗），touch 后把旧 expiresAt 写入 touchCache
    const first = registerDesktopDevice(artist.id, uuid, '画图机', '1.1.1.1')
    db.prepare('UPDATE desktop_devices SET expires_at = ?, last_active_at = ? WHERE id = ?')
      .run(new Date(t0 + 8 * DAY_MS).toISOString(), new Date(t0).toISOString(), first.id)
    touchDesktopDevice(artist.id, first.id)

    // 2 天后重登：库中 expires_at 刷新为 t1 + 90d；若未清旧缓存，旧缓存中 expiresAt - t1 = 6d < 7d
    const t1 = t0 + 2 * DAY_MS
    vi.setSystemTime(t1)
    const relogged = registerDesktopDevice(artist.id, uuid, '画图机', '2.2.2.2')
    expect(relogged.id).toBe(first.id)

    // 重登 5 秒后发起 touch：若缓存已清，读取新鲜 90 天账目且未满 1h 节流窗，不应覆写 DB
    vi.setSystemTime(t1 + 5_000)
    touchDesktopDevice(artist.id, relogged.id)
    const after = db.prepare('SELECT expires_at, last_active_at FROM desktop_devices WHERE id = ?')
      .get(relogged.id) as { expires_at: string; last_active_at: string }
    expect(after.expires_at).toBe(relogged.expires_at)
    expect(after.last_active_at).toBe(relogged.last_active_at)
  })

  // ─── 6. A02-02：validateSetupToken 恒时比较与 fail-closed ───

  it('TC-AUD-08 (A02-02): validateSetupToken 使用定长哈希恒时比较，且异常时 fail-closed 返回 false', () => {
    const prev = process.env.SETUP_TOKEN
    try {
      process.env.SETUP_TOKEN = 'setup-secret-20261205'
      expect(validateSetupToken('setup-secret-20261205')).toBe(true)
      expect(validateSetupToken('short')).toBe(false)
      expect(validateSetupToken('setup-secret-20261205-longer')).toBe(false)
      expect(validateSetupToken('setup-secret-20261206')).toBe(false)
      expect(validateSetupToken(undefined)).toBe(false)
      expect(validateSetupToken('')).toBe(false)

      // 模拟底层比较异常：即便口令完全相等也必须 fail-closed 返回 false
      vi.spyOn(crypto, 'timingSafeEqual').mockImplementationOnce(() => {
        throw new Error('simulated crypto failure')
      })
      expect(validateSetupToken('setup-secret-20261205')).toBe(false)
    } finally {
      if (prev === undefined) delete process.env.SETUP_TOKEN
      else process.env.SETUP_TOKEN = prev
    }
  })

  // ─── 7. A02-03：base32Decode 填充校验 ───

  it('TC-AUD-09 (A02-03): base32Decode 拒绝 padding 后夹杂非 = 字符与纯 padding 空字节结果', () => {
    // 合法尾随 padding 仍可解码
    expect(base32Decode('MZXW6===')?.toString('ascii')).toBe('foo')
    // padding 后出现数据或非法字符一律拒绝
    expect(base32Decode('MZXW6=AA')).toBeNull()
    expect(base32Decode('MZXW6=!')).toBeNull()
    expect(base32Decode('=MZXW6')).toBeNull()
    // 全 padding / 不足 1 字节返回 null
    expect(base32Decode('====')).toBeNull()
    expect(base32Decode('=')).toBeNull()
    expect(base32Decode('A')).toBeNull()
  })

  // ─── 8. A03-04：done 订单关跟踪后重开被拒 ───

  it('TC-AUD-10 (A03-04): done 订单关闭跟踪后调用 enableTracking 被拒绝（INVALID_TRANSITION）', () => {
    const artist = seedArtist({ qq_number: '91010', subdomain: 'aud-done-track' })
    seedArtistStages(artist.id)
    const stages = db.prepare(
      'SELECT id FROM artist_workflow_stages WHERE artist_id = ? ORDER BY sort_order ASC'
    ).all(artist.id) as Array<{ id: number }>

    const order = orderService.createOrder({ artistId: artist.id, clientQq: '70010' })
    for (let i = 1; i < stages.length; i++) {
      orderWorkflowService.advanceStage(order.id, stages[i].id)
    }
    expect(orderService.getOrder(order.id)?.status).toBe('done')

    // 关闭跟踪 → current_stage_id=null
    const untracked = orderWorkflowService.advanceStage(order.id, null)
    expect(untracked.current_stage_id).toBeNull()

    // done 状态下重开跟踪必须被拒绝，且不改写 current_stage_id
    expect(() => orderWorkflowService.enableTracking(order.id)).toThrow('INVALID_TRANSITION')
    expect(orderService.getOrder(order.id)?.current_stage_id).toBeNull()
  })

  // ─── 9. A03-05：discount.service 读路径非法日历日 fail-closed ───

  it('TC-AUD-11 (A03-05): discount 读路径拒绝非法日历日（纯日期与带时间戳）不静默进位，同时保留本地 23:59:59.999 语义', () => {
    const artist = seedArtist({ qq_number: '91011', subdomain: 'aud-discount' })
    db.prepare('UPDATE artists SET discount_enabled = 1 WHERE id = ?').run(artist.id)

    // 固定时钟在 2026-02-15 本地正午：若 '2026-02-31' 静默进位到 2026-03-03，会误判有效
    vi.useFakeTimers({ now: new Date(2026, 1, 15, 12, 0, 0).getTime(), toFake: ['Date'] })

    const dirtyRows: Array<[string, string]> = [
      ['BADFEB31', '2026-02-31'],
      ['BADFEB29', '2026-02-29'],
      ['BADTSUTC', '2026-02-31T23:59:59Z'],
      ['BADTSSQL', '2026-02-31 12:00:00']
    ]
    for (const [code, rawExpiry] of dirtyRows) {
      db.prepare(`
        INSERT INTO discount_codes (artist_id, code, discount_type, discount_value, expires_at, enabled)
        VALUES (?, ?, 'percent', 10, ?, 1)
      `).run(artist.id, code, rawExpiry)
      expect(() => validateDiscountCode(artist.id, code)).toThrow('DISCOUNT_CODE_EXPIRED')
    }

    // 合法纯日期保留本地当天 23:59:59.999 语义（含合法闰日 2028-02-29）
    createDiscountCode(artist.id, { code: 'VALIDTODAY', discountType: 'percent', discountValue: 10, expiresAt: '2026-02-15' })
    createDiscountCode(artist.id, { code: 'VALIDLEAP', discountType: 'percent', discountValue: 10, expiresAt: '2028-02-29' })
    expect(validateDiscountCode(artist.id, 'VALIDLEAP').code).toBe('VALIDLEAP')

    vi.setSystemTime(new Date(2026, 1, 15, 23, 59, 0).getTime())
    expect(validateDiscountCode(artist.id, 'VALIDTODAY').code).toBe('VALIDTODAY')

    vi.setSystemTime(new Date(2026, 1, 16, 0, 1, 0).getTime())
    expect(() => validateDiscountCode(artist.id, 'VALIDTODAY')).toThrow('DISCOUNT_CODE_EXPIRED')
  })

  // ─── 10. A04-04：ICS 截稿日 UTC+8 提前 1 天真 Bug ───

  it('TC-AUD-12 (A04-04): 经 updateDeadline 落库的 SQLite UTC 截稿日在 ICS 中按订单日历日输出（不再提前 1 天）', () => {
    const artist = seedArtist({ qq_number: '91012', subdomain: 'aud-ics', name: '日历画师' })

    // 场景①：有 start_date 且截稿日与开工日同为本地 2026-09-01（UTC 存为 '2026-08-31 16:00:00'）
    const o1 = seedOrder(artist.id, { order_no: 'AUD-ICS-1', status: 'wip', client_name: '甲' })
    orderService.updateDeadline(o1.id, '2026-09-01T00:00:00+08:00', undefined, { orderTimezone: 'Asia/Shanghai' })
    orderService.updateStartDate(o1.id, '2026-09-01')
    expect(orderService.getOrder(o1.id)?.deadline).toBe('2026-08-31 16:00:00')

    // 场景②：仅截稿日 2026-09-10 00:00+08:00（UTC 存为 '2026-09-09 16:00:00'）
    const o2 = seedOrder(artist.id, { order_no: 'AUD-ICS-2', status: 'wip', client_name: '乙' })
    orderService.updateDeadline(o2.id, '2026-09-10T00:00:00+08:00', undefined, { orderTimezone: 'Asia/Shanghai' })
    expect(orderService.getOrder(o2.id)?.deadline).toBe('2026-09-09 16:00:00')

    // 场景③：存量纯日期 '2026-09-20' 原样兼容
    const o3 = seedOrder(artist.id, { order_no: 'AUD-ICS-3', status: 'wip', client_name: '丙' })
    db.prepare("UPDATE orders SET deadline = '2026-09-20', order_timezone = 'Asia/Shanghai' WHERE id = ?").run(o3.id)

    const ics = buildIcs({
      id: artist.id,
      name: artist.name,
      calendar_feed_enabled: 1,
      calendar_feed_token: 'test-token'
    })

    // 场景①：hasStart 命中，DTSTART=20260901, DTEND=20260902, DESCRIPTION 含 2026-09-01
    expect(ics).toContain('DTSTART;VALUE=DATE:20260901\r\nDTEND;VALUE=DATE:20260902')
    expect(ics).toContain('SUMMARY:甲｜AUD-ICS-1')
    expect(ics).toContain('截稿 2026-09-01')

    // 场景②：单日截稿提醒，DTSTART=20260910, DTEND=20260911, DESCRIPTION 含 2026-09-10
    expect(ics).toContain('DTSTART;VALUE=DATE:20260910\r\nDTEND;VALUE=DATE:20260911')
    expect(ics).toContain('SUMMARY:截稿｜乙｜AUD-ICS-2')
    expect(ics).toContain('截稿 2026-09-10')

    // 场景③：纯日期兼容
    expect(ics).toContain('DTSTART;VALUE=DATE:20260920\r\nDTEND;VALUE=DATE:20260921')
  })
})
