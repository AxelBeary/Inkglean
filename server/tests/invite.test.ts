import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { db, cleanDb, seedArtist, CONSENT_FIELDS, CONSENT_RECORD } from './setup.js'
import type { ArtistRow } from './setup.js'
import { initDatabase } from '../src/db/init.js'
import { buildApp } from '../src/app.js'
import {
  generateInviteCodes,
  listInviteCodes,
  revokeInviteCode,
  validateInviteCode,
  registerWithInvite,
  isInviteOnboardingEnabled
} from '../src/features/invite/invite.service.js'
import { createSession } from '../src/features/auth/auth.service.js'
import { computeTotp } from '../src/features/auth/totp.js'
import { resetRateLimitBuckets } from '../src/shared/middleware/rate-limit.js'

/** invite_codes 表回读行（测试内局部定义） */
interface InviteCodeRowLite {
  id: number
  code: string
  status: string
  expires_at: string | null
  used_by_artist_id: number | null
  used_at: string | null
  max_uses: number
  use_count: number
}

/** 从 otpauth URI 提取 TOTP secret（?secret=XXX&） */
function secretFromUri(uri: string) {
  const m = uri.match(/[?&]secret=([A-Z2-7]+)/)
  if (!m) throw new Error('otpauthUri 缺少 secret')
  return m[1]
}

/** 设置管理员：写 platform_config + 返回管理员画师行 */
function setAdmin(qqNumber = '10001') {
  db.prepare("UPDATE platform_config SET value = ? WHERE key = 'admin_qq'").run(qqNumber)
  return seedArtist({ qq_number: qqNumber, subdomain: 'admin-1' })
}

/** 管理员 token（d2-3 加固后邀请码管理端点受 step-up 入口闸：需 admin_verified 级会话；非管理员仍由 requireAdmin 403 拦截） */
function adminToken(artist: ArtistRow) {
  return createSession(artist.id, artist.token_version, { authLevel: 'admin_verified', adminVerifiedAt: Date.now() as unknown as string })
}

/**
 * 邀请流程自产的「空壳」：先经 registerWithInvite 建号（写入 invite_code_uses，坐实邀请来源），
 * 再把 TOTP 密钥/验证态置回「从未生成」（模拟受邀入驻后被管理员 reset、待重新推倒重来）。
 * ab263dd1 方案 C 后，这类带 invite_code_uses 的空壳同样禁止被新邀请码覆盖
 * （统一走管理员找回/重置），本 helper 用于构造「QQ 已占用」场景的回归。
 */
function seedInviteShell(qqNumber: string, subdomain: string, name: string): ArtistRow {
  const [c] = generateInviteCodes(1, 3, 1)
  registerWithInvite({ code: c.code, qqNumber, name, subdomain, consent: CONSENT_RECORD })
  const row = db.prepare('SELECT * FROM artists WHERE qq_number = ?').get(qqNumber) as ArtistRow
  db.prepare('UPDATE artists SET totp_secret = NULL, totp_verified = 0 WHERE id = ?').run(row.id)
  return db.prepare('SELECT * FROM artists WHERE id = ?').get(row.id) as ArtistRow
}

describe('REQ-039 邀请码注册（invite）', () => {
  let app: FastifyInstance

  beforeEach(async () => {
    // cleanDb 已含 invite_code_uses / invite_codes 清理（v71 起纳入共享清单，先子后父）
    cleanDb()
    // 会话门禁批：空壳覆盖系列用例会密集调用 register，限流桶是进程级内存，须重置避免波及后续用例（429）
    resetRateLimitBuckets()
    initDatabase(db)
    // 默认入驻模式为 invite（migrate.ts 默认值）；个别用例手动切换
    db.prepare("UPDATE platform_config SET value = 'invite' WHERE key = 'onboarding_mode'").run()
    app = await buildApp({ logger: false })
    await app.ready()
  })

  afterEach(async () => {
    await app.close()
  })

  // ─── 批量生成 ───

  it('TC-INV-01: 批量生成 N 个 8 位码，去易混淆字符', () => {
    const rows = generateInviteCodes(5, 3, 1)
    expect(rows).toHaveLength(5)
    for (const r of rows) {
      expect(r.code).toMatch(/^[A-Z2-9]{8}$/)
      expect(r.code).not.toMatch(/[0O1I]/)
      expect(r.status).toBe('unused')
    }
    // 过期时间 = 3 天后（±5s 容差）
    const expected = Date.now() + 3 * 24 * 60 * 60 * 1000
    for (const r of rows) {
      expect(Math.abs(new Date(r.expires_at).getTime() - expected)).toBeLessThan(5000)
    }
  })

  it('TC-INV-02: 批量生成唯一性（50 个全不同）', () => {
    const rows = generateInviteCodes(50, 1, 1, null)
    const codes = rows.map(r => r.code)
    expect(new Set(codes).size).toBe(50)
    // 落库唯一（UNIQUE 约束兜底；total 不受分页影响）
    const stored = listInviteCodes()
    expect(stored.total).toBe(50)
  })

  it('TC-INV-03: 数量/有效期边界校验（0、51、0 天、31 天拒绝）', () => {
    expect(() => generateInviteCodes(0)).toThrow('VALIDATION')
    expect(() => generateInviteCodes(51)).toThrow('VALIDATION')
    expect(() => generateInviteCodes(1, 0)).toThrow('VALIDATION')
    expect(() => generateInviteCodes(1, 31)).toThrow('VALIDATION')
  })

  it('TC-INV-04: 默认有效期 3 天', () => {
    const rows = generateInviteCodes(1)
    const diff = new Date(rows[0].expires_at).getTime() - Date.now()
    expect(diff).toBeGreaterThan(2.9 * 24 * 60 * 60 * 1000)
    expect(diff).toBeLessThan(3.1 * 24 * 60 * 60 * 1000)
  })

  // ─── 校验（同响应防枚举） ───

  it('TC-INV-05: 不存在 / 已用 / 已吊销 / 已过期 → 同一错误码 INVITE_INVALID', () => {
    const fail = () => expect(() => validateInviteCode('XXXXXXXX')).toThrow('INVITE_INVALID')
    fail()

    // 已用
    const [used] = generateInviteCodes(1, 1)
    db.prepare("UPDATE invite_codes SET status = 'used', used_by_artist_id = 1, used_at = datetime('now') WHERE id = ?").run(used.id)
    expect(() => validateInviteCode(used.code)).toThrow('INVITE_INVALID')

    // 已吊销
    const [revoked] = generateInviteCodes(1, 1)
    db.prepare("UPDATE invite_codes SET status = 'revoked' WHERE id = ?").run(revoked.id)
    expect(() => validateInviteCode(revoked.code)).toThrow('INVITE_INVALID')

    // 已过期（expires_at 回拨 1 小时）
    const [expired] = generateInviteCodes(1, 1)
    db.prepare('UPDATE invite_codes SET expires_at = ? WHERE id = ?').run(new Date(Date.now() - 3600_000).toISOString(), expired.id)
    expect(() => validateInviteCode(expired.code)).toThrow('INVITE_INVALID')

    // 大小写不敏感
    const [ok] = generateInviteCodes(1, 1)
    expect(validateInviteCode(ok.code.toLowerCase()).id).toBe(ok.id)
  })

  // ─── 注册事务 ───

  it('TC-INV-06: 注册成功：建号 hidden + TOTP 密钥未验证 + 码一次性消费', async () => {
    setAdmin()
    const [invite] = generateInviteCodes(1, 3, 1)

    const res = await app.inject({
      method: 'POST',
      url: '/api/invite/register',
      payload: { ...CONSENT_FIELDS, code: invite.code, qqNumber: '20001', name: '新画师', subdomain: 'newbie' }
    })

    expect(res.statusCode).toBe(201)
    const body = res.json()
    expect(body.qqNumber).toBe('20001')
    expect(body.otpauthUri).toContain('secret=')

    const artist = db.prepare("SELECT * FROM artists WHERE qq_number = '20001'").get() as ArtistRow
    expect(artist.status).toBe('hidden')
    expect(artist.totp_secret).toBeTruthy()
    expect(artist.totp_verified).toBe(0)

    const consumed = db.prepare('SELECT * FROM invite_codes WHERE id = ?').get(invite.id) as InviteCodeRowLite
    expect(consumed.status).toBe('used')
    expect(consumed.used_by_artist_id).toBe(artist.id)
    expect(consumed.used_at).toBeTruthy()

    // 建号完整（须知/默认工作流已初始化）
    const rules = db.prepare('SELECT COUNT(*) AS c FROM commission_rules WHERE artist_id = ?').get(artist.id) as { c: number }
    expect(rules.c).toBe(1)
    const stages = db.prepare('SELECT COUNT(*) AS c FROM artist_workflow_stages WHERE artist_id = ?').get(artist.id) as { c: number }
    expect(stages.c).toBeGreaterThan(0)
  })

  it('TC-INV-07: QQ 冲突 → QQ_TAKEN，码保持 unused（事务回滚）', async () => {
    setAdmin()
    seedArtist({ qq_number: '20002', subdomain: 'taken' })
    const [invite] = generateInviteCodes(1, 3, 1)

    const res = await app.inject({
      method: 'POST',
      url: '/api/invite/register',
      payload: { ...CONSENT_FIELDS, code: invite.code, qqNumber: '20002', name: '重复', subdomain: 'newbie2' }
    })

    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('QQ_TAKEN')
    const row = db.prepare('SELECT * FROM invite_codes WHERE id = ?').get(invite.id) as InviteCodeRowLite
    expect(row.status).toBe('unused')
    expect(row.used_by_artist_id).toBeNull()
  })

  // ─── 空壳账号禁覆盖（ab263dd1 方案 C：任何既有 QQ 行一律 QQ_TAKEN，走管理员找回/重置）───

  it('TC-INV-07b (ab263dd1-C): 邀请流程自产空壳（受邀后被 reset）禁止被新码覆盖 → QQ_TAKEN', async () => {
    setAdmin()
    // 先邀请建号（写入 invite_code_uses），再置回未生成密钥态 → 邀请来源坐实的空壳
    const shellRow = seedInviteShell('21001', 'shell1', '首次')
    db.prepare("UPDATE artists SET bio = '旧简介' WHERE id = ?").run(shellRow.id)

    // 方案 C：持新邀请码 + 该 QQ 试图覆盖 → 拒绝（不再有「推倒重来」路径）
    const [invite] = generateInviteCodes(1, 3, 1)
    const res = await app.inject({
      method: 'POST',
      url: '/api/invite/register',
      payload: { ...CONSENT_FIELDS, code: invite.code, qqNumber: '21001', name: '重来', subdomain: 'shell1x' }
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('QQ_TAKEN')
    expect(res.json().error).toBe('该QQ号已被注册')

    // 攻击码未消费
    const usedRow = db.prepare('SELECT * FROM invite_codes WHERE id = ?').get(invite.id) as InviteCodeRowLite
    expect(usedRow.status).toBe('unused')
    // 空壳行未被篡改（name/subdomain/bio 原样）
    const intact = db.prepare('SELECT * FROM artists WHERE id = ?').get(shellRow.id) as ArtistRow
    expect(intact.name).toBe('首次')
    expect(intact.subdomain).toBe('shell1')
    expect(intact.bio).toBe('旧简介')
    // QQ 名下仍只有一行
    const count = db.prepare("SELECT COUNT(*) AS c FROM artists WHERE qq_number = '21001'").get() as { c: number }
    expect(count.c).toBe(1)
  })


  // GHSA-6pf3 修复②核心回归防线：管理员预建号（createArtist 不写 totp_secret → 天然满足空壳三条件）
  // 若不收紧，攻击者持该号 QQ + 任一新邀请码即可原地覆盖接管。无 invite_code_uses → 拒绝覆盖。
  it('TC-INV-07b1 (GHSA-6pf3): 管理员预建空壳号（无邀请流程记录）不可被邀请码覆盖 → QQ_TAKEN', async () => {
    setAdmin()
    // 模拟管理员 createArtist 预建：totp_secret=NULL / 未验证 / 未删 / 未封禁，但无 invite_code_uses
    const prebuilt = seedArtist({ qq_number: '21007', subdomain: 'prebuilt', name: '预建受害者', totp_secret: null, totp_verified: 0 })
    const [invite] = generateInviteCodes(1, 3, 1)

    const attack = await app.inject({
      method: 'POST',
      url: '/api/invite/register',
      payload: { ...CONSENT_FIELDS, code: invite.code, qqNumber: '21007', name: '攻击者', subdomain: 'hijack1' }
    })
    expect(attack.statusCode).toBe(400)
    // 与「QQ 已被注册」不可区分（同码同文案）
    expect(attack.json().code).toBe('QQ_TAKEN')
    expect(attack.json().error).toBe('该QQ号已被注册')

    // 攻击码未消费
    const row = db.prepare('SELECT * FROM invite_codes WHERE id = ?').get(invite.id) as InviteCodeRowLite
    expect(row.status).toBe('unused')
    // 预建号未被篡改
    const stillIntact = db.prepare("SELECT name, subdomain FROM artists WHERE id = ?").get(prebuilt.id) as { name: string; subdomain: string }
    expect(stillIntact.name).toBe('预建受害者')
    expect(stillIntact.subdomain).toBe('prebuilt')
  })

  // GHSA-6pf3 修复①核心：管理员 QQ 走邀请注册一律拒绝（即便其行已成空壳 / 或库中暂无该行），
  // 否则覆盖/新建后经 requireAdmin 动态判定拿下全平台。响应与「QQ 已被注册」不可区分。
  it('TC-INV-07b2a (GHSA-6pf3): 管理员 QQ 邀请注册被拒 → QQ_TAKEN（不可区分，且不消费码）', async () => {
    const admin = setAdmin('10001')
    // 把管理员行重置为空壳态（模拟曾自助 reset），旧逻辑下会被覆盖 → 全平台接管
    db.prepare('UPDATE artists SET totp_secret = NULL, totp_verified = 0 WHERE id = ?').run(admin.id)
    const [invite] = generateInviteCodes(1, 3, 1)

    const attack = await app.inject({
      method: 'POST',
      url: '/api/invite/register',
      payload: { ...CONSENT_FIELDS, code: invite.code, qqNumber: '10001', name: '接管者', subdomain: 'adminhijack' }
    })
    expect(attack.statusCode).toBe(400)
    expect(attack.json().code).toBe('QQ_TAKEN')
    // 管理员行未被篡改
    const stillAdmin = db.prepare("SELECT name, subdomain, qq_number FROM artists WHERE id = ?").get(admin.id) as { name: string; subdomain: string; qq_number: string }
    expect(stillAdmin.subdomain).toBe('admin-1')
    expect(stillAdmin.name).toBe('测试画师')
    // 攻击码未消费
    const row = db.prepare('SELECT * FROM invite_codes WHERE id = ?').get(invite.id) as InviteCodeRowLite
    expect(row.status).toBe('unused')
  })

  it('TC-INV-07b2b (GHSA-6pf3): 管理员 QQ 即便库中无对应行也不可经邀请注册新建（防注册即接管）', async () => {
    setAdmin('10001')
    // 仅设 admin_qq，不建对应画师行（platform_config 有 admin_qq 但 artists 无该 QQ）
    db.prepare("DELETE FROM artists WHERE qq_number = '10001'").run()
    const [invite] = generateInviteCodes(1, 3, 1)
    const attack = await app.inject({
      method: 'POST',
      url: '/api/invite/register',
      payload: { ...CONSENT_FIELDS, code: invite.code, qqNumber: '10001', name: '抢注', subdomain: 'grabadmin' }
    })
    expect(attack.statusCode).toBe(400)
    expect(attack.json().code).toBe('QQ_TAKEN')
    const created = db.prepare("SELECT COUNT(*) AS c FROM artists WHERE qq_number = '10001'").get() as { c: number }
    expect(created.c).toBe(0)
  })

  it('TC-INV-07b2: P0-1 收紧——已生成密钥的未确认账号（totp_secret 非空）不可被覆盖 → QQ_TAKEN', async () => {
    setAdmin()
    // 第一次注册：生成 TOTP 密钥（totp_secret 非空，totp_verified=0）
    const [invite1] = generateInviteCodes(1, 3, 1)
    const first = await app.inject({
      method: 'POST',
      url: '/api/invite/register',
      payload: { ...CONSENT_FIELDS, code: invite1.code, qqNumber: '21010', name: '受害者', subdomain: 'victim1' }
    })
    expect(first.statusCode).toBe(201)

    // 攻击者尝试用新码覆盖同一 QQ → QQ_TAKEN（P0-1 核心防线）
    const [invite2] = generateInviteCodes(1, 3, 1)
    const attack = await app.inject({
      method: 'POST',
      url: '/api/invite/register',
      payload: { ...CONSENT_FIELDS, code: invite2.code, qqNumber: '21010', name: '攻击者', subdomain: 'hacker1' }
    })
    expect(attack.statusCode).toBe(400)
    expect(attack.json().code).toBe('QQ_TAKEN')
    // 攻击码未消费
    const row = db.prepare('SELECT * FROM invite_codes WHERE id = ?').get(invite2.id) as InviteCodeRowLite
    expect(row.status).toBe('unused')
    // 原账号未被篡改
    const original = db.prepare("SELECT name, subdomain FROM artists WHERE qq_number = '21010'").get() as { name: string; subdomain: string }
    expect(original.name).toBe('受害者')
  })

  it('TC-INV-07c (ab263dd1-C): 空壳 QQ 即便 subdomain/artist_code 与入参同名也 QQ_TAKEN（无覆盖路径）', async () => {
    setAdmin()
    // 邀请流程自产空壳；方案 C 下其 QQ 已占用，任何新码注册都拒绝
    seedInviteShell('21002', 'shell2', '首次')

    const [invite] = generateInviteCodes(1, 3, 1)
    const res2 = await app.inject({
      method: 'POST',
      url: '/api/invite/register',
      payload: { ...CONSENT_FIELDS, code: invite.code, qqNumber: '21002', name: '同名重来', subdomain: 'shell2' }
    })
    expect(res2.statusCode).toBe(400)
    expect(res2.json().code).toBe('QQ_TAKEN')
    const row2 = db.prepare('SELECT * FROM invite_codes WHERE id = ?').get(invite.id) as InviteCodeRowLite
    expect(row2.status).toBe('unused')
    const intact = db.prepare("SELECT name FROM artists WHERE qq_number = '21002'").get() as { name: string }
    expect(intact.name).toBe('首次')
  })

  it('TC-INV-07d (ab263dd1-C): 空壳 QQ + 他号 subdomain 冲突 → 仍 QQ_TAKEN（QQ 判据优先），码不消费', async () => {
    setAdmin()
    // 冲突账号：subdomain 被他号占用
    seedArtist({ qq_number: '29001', subdomain: 'occupied', artist_code: 'OTHERCODE' })
    seedInviteShell('21003', 'shell3', '首次')

    const [invite3] = generateInviteCodes(1, 3, 1)
    const res3 = await app.inject({
      method: 'POST',
      url: '/api/invite/register',
      payload: { ...CONSENT_FIELDS, code: invite3.code, qqNumber: '21003', name: '冲突', subdomain: 'occupied' }
    })
    // 方案 C：QQ 已存在 → QQ_TAKEN 先命中，不再走到 subdomain 碰撞判定
    expect(res3.statusCode).toBe(400)
    expect(res3.json().code).toBe('QQ_TAKEN')
    const row3 = db.prepare('SELECT * FROM invite_codes WHERE id = ?').get(invite3.id) as InviteCodeRowLite
    expect(row3.status).toBe('unused')
  })


  it('TC-INV-07e: 已验证/已删除/已封禁账号仍报 QQ_TAKEN（不可覆盖）', async () => {
    setAdmin()
    // 已验证（seedArtist 默认已绑定）
    seedArtist({ qq_number: '21004', subdomain: 'verified' })
    // 已删除：未绑定壳但软删 → 不在可覆盖范围
    const deleted = seedArtist({ qq_number: '21005', subdomain: 'softdel', totp_secret: null, totp_verified: 0 })
    db.prepare("UPDATE artists SET deleted_at = datetime('now') WHERE id = ?").run(deleted.id)
    // 已封禁：未绑定壳但封禁 → 不在可覆盖范围
    const banned = seedArtist({ qq_number: '21006', subdomain: 'banned', totp_secret: null, totp_verified: 0 })
    db.prepare('UPDATE artists SET is_banned = 1 WHERE id = ?').run(banned.id)

    for (const qq of ['21004', '21005', '21006']) {
      const [invite] = generateInviteCodes(1, 3, 1)
      const res = await app.inject({
        method: 'POST',
        url: '/api/invite/register',
        payload: { ...CONSENT_FIELDS, code: invite.code, qqNumber: qq, name: '覆盖尝试', subdomain: `probe${qq.slice(-2)}` }
      })
      expect(res.statusCode).toBe(400)
      expect(res.json().code).toBe('QQ_TAKEN')
      const row = db.prepare('SELECT * FROM invite_codes WHERE id = ?').get(invite.id) as InviteCodeRowLite
      expect(row.status).toBe('unused')
    }
  })

  it('TC-INV-08: 子域名保留词 → SUBDOMAIN_FORMAT，码保持 unused', async () => {
    setAdmin()
    const [invite] = generateInviteCodes(1, 3, 1)

    const res = await app.inject({
      method: 'POST',
      url: '/api/invite/register',
      payload: { ...CONSENT_FIELDS, code: invite.code, qqNumber: '20003', name: '保留', subdomain: 'admin' }
    })

    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('SUBDOMAIN_FORMAT')
    const row = db.prepare('SELECT * FROM invite_codes WHERE id = ?').get(invite.id) as InviteCodeRowLite
    expect(row.status).toBe('unused')
  })

  it('TC-INV-09: 一次性消费——同码第二次注册 INVITE_INVALID', async () => {
    setAdmin()
    const [invite] = generateInviteCodes(1, 3, 1)
    const payload = { ...CONSENT_FIELDS, code: invite.code, qqNumber: '20004', name: '首用', subdomain: 'first' }

    const first = await app.inject({ method: 'POST', url: '/api/invite/register', payload })
    expect(first.statusCode).toBe(201)

    const second = await app.inject({ method: 'POST', url: '/api/invite/register', payload })
    expect(second.statusCode).toBe(400)
    expect(second.json().code).toBe('INVITE_INVALID')

    // 画师只有一位
    const count = db.prepare("SELECT COUNT(*) AS c FROM artists WHERE qq_number = '20004'").get() as { c: number }
    expect(count.c).toBe(1)
  })

  it('TC-INV-10: 无效码与不存在同响应（防枚举）', async () => {
    setAdmin()
    const res = await app.inject({
      method: 'POST',
      url: '/api/invite/register',
      payload: { ...CONSENT_FIELDS, code: 'ZZZZZZZZ', qqNumber: '20005', name: '枚举', subdomain: 'enumprobe' }
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('INVITE_INVALID')
  })

  // ─── 入驻模式开关 ───

  // 写入通道另有其人：见 POST /api/setup/onboarding-mode 与其测试（setup-onboarding-mode.test.ts）；本用例直改库只为测 manual 生效后的行为
  it('TC-INV-12: status 反映 onboarding_mode；manual 时 register 拒绝 ONBOARDING_DISABLED', async () => {
    setAdmin()
    const [invite] = generateInviteCodes(1, 3, 1)

    const enabledRes = await app.inject({ method: 'GET', url: '/api/invite/status' })
    expect(enabledRes.json()).toEqual({ enabled: true })
    expect(isInviteOnboardingEnabled()).toBe(true)

    db.prepare("UPDATE platform_config SET value = 'manual' WHERE key = 'onboarding_mode'").run()

    const disabledRes = await app.inject({ method: 'GET', url: '/api/invite/status' })
    expect(disabledRes.json()).toEqual({ enabled: false })

    const register = await app.inject({
      method: 'POST',
      url: '/api/invite/register',
      payload: { ...CONSENT_FIELDS, code: invite.code, qqNumber: '20006', name: '手动模式', subdomain: 'manualmode' }
    })
    expect(register.statusCode).toBe(400)
    expect(register.json().code).toBe('ONBOARDING_DISABLED')

    // 码未被消费
    const row = db.prepare('SELECT * FROM invite_codes WHERE id = ?').get(invite.id) as InviteCodeRowLite
    expect(row.status).toBe('unused')
  })

  // ─── TOTP 首绑确认 ───

  it('TC-INV-13: 注册后 totp-confirm 验证通过并签发会话', async () => {
    setAdmin()
    const [invite] = generateInviteCodes(1, 3, 1)
    const reg = await app.inject({
      method: 'POST',
      url: '/api/invite/register',
      payload: { ...CONSENT_FIELDS, code: invite.code, qqNumber: '20007', name: '绑码', subdomain: 'totpbind' }
    })
    const secret = secretFromUri(reg.json().otpauthUri)
    const code = computeTotp(secret, Date.now())

    const res = await app.inject({
      method: 'POST',
      url: '/api/invite/totp-confirm',
      payload: { qqNumber: '20007', code }
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.isAdmin).toBe(false)
    expect(body.artist.qqNumber).toBe('20007')
    expect(body.artist.subdomain).toBe('totpbind')
    const setCookie = res.headers['set-cookie']
    const cookieHeader = Array.isArray(setCookie) ? setCookie[0] : setCookie
    expect(cookieHeader).toBeTruthy()
    expect(cookieHeader).toContain('artist_token=')

    const artist = db.prepare("SELECT * FROM artists WHERE qq_number = '20007'").get() as ArtistRow
    expect(artist.totp_verified).toBe(1)
  })

  it('TC-INV-14: totp-confirm 错误码拒绝（统一 TOTP_INVALID），重放同码拒绝', async () => {
    setAdmin()
    const [invite] = generateInviteCodes(1, 3, 1)
    const reg = await app.inject({
      method: 'POST',
      url: '/api/invite/register',
      payload: { ...CONSENT_FIELDS, code: invite.code, qqNumber: '20008', name: '重放', subdomain: 'replay' }
    })
    const secret = secretFromUri(reg.json().otpauthUri)
    const code = computeTotp(secret, Date.now())

    const bad = await app.inject({
      method: 'POST',
      url: '/api/invite/totp-confirm',
      payload: { qqNumber: '20008', code: '000000' }
    })
    expect(bad.statusCode).toBe(400)
    // GHSA-6pf3 修复④：首绑失败对外统一 TOTP_INVALID（旧 TOTP_BIND_INVALID 退役）
    expect(bad.json().code).toBe('TOTP_INVALID')

    const ok = await app.inject({
      method: 'POST',
      url: '/api/invite/totp-confirm',
      payload: { qqNumber: '20008', code }
    })
    expect(ok.statusCode).toBe(200)

    // 已绑定后再次确认 → 统一 TOTP_INVALID（旧 TOTP_NOT_BOUND 对外口径已被收敛）
    const again = await app.inject({
      method: 'POST',
      url: '/api/invite/totp-confirm',
      payload: { qqNumber: '20008', code }
    })
    expect(again.statusCode).toBe(400)
    expect(again.json().code).toBe('TOTP_INVALID')
  })

  // GHSA-6pf3 修复④核心：三种首绑失败态（未注册 / 未绑定 / 码错）对外响应逐字相同（断言 body 相等），
  // 不给剩余次数、不泄露账号存在性/绑定态，堵住枚举口。
  it('TC-INV-14b (GHSA-6pf3): 未注册/未绑定/码错三种首绑失败态对外响应逐字节相同', async () => {
    setAdmin()

    // 态①未注册：QQ 从未入库
    const notRegistered = await app.inject({
      method: 'POST',
      url: '/api/invite/totp-confirm',
      payload: { qqNumber: '77001', code: '123456' }
    })

    // 态②未绑定：QQ 已入库但无密钥/未验证（管理员预建，非邀请流程）
    seedArtist({ qq_number: '77002', subdomain: 'unbound', totp_secret: null, totp_verified: 0 })
    const notBound = await app.inject({
      method: 'POST',
      url: '/api/invite/totp-confirm',
      payload: { qqNumber: '77002', code: '123456' }
    })

    // 态③码错：邀请流程建好号（有密钥未验证），提交错误 6 位码
    const [invite] = generateInviteCodes(1, 3, 1)
    await app.inject({
      method: 'POST',
      url: '/api/invite/register',
      payload: { ...CONSENT_FIELDS, code: invite.code, qqNumber: '77003', name: '枚举', subdomain: 'enumunif' }
    })
    const wrongCode = await app.inject({
      method: 'POST',
      url: '/api/invite/totp-confirm',
      payload: { qqNumber: '77003', code: '000000' }
    })

    // 三者 status + 整份 body 完全一致（内部 reason 只进日志，绝不进对外体）
    expect(notRegistered.statusCode).toBe(400)
    expect(notBound.statusCode).toBe(400)
    expect(wrongCode.statusCode).toBe(400)
    expect(notBound.json()).toEqual(notRegistered.json())
    expect(wrongCode.json()).toEqual(notRegistered.json())
    expect(notRegistered.json()).toEqual({ code: 'TOTP_INVALID', error: 'QQ号或动态口令错误' })
  })

  // GHSA-6pf3 修复③：封禁号首绑被拒——即便动态码正确也不签发会话、不改 totp_verified
  it('TC-INV-14c (GHSA-6pf3): 封禁号首绑被拒，不签发会话/不改 verified', async () => {
    setAdmin()
    const [invite] = generateInviteCodes(1, 3, 1)
    const reg = await app.inject({
      method: 'POST',
      url: '/api/invite/register',
      payload: { ...CONSENT_FIELDS, code: invite.code, qqNumber: '77004', name: '封禁首绑', subdomain: 'bannedfirst' }
    })
    const secret = secretFromUri(reg.json().otpauthUri)
    const code = computeTotp(secret, Date.now())

    // 首绑前先封禁
    db.prepare("UPDATE artists SET is_banned = 1 WHERE qq_number = '77004'").run()

    const res = await app.inject({
      method: 'POST',
      url: '/api/invite/totp-confirm',
      payload: { qqNumber: '77004', code }
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('TOTP_INVALID')
    // 不签发会话 cookie
    expect(res.headers['set-cookie']).toBeFalsy()
    // 不改 totp_verified（仍未绑定）
    const artist = db.prepare("SELECT totp_verified FROM artists WHERE qq_number = '77004'").get() as { totp_verified: number }
    expect(artist.totp_verified).toBe(0)
  })

  // ─── 管理端 ───

  it('TC-INV-15: 管理端生成/列表/吊销全链路', async () => {
    const admin = setAdmin()
    const headers = { Authorization: `Bearer ${adminToken(admin)}` }

    const gen = await app.inject({
      method: 'POST',
      url: '/api/admin/invite-codes',
      headers,
      payload: { count: 3, validDays: 5 }
    })
    expect(gen.statusCode).toBe(201)
    expect(gen.json().codes).toHaveLength(3)
    const created = gen.json().codes[0]
    expect(created.code).toMatch(/^[A-Z2-9]{8}$/)

    const list = await app.inject({ method: 'GET', url: '/api/admin/invite-codes', headers })
    expect(list.statusCode).toBe(200)
    expect(list.json().codes).toHaveLength(3)
    expect(list.json().codes[0].usedBy).toBeNull()
    expect(list.json().codes[0].expiresAt).toBeTruthy()

    const revoke = await app.inject({
      method: 'POST',
      url: `/api/admin/invite-codes/${created.id}/revoke`,
      headers
    })
    expect(revoke.statusCode).toBe(200)
    expect(revoke.json().status).toBe('revoked')

    // 已吊销不可再吊销
    const again = await app.inject({
      method: 'POST',
      url: `/api/admin/invite-codes/${created.id}/revoke`,
      headers
    })
    expect(again.statusCode).toBe(400)
    expect(again.json().code).toBe('INVITE_CANNOT_REVOKE')

    // 非管理员 403
    const pleb = seedArtist({ qq_number: '30001', subdomain: 'pleb' })
    const denied = await app.inject({
      method: 'GET',
      url: '/api/admin/invite-codes',
      headers: { Authorization: `Bearer ${adminToken(pleb)}` }
    })
    expect(denied.statusCode).toBe(403)
  })

  it('TC-INV-16: 管理端生成参数校验（count/validDays 越界 → VALIDATION）', async () => {
    const admin = setAdmin()
    const headers = { Authorization: `Bearer ${adminToken(admin)}` }
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/invite-codes',
      headers,
      payload: { count: 0 }
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('VALIDATION')
  })

  it('TC-INV-17: 迁移 v58 建表（invite_codes 存在 + status 索引存在 + 冗余 code 索引已删）', () => {
    const table = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='invite_codes'").get()
    expect(table).toBeTruthy()
    const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='invite_codes'").all() as Array<{ name: string }>
    // B3-F0088：code 列已 UNIQUE（sqlite_autoindex 自动覆盖按码查询），冗余的
    // idx_invite_codes_code 已删；这里断言 status 索引仍在、code 索引确实不再建。
    expect(indexes.map(i => i.name)).toEqual(expect.arrayContaining(['idx_invite_codes_status']))
    expect(indexes.map(i => i.name)).not.toContain('idx_invite_codes_code')
    // code 仍具 UNIQUE 约束（按码校验的性能/唯一语义不因删冗余索引而失效）
    const uniqueCols = (db.prepare('PRAGMA index_list(invite_codes)').all() as Array<{ origin: string; unique: number }>)
      .filter(i => i.unique === 1 && i.origin === 'u')
    expect(uniqueCols.length).toBeGreaterThanOrEqual(1)
  })

  it('TC-INV-18: 服务层 revokeInviteCode 对不存在 id 返回 NOT_FOUND', () => {
    expect(() => revokeInviteCode(99999)).toThrow('NOT_FOUND')
  })

  it('TC-INV-19: 已使用码不可吊销（服务层）', async () => {
    setAdmin()
    const [invite] = generateInviteCodes(1, 3, 1)
    db.prepare("UPDATE invite_codes SET status = 'used', used_by_artist_id = 1, used_at = datetime('now') WHERE id = ?").run(invite.id)
    expect(() => revokeInviteCode(invite.id)).toThrow('INVITE_CANNOT_REVOKE')
  })

  it('TC-INV-20: registerWithInvite 事务性——子域名冲突时 TOTP 密钥不残留', async () => {
    setAdmin()
    // artist_code 不同名，确保先命中子域名冲突（createArtist 口径：身份码先于子域名校验）
    seedArtist({ qq_number: '40001', subdomain: 'occupied', artist_code: 'OTHER' })
    const [invite] = generateInviteCodes(1, 3, 1)
    expect(() =>
      registerWithInvite({ code: invite.code, qqNumber: '40002', name: '冲突', subdomain: 'occupied', consent: CONSENT_RECORD })
    ).toThrow('SUBDOMAIN_TAKEN')
    const row = db.prepare('SELECT * FROM invite_codes WHERE id = ?').get(invite.id) as InviteCodeRowLite
    expect(row.status).toBe('unused')
    const artist = db.prepare("SELECT * FROM artists WHERE qq_number = '40002'").get() as ArtistRow | undefined
    expect(artist).toBeUndefined()
  })

  // ─── 多次使用（v71：每码可用次数 1-100） ───

  it('TC-INV-21: 多次码额度内可多人注册，用满置 used，超额拒绝且逐次留痕', async () => {
    setAdmin()
    const [invite] = generateInviteCodes(1, 3, 2) // maxUses=2

    // 第一人：额度未用完，码保持 unused
    registerWithInvite({ code: invite.code, qqNumber: '50001', name: '多次一', subdomain: 'multi1', consent: CONSENT_RECORD })
    const mid = db.prepare('SELECT * FROM invite_codes WHERE id = ?').get(invite.id) as InviteCodeRowLite
    expect(mid.status).toBe('unused')
    expect(mid.use_count).toBe(1)

    // 第二人：额度用满 → used
    registerWithInvite({ code: invite.code, qqNumber: '50002', name: '多次二', subdomain: 'multi2', consent: CONSENT_RECORD })
    const full = db.prepare('SELECT * FROM invite_codes WHERE id = ?').get(invite.id) as InviteCodeRowLite
    expect(full.status).toBe('used')
    expect(full.use_count).toBe(2)

    // 第三人：额度已满 → INVITE_INVALID，且不残留账号
    expect(() =>
      registerWithInvite({ code: invite.code, qqNumber: '50003', name: '超额', subdomain: 'multi3', consent: CONSENT_RECORD })
    ).toThrow('INVITE_INVALID')
    const extra = db.prepare("SELECT COUNT(*) AS c FROM artists WHERE qq_number = '50003'").get() as { c: number }
    expect(extra.c).toBe(0)

    // 使用明细：两行，逐次留痕
    const uses = db.prepare('SELECT * FROM invite_code_uses WHERE invite_code_id = ? ORDER BY id').all(invite.id) as Array<{ artist_id: number; used_at: string }>
    expect(uses).toHaveLength(2)
    for (const u of uses) {
      expect(u.artist_id).toBeTruthy()
      expect(u.used_at).toBeTruthy()
    }
  })

  it('TC-INV-22: maxUses 边界校验（0/101 拒绝，service 层 + HTTP schema 双闸）', async () => {
    expect(() => generateInviteCodes(1, 3, 0)).toThrow('VALIDATION')
    expect(() => generateInviteCodes(1, 3, 101)).toThrow('VALIDATION')

    const admin = setAdmin()
    const headers = { Authorization: `Bearer ${adminToken(admin)}` }
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/invite-codes',
      headers,
      payload: { count: 1, maxUses: 101 }
    })
    expect(res.statusCode).toBe(400)
  })

  it('TC-INV-23: 列表状态筛选（含派生态 expired）+ 码搜索 + 服务端分页', async () => {
    const admin = setAdmin()
    const headers = { Authorization: `Bearer ${adminToken(admin)}` }

    const [u1, u2] = generateInviteCodes(2, 5, 1, admin.id) // unused 有效
    const [used] = generateInviteCodes(1, 5, 1, admin.id)
    db.prepare("UPDATE invite_codes SET status = 'used', used_by_artist_id = ?, used_at = datetime('now') WHERE id = ?").run(admin.id, used.id)
    const [revoked] = generateInviteCodes(1, 5, 1, admin.id)
    db.prepare("UPDATE invite_codes SET status = 'revoked' WHERE id = ?").run(revoked.id)
    const [expired] = generateInviteCodes(1, 5, 1, admin.id)
    db.prepare('UPDATE invite_codes SET expires_at = ? WHERE id = ?').run(new Date(Date.now() - 3600_000).toISOString(), expired.id)

    // 全量：5 张 + total 同口径
    const all = await app.inject({ method: 'GET', url: '/api/admin/invite-codes', headers })
    expect(all.statusCode).toBe(200)
    expect(all.json().codes).toHaveLength(5)
    expect(all.json().total).toBe(5)

    // unused 筛掉已过期；expired 只命中过期未用
    const unused = await app.inject({ method: 'GET', url: '/api/admin/invite-codes?status=unused', headers })
    expect(unused.json().codes).toHaveLength(2)
    const expiredRes = await app.inject({ method: 'GET', url: '/api/admin/invite-codes?status=expired', headers })
    expect(expiredRes.json().codes).toHaveLength(1)
    expect(expiredRes.json().codes[0].id).toBe(expired.id)
    expect(expiredRes.json().codes[0].expired).toBe(true)

    // used / revoked 各 1
    const usedRes = await app.inject({ method: 'GET', url: '/api/admin/invite-codes?status=used', headers })
    expect(usedRes.json().codes).toHaveLength(1)
    const revokedRes = await app.inject({ method: 'GET', url: '/api/admin/invite-codes?status=revoked', headers })
    expect(revokedRes.json().codes).toHaveLength(1)

    // 码模糊搜索（取 u1 中间 4 位，大小写不敏感）
    const q = u1.code.slice(2, 6).toLowerCase()
    const search = await app.inject({ method: 'GET', url: `/api/admin/invite-codes?q=${q}`, headers })
    expect(search.json().codes.map((c: { id: number }) => c.id)).toContain(u1.id)

    // 分页：pageSize=2 → 首页 2 条 total=5；第三页 1 条
    const p1 = await app.inject({ method: 'GET', url: '/api/admin/invite-codes?pageSize=2&page=1', headers })
    expect(p1.json().codes).toHaveLength(2)
    expect(p1.json().total).toBe(5)
    expect(p1.json().pageSize).toBe(2)
    const p3 = await app.inject({ method: 'GET', url: '/api/admin/invite-codes?pageSize=2&page=3', headers })
    expect(p3.json().codes).toHaveLength(1)

    // 额度字段下发（u2 未消费：0/1）
    const u2Row = all.json().codes.find((c: { id: number }) => c.id === u2.id)
    expect(u2Row.maxUses).toBe(1)
    expect(u2Row.useCount).toBe(0)
  })

  it('TC-INV-24: 使用明细端点——多次码名单倒序下发；不存在 id → NOT_FOUND', async () => {
    const admin = setAdmin()
    const headers = { Authorization: `Bearer ${adminToken(admin)}` }
    const [invite] = generateInviteCodes(1, 3, 2)
    registerWithInvite({ code: invite.code, qqNumber: '50011', name: '明细一', subdomain: 'usesone', consent: CONSENT_RECORD })
    registerWithInvite({ code: invite.code, qqNumber: '50012', name: '明细二', subdomain: 'usestwo', consent: CONSENT_RECORD })

    const res = await app.inject({ method: 'GET', url: `/api/admin/invite-codes/${invite.id}/uses`, headers })
    expect(res.statusCode).toBe(200)
    const uses = res.json().uses
    expect(uses).toHaveLength(2)
    // 倒序：最近使用者（50012）在前
    expect(uses[0].qqNumber).toBe('50012')
    expect(uses[0].name).toBe('明细二')
    expect(uses[0].usedAt).toBeTruthy()

    const missing = await app.inject({ method: 'GET', url: '/api/admin/invite-codes/99999/uses', headers })
    expect(missing.statusCode).toBe(404)
  })

  // ─── ab263dd1 方案 A：签发绑定 QQ（v83）────────────────────────────
  it('TC-INV-25 (ab263dd1-A): 迁移 v83 增加 invite_codes.qq_number 列 + 索引', () => {
    const cols = db.prepare('PRAGMA table_info(invite_codes)').all() as Array<{ name: string }>
    expect(cols.map(c => c.name)).toContain('qq_number')
    const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='invite_codes'").all() as Array<{ name: string }>
    expect(indexes.map(i => i.name)).toEqual(expect.arrayContaining(['idx_invite_codes_qq']))
  })

  it('TC-INV-26 (ab263dd1-A): 绑定码签发落 qq_number，列表/生成响应回显 boundQq', async () => {
    const admin = setAdmin()
    const headers = { Authorization: `Bearer ${adminToken(admin)}` }
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/invite-codes',
      headers,
      payload: { count: 2, qqNumber: '32001' }
    })
    expect(res.statusCode).toBe(201)
    expect(res.json().codes).toHaveLength(2)
    for (const c of res.json().codes) expect(c.qqNumber).toBe('32001')

    // service 层回读
    const rows = generateInviteCodes(1, 3, 1, null, '32002')
    expect(rows[0].qq_number).toBe('32002')
    const dbRow = db.prepare('SELECT qq_number FROM invite_codes WHERE id = ?').get(rows[0].id) as { qq_number: string | null }
    expect(dbRow.qq_number).toBe('32002')
    // 通用码 qq_number 为 NULL（向后兼容）
    const [generic] = generateInviteCodes(1)
    expect(generic.qq_number).toBeNull()

    // 列表响应回显 boundQq
    const list = await app.inject({ method: 'GET', url: '/api/admin/invite-codes', headers })
    expect(list.statusCode).toBe(200)
    const matched = list.json().codes.find((c: { id: number }) => c.id === rows[0].id)
    expect(matched.qqNumber).toBe('32002')
  })

  it('TC-INV-27 (ab263dd1-A): 绑定码仅匹配 QQ 可注册；错 QQ → INVITE_INVALID 且码不消费', async () => {
    setAdmin()
    // 绑定 32001 的码
    const [invite] = generateInviteCodes(1, 3, 1, null, '32001')

    // 错 QQ → INVITE_INVALID（防枚举：与无效码同响应），码保持 unused
    const wrong = await app.inject({
      method: 'POST',
      url: '/api/invite/register',
      payload: { ...CONSENT_FIELDS, code: invite.code, qqNumber: '32999', name: '冒领者', subdomain: 'hijackqq' }
    })
    expect(wrong.statusCode).toBe(400)
    expect(wrong.json().code).toBe('INVITE_INVALID')
    const row = db.prepare('SELECT status FROM invite_codes WHERE id = ?').get(invite.id) as { status: string }
    expect(row.status).toBe('unused')
    expect(db.prepare("SELECT COUNT(*) AS c FROM artists WHERE qq_number = '32999'").get() as { c: number }).toEqual({ c: 0 })

    // 正确 QQ → 注册成功并消费码
    const ok = await app.inject({
      method: 'POST',
      url: '/api/invite/register',
      payload: { ...CONSENT_FIELDS, code: invite.code, qqNumber: '32001', name: '合法画师', subdomain: 'legitqq' }
    })
    expect(ok.statusCode).toBe(201)
    expect(ok.json().qqNumber).toBe('32001')
    const used = db.prepare('SELECT status FROM invite_codes WHERE id = ?').get(invite.id) as { status: string }
    expect(used.status).toBe('used')
  })

  it('TC-INV-28 (ab263dd1-A): 通用码（未绑定）任意 QQ 可注册——存量行为零变化', async () => {
    setAdmin()
    const [invite] = generateInviteCodes(1, 3, 1) // 无 boundQq → NULL
    const res = await app.inject({
      method: 'POST',
      url: '/api/invite/register',
      payload: { ...CONSENT_FIELDS, code: invite.code, qqNumber: '32123', name: '通用画师', subdomain: 'genericqq' }
    })
    expect(res.statusCode).toBe(201)
    expect(res.json().qqNumber).toBe('32123')
  })

  it('TC-INV-29 (ab263dd1-A): 绑定 QQ 格式非法（非数字/越界）→ VALIDATION', () => {
    expect(() => generateInviteCodes(1, 3, 1, null, 'abc')).toThrow('VALIDATION')
    expect(() => generateInviteCodes(1, 3, 1, null, '1234')).toThrow('VALIDATION')
    expect(() => generateInviteCodes(1, 3, 1, null, '1'.repeat(16))).toThrow('VALIDATION')
  })

  // ─── 限流（放在最后：rate-limit 桶为模块级全局，前面的注册用例已累计计数） ───

  it('TC-INV-11: 限流存在性——连续注册超过阈值返回 RATE_LIMITED', async () => {
    setAdmin()
    let seen429 = false
    for (let i = 0; i < 20; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/invite/register',
        payload: { ...CONSENT_FIELDS, code: `A${String(i).padStart(7, '0')}`, qqNumber: `200${String(i).padStart(4, '0')}`, name: '限流', subdomain: `rl${i}` }
      })
      if (res.statusCode === 429 && res.json().code === 'RATE_LIMITED') {
        seen429 = true
        break
      }
    }
    expect(seen429).toBe(true)
  })
})
