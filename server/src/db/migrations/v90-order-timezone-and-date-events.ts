/**
 * v90: 订单时区 + 三轨日期列 + 真实日期变更历史表（REQ-045 W7A）
 *
 * 平台拍板（REQ-045 订单时区）：
 *   - 每笔订单的日历日按该单**明确记录**的时区计算显示；缺失 = 时区未确认，
 *     只呈现原始日期事实，绝不从服务器/设备时区推断。
 *   - 三轨日期互相独立：deadline（画师截稿）不可覆盖 buyer_expected_date（买家期望）
 *     与 confirmed_delivery_date（双方确认交付），任何写路径都不得越轨串写。
 *
 * 严禁重建 orders / order_activity_logs（v35 事故纪律）：三列一律
 * PRAGMA table_info 幂等补列（与 v77/v80/v81 同款守卫），重复执行不报错。
 * 全部 TEXT DEFAULT NULL——老单保持 NULL，**不补造历史**：日期变更历史从 v90
 * 起只记真实发生的变更（order_date_events），迁移不回填虚构行。
 *
 * order_date_events 是**事实流水**（谁在何时把哪个日期字段从什么改成什么），
 * 不是 order_activity_logs（六类 CHECK 冻结的画师操作日志）的替代——
 * 两者语义不同、表各自独立，v35 的 CHECK 约束一条不动。
 * 索引 (order_id, id)：按单取全史按 id 升序，(order_id, id) 前缀即可覆盖。
 */
import type { ColumnInfo, Migration } from './types.js'

export const migration: Migration = {
  version: 90,
  name: 'order_timezone_and_date_events',
  up(database) {
    // 日期变更历史表：只记真实发生的变更，迁移不回填
    database.exec(`
      CREATE TABLE IF NOT EXISTS order_date_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id INTEGER NOT NULL,
        field TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        old_value TEXT,
        new_value TEXT,
        note TEXT,
        order_timezone TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_order_date_events_order ON order_date_events(order_id, id);
    `)

    /** 幂等加列：列已存在则跳过（老库升级补齐；新库 schema.ts 建表后同样走本链补齐） */
    const addIfMissing = (table: string, column: string, ddl: string): void => {
      const cols = database.prepare(`PRAGMA table_info(${table})`).all() as ColumnInfo[]
      if (!cols.some(c => c.name === column)) {
        database.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`)
      }
    }
    addIfMissing('orders', 'order_timezone', 'order_timezone TEXT DEFAULT NULL')
    addIfMissing('orders', 'buyer_expected_date', 'buyer_expected_date TEXT DEFAULT NULL')
    addIfMissing('orders', 'confirmed_delivery_date', 'confirmed_delivery_date TEXT DEFAULT NULL')
  }
}
