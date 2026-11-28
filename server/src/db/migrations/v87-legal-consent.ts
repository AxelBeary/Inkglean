import type { ColumnInfo, Migration } from './types.js'

/**
 * v87: 同意记录（合规整改 legal-audit-20261128 · 契约 §0.4）
 *
 * 需求：下单（客户自助）与画师邀请入驻时，取得「已满 18 周岁 + 同意《服务条款》《隐私政策》」
 * 与「信息出境单独同意」（PIPL 39 条）的事后证据：版本号、服务端同意时刻、文案语种。
 *
 * 契约（冻结，别改）：
 * - **8 列**：orders 与 artists 各 4 列，全 `TEXT NULL`、无默认、无 NOT NULL。
 *   纯 ALTER ADD COLUMN 在 SQLite 是 O(1) 元数据操作，不重建表、不回填；
 *   写 `NOT NULL DEFAULT` 会给存量行回填一个假事实（等于伪造同意）并触发全表重写。
 * - **orders 的四列（agreement_version / agreed_at / cross_border_agreed_at / consent_locale）
 *   故意不进 schema.ts，理由同 v80/v81，勿顺手补全**：v50 的 orders 重建按
 *   `PRAGMA table_info(orders)` 的「当前列清单」抄进手写固定列定义的 orders_new，
 *   schema 提前带新列会在 v50 处报「orders_new has no column named ...」；而
 *   `tests/setup.ts` 在 import 阶段就建库 → 全部测试文件 import 期全红。
 *   新装库与老库都由本迁移补齐（下面的 PRAGMA 守卫幂等），两条路径终态一致
 *   （audit-batch-f-ddl-consistency 锁死）。
 * - **artists 四列已写进 schema.ts**（v38 是「原表 SQL 重建 + 动态列清单」，不会踩 v50 的坑），
 *   所以这里必须先 `PRAGMA table_info` 守卫再 ALTER，否则新装库直接 `duplicate column name`。
 * - 时间列一律由建单/建号那条 INSERT 里的 `CURRENT_TIMESTAMP` 写入
 *   （SQLite 格式 `YYYY-MM-DD HH:MM:SS`，UTC），**不接受客户端时间、不用 toISOString()**：
 *   `'T'`(0x54) > `' '`(0x20)，跨格式字符串比较会把「先传图后同意」的先后算错。
 * - **不声明 noTransaction**：noTransaction 是给 v38/v50 这类重建表用的（会临时 COMMIT 释放锁），
 *   纯加列声明它只会白丢原子性（迁移链本就在 BEGIN IMMEDIATE 内）。
 * - 存量订单/画师（v84 及更早）四列全 NULL = 「未记录」，不是「不同意」；
 *   画师代录单（source='manual'）同样留 NULL——代录不等于客户同意，平台不代签。
 */
export const migration: Migration = {
  version: 87,
  name: 'legal_consent',
  up(database) {
    /** 幂等加列：列已存在则跳过（新装库 artists 由 schema.ts 建表已含；老库升级补齐） */
    const addIfMissing = (table: string, column: string): void => {
      const cols = database.prepare(`PRAGMA table_info(${table})`).all() as ColumnInfo[]
      if (!cols.some(c => c.name === column)) {
        database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT NULL`)
      }
    }

    for (const table of ['orders', 'artists']) {
      addIfMissing(table, 'agreement_version')
      addIfMissing(table, 'agreed_at')
      addIfMissing(table, 'cross_border_agreed_at')
      addIfMissing(table, 'consent_locale')
    }
  }
}
