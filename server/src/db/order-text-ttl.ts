import type Database from 'better-sqlite3'
import db from './connection.js'

/**
 * 订单隐私数据 TTL（隐私政策「五、保存期限」承诺的实现）
 *
 * 隐私政策原文（web/src/locales/zh-CN.ts，中英成对）：
 *   「订单完成后 90 天内，删除订单需求文本与参考图。」
 *
 * 为什么单独成文件：PR #126 审计（D:/inkglean-review/reports/pr126.md BLOCKER-2）发现
 * 这句承诺当时**全仓零实现**（grep purge / completed_at.*90 = 0 命中）。本模块提供实现，
 * 并把 SQL 独立出来以便用内存库做路径级回归（gcDatabaseTtl 走全局单例，测不了）。
 *
 * A01-01 + A03-01（2026-12-05）：
 *   在原有清空 orders.description / client_name 的基础上补齐参考图与焦点图引用清理，
 *   并用 COALESCE(completed_at, updated_at, created_at) 兜底历史 completed_at IS NULL 取消单：
 *   · order_references  —— 删除到期终态单的参考图关联行（仅删到期单，不影响其他活跃单对同路径的引用）
 *   · reference_uploads —— 删除到期终态单的参考图登记行（失去 DB 引用后由孤儿回收接手物理文件）
 *   · orders.description / client_name / focus_image_path → NULL，focus_image_mode → 'off'
 * 不动：order_no / 金额 / 状态 / 时间 / 报价快照（账务留存「不少于 3 年」是同一节另一条，
 * 两者不冲突）、已交付成品（deliverables）。
 *
 * 只处理终态（done/delivered/cancelled）且到期满 ttlDays 的单：进行中订单的需求文本与参考图
 * 是生产必需，提前清掉会让画师看不到客户要什么。
 *
 * 幂等：清空/删行后再跑 WHERE 不命中。
 */
export const ORDER_TEXT_DEFAULT_TTL_DAYS = 90

export interface OrderTextPurgeResult {
  cleared: number
  referencesDeleted: number
  referenceUploadsDeleted: number
}

const PURGE_CHUNK_SIZE = 500

/** 在给定连接上执行清理（便于测试传入内存库） */
export function purgeOrderTextOn(conn: Database.Database, ttlDays: number): OrderTextPurgeResult {
  const cutoffOffset = `-${ttlDays} days`
  const runPurge = conn.transaction((): OrderTextPurgeResult => {
    // ① 找出到期终态订单 ID（COALESCE 兜底存量 completed_at IS NULL 取消单）
    const expiredRows = conn.prepare(`
      SELECT id
        FROM orders
       WHERE status IN ('done', 'delivered', 'cancelled')
         AND COALESCE(completed_at, updated_at, created_at) < datetime('now', ?)
         AND (
           description IS NOT NULL
           OR client_name IS NOT NULL
           OR focus_image_path IS NOT NULL
           OR EXISTS (SELECT 1 FROM order_references r WHERE r.order_id = orders.id)
           OR EXISTS (SELECT 1 FROM reference_uploads u WHERE u.order_id = orders.id)
         )
    `).all(cutoffOffset) as Array<{ id: number }>

    if (expiredRows.length === 0) {
      return { cleared: 0, referencesDeleted: 0, referenceUploadsDeleted: 0 }
    }

    let referencesDeleted = 0
    let referenceUploadsDeleted = 0
    let cleared = 0

    for (let i = 0; i < expiredRows.length; i += PURGE_CHUNK_SIZE) {
      const chunkIds = expiredRows.slice(i, i + PURGE_CHUNK_SIZE).map(row => row.id)
      const placeholders = chunkIds.map(() => '?').join(', ')

      // ② 删除到期终态单的 order_references（跨单复用时其他订单的关联行不受影响）
      referencesDeleted += conn.prepare(
        `DELETE FROM order_references WHERE order_id IN (${placeholders})`
      ).run(...chunkIds).changes

      // ③ 删除到期终态单的 reference_uploads（让孤儿回收按 72h 窗口接手物理文件）
      referenceUploadsDeleted += conn.prepare(
        `DELETE FROM reference_uploads WHERE order_id IN (${placeholders})`
      ).run(...chunkIds).changes

      // ④ 清空到期终态单的需求文本、客户姓名与焦点图引用
      cleared += conn.prepare(`
        UPDATE orders
           SET description = NULL,
               client_name = NULL,
               focus_image_path = NULL,
               focus_image_mode = 'off'
         WHERE id IN (${placeholders})
           AND (description IS NOT NULL OR client_name IS NOT NULL OR focus_image_path IS NOT NULL)
      `).run(...chunkIds).changes
    }

    return { cleared, referencesDeleted, referenceUploadsDeleted }
  })

  return runPurge()
}

/** 生产入口：走全局单例连接 */
export function purgeOrderText(ttlDays: number = ORDER_TEXT_DEFAULT_TTL_DAYS): OrderTextPurgeResult {
  return purgeOrderTextOn(db, ttlDays)
}
