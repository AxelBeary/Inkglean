// v90 迁移测试：orders 三新列（order_timezone / buyer_expected_date / confirmed_delivery_date）
// + 日期变更历史表 order_date_events（REQ-045 W7A）
//
// 判据口径（issue #118 规矩）：必须走**真实入口** initDatabase（含 schema_migrations 版本行
// 写入），禁止直调 migration.up() —— 只直调无法证明「真被链登记/真写了版本行/新老库同径」。
//
// 覆盖：
//   - 迁移链登记（有且仅有一个 v90，名为 order_timezone_and_date_events）
//   - 真实 initDatabase 后 schema_migrations 有 version=90 行
//   - orders 三新列存在、TEXT、可空、默认 NULL
//   - order_date_events 表存在、8 列、索引 idx_order_date_events_order(order_id, id) 就位
//   - 幂等：已应用 v90 的库再跑 initDatabase 不抛、列不重复、表不长第二份
//   - 老单默认 NULL（不补造历史）；order_date_events 老库升级补建
import { describe, it, expect } from 'vitest'
import Database from 'better-sqlite3'
// 先拉起共享模块图（connection → init → migrate → migrations/index），再开临时内存库——
// 范式同 migration-v89.test.ts，避免循环求值撞迁移链的版本升序断言。
import { db } from './setup.js'
import { initDatabase, MIGRATIONS } from '../src/db/init.js'

interface VersionRow {
  version: number
  name: string
}

interface ColumnRow {
  name: string
  type: string
  notnull: number
  dflt_value: string | null
  pk: number
}

interface IndexRow {
  name: string
}

const VERSION = 90
const NAME = 'order_timezone_and_date_events'

function versions(database: Database.Database): VersionRow[] {
  return database.prepare('SELECT version, name FROM schema_migrations WHERE version = ?').all(VERSION) as VersionRow[]
}

function columns(database: Database.Database, table: string): ColumnRow[] {
  return database.prepare(`PRAGMA table_info(${table})`).all() as ColumnRow[]
}

function seedArtist(database: Database.Database, subdomain: string): number {
  const r = database.prepare(
    "INSERT INTO artists (qq_number, name, subdomain, artist_code, status) VALUES (?, ?, ?, ?, 'open')"
  ).run('9' + subdomain, 'x', subdomain, subdomain.toUpperCase())
  return Number(r.lastInsertRowid)
}

function seedOrder(database: Database.Database, artistId: number, orderNo: string): number {
  const r = database.prepare(
    'INSERT INTO orders (order_no, artist_id, client_qq, priority, status, source, queue_zone) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(orderNo, artistId, '88888', 'medium', 'pending', 'self', 'formal')
  return Number(r.lastInsertRowid)
}

describe('迁移 v90: 订单时区 + 三轨日期 + order_date_events（REQ-045 W7A）', () => {
  it('TC-V90-00: 迁移链登记——MIGRATIONS 有且仅有一个 v90，名为 order_timezone_and_date_events，严格升序', () => {
    const v90 = MIGRATIONS.filter(m => m.version === VERSION)
    expect(v90).toHaveLength(1)
    expect(v90[0].name).toBe(NAME)
    expect(MIGRATIONS[MIGRATIONS.length - 1].version).toBeGreaterThanOrEqual(VERSION)
    expect(MIGRATIONS.every((m, i) => i === 0 || m.version > MIGRATIONS[i - 1].version)).toBe(true)
  })

  it('TC-V90-01: 真实入口 initDatabase 跑完后 schema_migrations 有 v90 行（不是直调 up）', () => {
    const rows = versions(db)
    expect(rows).toHaveLength(1)
    expect(rows[0].name).toBe(NAME)

    const fresh = new Database(':memory:')
    initDatabase(fresh)
    expect(versions(fresh)).toHaveLength(1)
    fresh.close()
  })

  it('TC-V90-02: orders 三新列存在、TEXT、可空、默认 NULL', () => {
    const fresh = new Database(':memory:')
    initDatabase(fresh)
    for (const col of ['order_timezone', 'buyer_expected_date', 'confirmed_delivery_date']) {
      const info = columns(fresh, 'orders').find(c => c.name === col)
      expect(info, `orders.${col} 应存在`).toBeTruthy()
      expect(info!.type).toBe('TEXT')
      expect(info!.notnull, `${col} 应可空`).toBe(0)
      // SQLite 对 `TEXT DEFAULT NULL` 在 PRAGMA table_info 返回字面量 'NULL'（不写 DEFAULT 返回 null）
      expect(info!.dflt_value === null || info!.dflt_value === 'NULL', `${col} 默认值应为 NULL`).toBe(true)
    }
    fresh.close()
  })

  it('TC-V90-03: order_date_events 表结构 8 列 + 索引 (order_id, id) 就位', () => {
    const fresh = new Database(':memory:')
    initDatabase(fresh)
    const cols = columns(fresh, 'order_date_events')
    expect(cols.map(c => c.name)).toEqual([
      'id', 'order_id', 'field', 'actor_role', 'old_value', 'new_value', 'note', 'order_timezone', 'created_at'
    ])
    expect(cols.find(c => c.name === 'id')!.pk).toBe(1)
    expect(cols.find(c => c.name === 'order_id')!.notnull).toBe(1)
    expect(cols.find(c => c.name === 'field')!.notnull).toBe(1)
    expect(cols.find(c => c.name === 'actor_role')!.notnull).toBe(1)

    const idx = fresh.prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='order_date_events'").all() as IndexRow[]
    expect(idx.map(i => i.name)).toContain('idx_order_date_events_order')
    const info = fresh.prepare("PRAGMA index_info('idx_order_date_events_order')").all() as Array<{ name: string }>
    expect(info.map(i => i.name)).toEqual(['order_id', 'id'])
    fresh.close()
  })

  it('TC-V90-04: 老单默认 NULL——升级后新列全部为空，不补造历史', () => {
    const fresh = new Database(':memory:')
    initDatabase(fresh)
    const artistId = seedArtist(fresh, 'v90legacy')
    const orderId = seedOrder(fresh, artistId, 'V90-OLD-0001')
    const row = fresh.prepare(
      'SELECT order_timezone, buyer_expected_date, confirmed_delivery_date FROM orders WHERE id = ?'
    ).get(orderId) as { order_timezone: string | null; buyer_expected_date: string | null; confirmed_delivery_date: string | null }
    expect(row.order_timezone).toBeNull()
    expect(row.buyer_expected_date).toBeNull()
    expect(row.confirmed_delivery_date).toBeNull()
    // 老单无任何日期变更历史（迁移不回填）
    const n = fresh.prepare('SELECT COUNT(*) AS c FROM order_date_events WHERE order_id = ?').get(orderId) as { c: number }
    expect(n.c).toBe(0)
    fresh.close()
  })

  it('TC-V90-05: 升级路径——已应用到 v89 但无新列/新表的老库，initDatabase 补齐并写 v90 行', () => {
    const legacy = new Database(':memory:')
    legacy.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at DATETIME DEFAULT CURRENT_TIMESTAMP)')
    const mark = legacy.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)')
    for (const m of MIGRATIONS) {
      if (m.version < VERSION) mark.run(m.version, m.name)
    }
    expect(columns(legacy, 'orders').some(c => c.name === 'order_timezone')).toBe(false)
    expect(legacy.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='order_date_events'").get()).toBeUndefined()

    expect(() => initDatabase(legacy)).not.toThrow()
    expect(columns(legacy, 'orders').some(c => c.name === 'order_timezone')).toBe(true)
    expect(columns(legacy, 'orders').some(c => c.name === 'buyer_expected_date')).toBe(true)
    expect(columns(legacy, 'orders').some(c => c.name === 'confirmed_delivery_date')).toBe(true)
    expect(legacy.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='order_date_events'").get()).toBeDefined()
    expect(versions(legacy)).toHaveLength(1)
    legacy.close()
  })

  it('TC-V90-06: 幂等——已应用 v90 的库再跑 initDatabase 不抛，版本行仍是 1 行、列不重复、表结构不变', () => {
    const fresh = new Database(':memory:')
    initDatabase(fresh)
    const orderColsBefore = columns(fresh, 'orders').map(c => c.name)
    expect(() => initDatabase(fresh)).not.toThrow()
    expect(versions(fresh)).toHaveLength(1)
    expect(columns(fresh, 'orders').map(c => c.name)).toEqual(orderColsBefore)
    expect(columns(fresh, 'order_date_events')).toHaveLength(9)
    fresh.close()
  })
})
