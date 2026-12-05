import db from '../../db/connection.js'
import { AppError, E } from '../../shared/errors.js'
import { yuanToCents } from '../../shared/money.js'
import { isValidLocalDateString } from '../../utils/date.js'

// ============================================
// 折扣码服务 - CRUD + 验证 + 应用（v0.31 F3）
// 决策：全局码（v0.32 多画风后再扩展）；先倍率后折扣（REQ-023 已定）
// ============================================

/** 折扣码行 */
export interface DiscountCode {
  id: number
  artist_id: number
  code: string
  discount_type: 'percent' | 'fixed'
  discount_value: number
  max_uses: number | null
  used_count: number
  expires_at: string | null
  enabled: number
  created_at: string
}

// ─── 画师端 CRUD ───

/** 获取画师的折扣码列表 */
export function getDiscountCodes(artistId: number): DiscountCode[] {
  return db.prepare(
    'SELECT * FROM discount_codes WHERE artist_id = ? ORDER BY created_at DESC'
  ).all(artistId) as DiscountCode[]
}

interface CreateDiscountCodeInput {
  code: string
  discountType?: 'percent' | 'fixed'
  discountValue: number
  maxUses?: number | null
  expiresAt?: string | null
}

/** 创建折扣码 */
export function createDiscountCode(artistId: number, { code, discountType, discountValue, maxUses, expiresAt }: CreateDiscountCodeInput): DiscountCode {
  const trimmed = code.trim().toUpperCase()
  if (!trimmed || trimmed.length < 2 || trimmed.length > 20) {
    throw new AppError(E.VALIDATION, 400, { field: 'code', message: '折扣码长度 2-20 字符' })
  }
  if (!/^[A-Z0-9]+$/.test(trimmed)) {
    throw new AppError(E.VALIDATION, 400, { field: 'code', message: '折扣码仅限大写字母和数字' })
  }

  const type = discountType || 'percent'
  if (type === 'percent' && (discountValue <= 0 || discountValue > 100)) {
    throw new AppError(E.VALIDATION, 400, { field: 'discountValue', message: '百分比折扣范围 1-100' })
  }
  if (type === 'fixed' && discountValue <= 0) {
    throw new AppError(E.VALIDATION, 400, { field: 'discountValue', message: '固定金额须大于 0' })
  }

  // audit-a P2-4: 服务层兜底校验——路由 schema 之外的调用方（直连/内部脚本）也必须拒绝非法日期，
  // 否则非法 expires_at 会让过期检查 NaN 恒 false（永不过期）
  assertValidExpiresAt(expiresAt)

  // 唯一性校验（同画师下码不重复）
  const existing = db.prepare(
    'SELECT id FROM discount_codes WHERE artist_id = ? AND code = ?'
  ).get(artistId, trimmed)
  if (existing) throw new AppError(E.DISCOUNT_CODE_TAKEN)

  const result = db.prepare(`
    INSERT INTO discount_codes (artist_id, code, discount_type, discount_value, max_uses, expires_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(artistId, trimmed, type, discountValue, maxUses ?? null, expiresAt ?? null)

  return db.prepare('SELECT * FROM discount_codes WHERE id = ?').get(Number(result.lastInsertRowid)) as DiscountCode
}

interface UpdateDiscountCodeFields {
  discountValue?: number
  maxUses?: number | null
  expiresAt?: string | null
  enabled?: boolean
}

/** 更新折扣码（码本身不可改，需删了重建） */
export function updateDiscountCode(artistId: number, codeId: number, fields: UpdateDiscountCodeFields): DiscountCode {
  // F0142：校验与全部字段更新必须在同一事务内。此前 discountValue/maxUses 先写、
  // expiresAt 校验在第三步才抛错，失败时留下部分写入（折扣已改但过期时间未改）。
  return db.transaction(() => {
    const code = db.prepare(
      'SELECT * FROM discount_codes WHERE id = ? AND artist_id = ?'
    ).get(codeId, artistId) as DiscountCode | undefined
    if (!code) throw new AppError(E.DISCOUNT_CODE_NOT_FOUND, 404)

    // 先校验全部字段，再统一写入——任一校验失败整批回滚（零部分写入）
    if (fields.discountValue !== undefined) {
      if (code.discount_type === 'percent' && (fields.discountValue <= 0 || fields.discountValue > 100)) {
        throw new AppError(E.VALIDATION, 400, { field: 'discountValue' })
      }
      if (code.discount_type === 'fixed' && fields.discountValue <= 0) {
        throw new AppError(E.VALIDATION, 400, { field: 'discountValue' })
      }
    }
    if (fields.expiresAt !== undefined) {
      // audit-a P2-4: 更新入口同样兜底校验（与 create 对称）
      assertValidExpiresAt(fields.expiresAt)
    }

    if (fields.discountValue !== undefined) {
      db.prepare('UPDATE discount_codes SET discount_value = ? WHERE id = ?').run(fields.discountValue, codeId)
    }
    if (fields.maxUses !== undefined) {
      db.prepare('UPDATE discount_codes SET max_uses = ? WHERE id = ?').run(fields.maxUses, codeId)
    }
    if (fields.expiresAt !== undefined) {
      db.prepare('UPDATE discount_codes SET expires_at = ? WHERE id = ?').run(fields.expiresAt, codeId)
    }
    if (fields.enabled !== undefined) {
      db.prepare('UPDATE discount_codes SET enabled = ? WHERE id = ?').run(fields.enabled ? 1 : 0, codeId)
    }

    return db.prepare('SELECT * FROM discount_codes WHERE id = ?').get(codeId) as DiscountCode
  })()
}

/** 删除折扣码 */
export function deleteDiscountCode(artistId: number, codeId: number): { deleted: boolean } {
  const code = db.prepare(
    'SELECT * FROM discount_codes WHERE id = ? AND artist_id = ?'
  ).get(codeId, artistId) as DiscountCode | undefined
  if (!code) throw new AppError(E.DISCOUNT_CODE_NOT_FOUND, 404)
  db.prepare('DELETE FROM discount_codes WHERE id = ?').run(codeId)
  return { deleted: true }
}

// ─── 客户端验证 + 应用 ───

/**
 * 归一化折扣码过期时刻（毫秒）——审计 #21 条目 9
 *
 * 前端日期选择器 `value-format="YYYY-MM-DD"` 只传日期串，而 `new Date('YYYY-MM-DD')`
 * 按 **UTC 零点**解析：部署在 UTC+8 时它等于本地当天 08:00，于是「有效期到 10-31」的码
 * 在 10-31 早上 8 点就报 DISCOUNT_CODE_EXPIRED，客户和画师都看不懂。
 * 口径对齐公告过期的既有拍板（#8，2026-08-15：到期日当天仍有效，过今天才算过期）。
 *
 * - 纯日期串 `YYYY-MM-DD` → 本地当天 23:59:59.999（覆盖画师选的整个到期日）
 * - 带时间的完整串 → 维持原值精确比较（存量 DATETIME 行、程序写入的整点时间戳不受影响）
 * - 不可解析 → 返回 NaN，由调用侧 fail-closed 当已过期处理
 */
function resolveExpiryInstant(expiresAt: string): number {
  if (/^\d{4}-\d{2}-\d{2}$/.test(expiresAt)) {
    // A03-05: 读路径校验真实日历日（防止 '2026-02-31' 静默进位为 03-03 延长有效期）
    if (!isValidLocalDateString(expiresAt)) return NaN
    const [y, m, d] = expiresAt.split('-').map(Number)
    // 严格保留进程本地时区 23:59:59.999 语义；用 setFullYear 兼容四位小年份
    const dt = new Date(0)
    dt.setFullYear(y, m - 1, d)
    dt.setHours(23, 59, 59, 999)
    return dt.getTime()
  }
  // A03-05: 带时间戳字符串同样校验前导日期段（如 '2026-02-31T12:00:00Z' / '2026-02-31 12:00:00'）
  const datePart = /^(\d{4}-\d{2}-\d{2})[T ]/.exec(expiresAt)
  if (datePart && !isValidLocalDateString(datePart[1])) {
    return NaN
  }
  return new Date(expiresAt).getTime()
}

/**
 * 验证折扣码有效性（客户端下单时调用）
 * 返回折扣码行（有效）或抛错（无效）
 */
export function validateDiscountCode(artistId: number, codeStr: string): DiscountCode {
  const artist = db.prepare('SELECT discount_enabled FROM artists WHERE id = ?').get(artistId) as { discount_enabled: number } | undefined
  if (!artist?.discount_enabled) throw new AppError(E.DISCOUNT_DISABLED)

  const code = db.prepare(
    'SELECT * FROM discount_codes WHERE artist_id = ? AND code = ? AND enabled = 1'
  ).get(artistId, codeStr.trim().toUpperCase()) as DiscountCode | undefined
  if (!code) throw new AppError(E.DISCOUNT_CODE_INVALID)

  // 过期检查（audit-a P2-4 fail-closed）：存量脏数据 expires_at 不可解析时按已过期处理，
  // 杜绝「非法日期 NaN 恒 false」导致永不过期
  if (code.expires_at) {
    const expiryMs = resolveExpiryInstant(code.expires_at)
    if (isNaN(expiryMs) || expiryMs < Date.now()) {
      throw new AppError(E.DISCOUNT_CODE_EXPIRED)
    }
  }

  // 次数检查
  if (code.max_uses != null && code.used_count >= code.max_uses) {
    throw new AppError(E.DISCOUNT_CODE_EXHAUSTED)
  }

  return code
}

/** audit-a P2-4: expiresAt 写入口校验——非 null 且不可解析即拒绝（YYYY-MM-DD 或 ISO 8601） */
function assertValidExpiresAt(expiresAt: string | null | undefined): void {
  if (expiresAt == null) return
  // F0144：JS 的 Date 会把不存在的日历日期静默归一化（2026-02-30 → 03-02、
  // 2026-02-29 → 03-01），仅靠 isNaN 会接受假日期。回拆 y/m/d 用 Date.UTC
  // 往返比对，任何溢出都拒绝；完整时间戳同样先校验其日期段。
  const datePart = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/.exec(expiresAt)
  if (datePart) {
    const y = Number(datePart[1])
    const m = Number(datePart[2])
    const d = Number(datePart[3])
    // setUTCFullYear 而非 Date.UTC：后者把 0-99 年映射到 1900-1999，
    // 会让 '0099-02-28' 这类合法四位年份被误判。
    const utc = new Date(0)
    utc.setUTCFullYear(y, m - 1, d)
    utc.setUTCHours(0, 0, 0, 0)
    if (utc.getUTCFullYear() !== y || utc.getUTCMonth() !== m - 1 || utc.getUTCDate() !== d) {
      throw new AppError(E.VALIDATION, 400, { field: 'expiresAt', message: '过期时间格式无效（不存在的日历日期）' })
    }
  }
  if (isNaN(new Date(expiresAt).getTime())) {
    throw new AppError(E.VALIDATION, 400, { field: 'expiresAt', message: '过期时间格式无效（须为 YYYY-MM-DD 或 ISO 8601）' })
  }
}

/**
 * 计算折扣金额（分）
 * 先倍率后折扣（REQ-023 已定）：折扣基于倍率后的总价
 * percent: 总价 × (discountValue / 100)，向下取整
 * fixed: discountValue 元 → 分，不超过总价
 */
export function computeDiscountCents(code: DiscountCode, totalPriceCents: number): number {
  if (code.discount_type === 'percent') {
    // SRV-17：折扣码 percent 向下取整（保守，绝不多减）。注意 shared/receipt/totals.ts 的小票折扣用 Math.round，
    // 两者口径不同属有意——折扣码用于下单计价、小票是画师手动出具的对账单，属独立子系统，差 ≤1 分无资金损坏，勿顺手统一。
    return Math.floor(totalPriceCents * code.discount_value / 100)
  }
  // XEND-12: fixed 元 → 分走服务端金额单一事实源（镜像 shared/src/utils/money.ts 的 yuanToCents）。
  // 原 Math.round(discount_value*100) 对 1.005 等三位小数会 IEEE754 截断成 100 分，
  // 而前端 orderFormDiscount.ts 用 yuanToCents 报 101 分 → 报价/实扣差 1 分（资金口径）。
  const fixedCents = yuanToCents(code.discount_value)
  return Math.min(fixedCents, totalPriceCents)
}

/**
 * 递增使用次数（下单成功后调用）
 *
 * F0080 服务侧（与 t6 的 v32 CHECK 约束协作）：此前 validateDiscountCode 校验
 * used_count < max_uses 与本函数自增分离，并发/重入下可超额使用。改为单条条件
 * UPDATE——只有当 max_uses 为空或未用尽时才 +1，changes=0 即判超额并抛错，
 * 校验与自增收进同一条原子 SQL。调用方无需改（成功仍是 void，失败抛错）。
 */
export function incrementUsage(codeId: number): void {
  const result = db.prepare(
    `UPDATE discount_codes SET used_count = used_count + 1
     WHERE id = ? AND (max_uses IS NULL OR used_count < max_uses)`
  ).run(codeId)
  if (result.changes !== 1) throw new AppError(E.DISCOUNT_CODE_EXHAUSTED)
}

// ─── 画师偏好：折扣开关 ───

/** 获取折扣开关状态 */
export function getDiscountEnabled(artistId: number): boolean {
  const row = db.prepare('SELECT discount_enabled FROM artists WHERE id = ?').get(artistId) as { discount_enabled: number } | undefined
  return !!row?.discount_enabled
}

/** 设置折扣开关 */
export function setDiscountEnabled(artistId: number, enabled: boolean): void {
  db.prepare('UPDATE artists SET discount_enabled = ? WHERE id = ?').run(enabled ? 1 : 0, artistId)
}
