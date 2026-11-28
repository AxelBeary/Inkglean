import type Database from 'better-sqlite3'
import db from './connection.js'

/**
 * 订单需求文本 TTL（隐私政策「五、保存期限」承诺的实现）
 *
 * 隐私政策原文（web/src/locales/zh-CN.ts，中英成对）：
 *   「订单完成后 90 天内，删除订单需求文本与参考图。」
 *
 * 为什么单独成文件：PR #126 审计（D:/inkglean-review/reports/pr126.md BLOCKER-2）发现
 * 这句承诺当时**全仓零实现**（grep purge / completed_at.*90 = 0 命中）。对外文书里写一个
 * 可被逐条核验的删除时限却不实现，属虚假陈述。本模块补上实现，并把 SQL 独立出来
 * 以便用内存库做路径级回归（gcDatabaseTtl 走全局单例，测不了）。
 *
 * 边界（刻意保守，只清「可识别到客户个人」的内容，不动订单本体）：
 *   · orders.description   —— 客户自由文本，最可能含个人信息
 *   · orders.client_name   —— 客户姓名
 * 不动：order_no / 金额 / 状态 / 时间 / 报价快照（账务留存「不少于 3 年」是同一节另一条，
 * 两者不冲突）、已交付成品（deliverables）。
 *
 * 只处理终态（done/delivered/cancelled）且 completed_at 非空的单：进行中订单的需求文本
 * 是生产必需，提前清掉会让画师看不到客户要什么。
 *
 * 幂等：置 NULL 后再跑 WHERE 不命中。
 */
export const ORDER_TEXT_DEFAULT_TTL_DAYS = 90

export interface OrderTextPurgeResult {
  cleared: number
}

/** 在给定连接上执行清理（便于测试传入内存库） */
export function purgeOrderTextOn(conn: Database.Database, ttlDays: number): OrderTextPurgeResult {
  const cleared = conn.prepare(`
    UPDATE orders
       SET description = NULL, client_name = NULL
     WHERE status IN ('done', 'delivered', 'cancelled')
       AND completed_at IS NOT NULL
       AND completed_at < datetime('now', ?)
       AND (description IS NOT NULL OR client_name IS NOT NULL)
  `).run(`-${ttlDays} days`).changes
  return { cleared }
}

/** 生产入口：走全局单例连接 */
export function purgeOrderText(ttlDays: number = ORDER_TEXT_DEFAULT_TTL_DAYS): OrderTextPurgeResult {
  return purgeOrderTextOn(db, ttlDays)
}
