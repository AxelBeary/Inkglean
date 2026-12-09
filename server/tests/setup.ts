/**
 * 测试共享设置：内存数据库 + 建表 + 清表工具
 *
 * 使用方式：
 *   import { db, cleanDb, seedArtist, seedOrder } from './setup.js'
 *
 * 原理：vitest.config.ts 设置 DB_PATH=':memory:'，
 * 所有 import connection.js 的模块共享同一个内存数据库实例。
 * 本文件导入 init.js 触发建表。
 */
import db from '../src/db/connection.js'
import { initDatabase } from '../src/db/init.js'
import { AGREEMENT_VERSION } from '../src/shared/legal-versions.js'
import { createHash, randomBytes } from 'crypto'
import { rmSync, rmdirSync } from 'fs'
import { afterAll, afterEach, beforeEach, describe, vi } from 'vitest'
import type { Artist, Order } from '../src/types/entities.js'

/**
 * 合规整改（legal-audit-20261128 · v85）: 下单/邀请入驻必填的同意字段。
 * 版本号引用服务端常量（单一事实源），不要在各测试文件里抄字面量；
 * 需要故意制造版本漂移的用例请显式覆盖 `agreementVersionDisplayed`。
 */
export const CONSENT_FIELDS = {
  agreementVersionDisplayed: AGREEMENT_VERSION,
  // 条款 + 18 岁同意：服务端严格判字面 true，缺失即 400 TERMS_NOT_AGREED。
  // 集中在这里改一处，全部下单/入驻用例自动跟上（PR #126 审计 BLOCKER-1 的修复需要它）。
  termsAgreed: true as const,
  crossBorderAgreed: true as const,
  consentLocale: 'zh-CN' as const
}

/** 直接调用 service 层（绕过 HTTP）时的同意记录入参（版本号同源服务端常量） */
export const CONSENT_RECORD = {
  agreementVersion: AGREEMENT_VERSION,
  consentLocale: 'zh-CN' as const
}

/** 测试用画师行：Artist 已知字段带类型，其余列按 unknown 透传（测试可访问任意列） */
export type ArtistRow = Artist & Record<string, unknown>

/** 测试用订单行：Order 已知字段带类型，其余列按 unknown 透传（测试可访问任意列） */
export type OrderRow = Order & Record<string, unknown>

/** seedOrder 返回值：订单行 + 客户令牌明文 */
export type SeededOrder = OrderRow & { customerToken: string }

// 显式建表（init.js 不再 import 时自动执行）
initDatabase(db)

// 每个 worker 使用独立 UPLOAD_DIR；测试文件结束后清理其目录，
// 并顺带删掉已空的临时根目录（否则每跑一次测试就在系统 temp 里留一个空目录）
afterAll(() => {
  const uploadDir = process.env.UPLOAD_DIR
  const uploadRoot = process.env.UPLOAD_DIR_ROOT
  if (uploadDir && uploadDir.includes('commission-test-uploads')) {
    try { rmSync(uploadDir, { recursive: true, force: true }) } catch { /* 静默 */ }
  }
  if (uploadRoot && uploadRoot.includes('commission-test-uploads')) {
    try { rmdirSync(uploadRoot) } catch { /* 其他 worker 仍在使用时非空，忽略 */ }
  }
})

export { db }

/**
 * 固定「当前时刻」跑用例组的工具（时间依赖类测试的防假红装置）。
 *
 * 背景（CI 实测 2026-12-01）：一批收入/仪表盘用例把数据写在「当月 15/16 日」或「本月第 10 日」，
 * 而服务层窗口上界是**今天的本地零点**（incomeWindowEndUtc = 次日零点 exclusive；
 * getRevenue('month') 也用 now 算当月区间）。于是每到月初（今天 < 数据日），
 * 这些「未来日期」流水一律被窗口挡掉 → 断言全空 → 与代码无关的日历假红。
 * 本地在月中跑永远绿，CI 在每月 1~2 日跑必红。
 *
 * 用法（不改业务代码，也不改断言强弱，只把「现在」钉死在月中）：
 *   describeWithFixedNow('2026-03-20T12:00:00', '收入统计', () => { ... })
 * 固定时刻取「月中 20 日」，用例数据里的 10/15/16 日都落在过去，窗口判定不再随日历漂移。
 */
export function describeWithFixedNow(at: string | Date, name: string, fn: () => void): void {
  const fixed = typeof at === 'string' ? new Date(at) : at
  describe('[' + fixed.toISOString() + '] ' + name, () => {
    beforeEach(() => {
      // toFake 只接管 Date：better-sqlite3 与 Fastify 的定时器不参与，避免卡住协程
      vi.useFakeTimers({ now: fixed.getTime(), toFake: ['Date'] })
    })
    afterEach(() => {
      vi.useRealTimers()
    })
    fn()
  })
}

/**
 * 清空所有表（保留结构），按外键依赖顺序删除
 */
export function cleanDb(): void {
  db.exec(`
    DELETE FROM preview_uploads;
    DELETE FROM order_previews;
    DELETE FROM deliverables;
    DELETE FROM order_notes;
    DELETE FROM order_references;
    DELETE FROM order_price_breakdown;
    DELETE FROM order_extra_items;
    DELETE FROM order_price_entries;
    DELETE FROM order_payment_installments;
    DELETE FROM orders;
    DELETE FROM idempotency_keys;
    DELETE FROM commission_rules;
    DELETE FROM artworks;
    DELETE FROM artist_workflow_stages;
    DELETE FROM greeting_templates;
    DELETE FROM greeting_special_days;
    DELETE FROM guestbook_messages;
    DELETE FROM reports;
    DELETE FROM admin_actions;
    -- v86（事件流水幕布）：无外键但跨用例会污染事件断言，显式清（本清单是手写枚举，漏表即串数据）
    DELETE FROM activity_events;
    DELETE FROM artwork_size_tags;
    DELETE FROM size_addon_overrides;
    DELETE FROM style_addons;
    DELETE FROM style_sizes;
    DELETE FROM art_styles;
    -- v49 (REQ-036): 保留系统预置模板（artist_id NULL，initDatabase 自动种子），只清画师私有模板
    DELETE FROM addon_templates WHERE artist_id IS NOT NULL;
    DELETE FROM totp_used_codes;
    -- v73: 桌面设备账本引用 artists，须先于 artists 清理
    DELETE FROM desktop_devices;
    -- v71: 邀请码使用明细引用 artists，须先于 artists 清理（父表 invite_codes 随后）
    DELETE FROM invite_code_uses;
    DELETE FROM invite_codes;
    DELETE FROM artists;
    DELETE FROM social_platforms;
    DELETE FROM events;
    DELETE FROM anon_tokens;
  `)
}

/** Register an on-disk fixture as an unbound reference upload. */
export function seedReferenceUpload(filePath: string): { token: string; anonId: number } {
  const token = randomBytes(32).toString('hex')
  const anonId = Number(db.prepare('INSERT INTO anon_tokens (token) VALUES (?)').run(token).lastInsertRowid)
  db.prepare('INSERT INTO reference_uploads (anon_id, file_path) VALUES (?, ?)').run(anonId, filePath)
  return { token, anonId }
}

/** seedArtist 默认列（overrides 按列名覆盖） */
const ARTIST_DEFAULTS = {
  qq_number: '12345',
  name: '测试画师',
  subdomain: 'alice',
  status: 'open',
  // 会话门禁批：种子画师默认「已绑定动态口令」（测试惯用占位密钥，
  // security-dto/last-login 等已有先例），避免 requireAuth/requireAdmin 的
  // TOTP_BIND_REQUIRED 新门禁误伤无关用例；需要未绑定态的用例显式传
  // totp_verified: 0（可配 totp_secret: null）覆盖。
  totp_secret: 'JBSWY3DPEHPK3PXP',
  totp_verified: 1
} as const

/**
 * 快速创建一个测试画师，返回完整行
 * 自动生成 artist_code（子域名大写）
 */
export function seedArtist(overrides: Record<string, unknown> = {}): ArtistRow {
  const data: Record<string, unknown> = { ...ARTIST_DEFAULTS, ...overrides }
  const artistCode = (data.artist_code as string | undefined) || (data.subdomain as string).toUpperCase()

  const result = db.prepare(`
    INSERT INTO artists (qq_number, name, subdomain, artist_code, status, totp_secret, totp_verified)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    data.qq_number as string, data.name as string, data.subdomain as string, artistCode, data.status as string,
    (data.totp_secret as string | null) ?? null, (data.totp_verified as number) ?? 0
  )

  // 初始化须知
  db.prepare('INSERT INTO commission_rules (artist_id, content) VALUES (?, ?)')
    .run(result.lastInsertRowid, '')

  return db.prepare('SELECT * FROM artists WHERE id = ?').get(result.lastInsertRowid) as ArtistRow
}

let seedOrderCounter = 0

/** seedOrder 默认列（overrides 按列名覆盖；customerToken 指定固定令牌明文） */
const ORDER_DEFAULTS = {
  client_qq: '99999',
  priority: 'medium',
  status: 'pending',
  source: 'self',
  queue_position: 1,
  queue_zone: 'formal'
} as const

/**
 * 快速创建一个测试订单，返回完整行
 * F1 围剿：默认同时生成客户令牌（哈希入库），返回对象附带 customerToken 明文，
 * 供 track/delivery 令牌门禁用例直接使用；overrides.customerToken 可指定固定令牌。
 */
export function seedOrder(artistId: number, overrides: Record<string, unknown> = {}): SeededOrder {
  const defaults = { order_no: `TEST-${String(++seedOrderCounter).padStart(4, '0')}`, ...ORDER_DEFAULTS }
  const data: Record<string, unknown> = { ...defaults, ...overrides }
  const customerToken = (data.customerToken as string | undefined) || `test-${randomBytes(12).toString('base64url')}`
  const customerTokenHash = createHash('sha256').update(customerToken).digest('hex')

  const result = db.prepare(`
    INSERT INTO orders (order_no, artist_id, client_qq, client_name, description, priority, status, source, queue_position, queue_zone, customer_token_hash)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    data.order_no as string, artistId, data.client_qq as string,
    (data.client_name as string | null | undefined) ?? null,
    (data.description as string | null | undefined) ?? null,
    data.priority as string, data.status as string, data.source as string, data.queue_position as number,
    data.queue_zone as string, customerTokenHash
  )

  const row = db.prepare('SELECT * FROM orders WHERE id = ?').get(result.lastInsertRowid) as OrderRow
  return { ...row, customerToken }
}
