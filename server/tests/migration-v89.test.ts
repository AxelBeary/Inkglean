// v89 迁移测试：artist_exposure_daily + artists.quiet_note_day（B7「画师悄悄话」）
//
// 判据口径（issue #118 立的规矩）：迁移测试必须走**真实入口** initDatabase（含 schema_migrations
// 版本行写入），**禁止直调 migration.up()** —— 直调绕开「是否真被迁移链登记/执行」「是否真写了
// 版本行」「新装库与升级库是否同径」这三个真正会出事的点，只能证明那个函数本身不抛。
//
// 覆盖：
//   - 真实 initDatabase 后 schema_migrations 有 version=89 行
//   - 表结构 5 列 / 复合主键 / 两处 CHECK（kind 三态、surface 三态）
//   - artists.quiet_note_day 存在、可空、默认 NULL
//   - 升级路径：v88 已应用但无本表的老库 → initDatabase 补建表 + 补列 + 写 v89 行
//   - 幂等：已应用 v89 的库再跑 initDatabase 不抛、版本行仍是 1 行、表不长第二份
//   - ON CONFLICT 累加语义（主键即累加维度）与 ON DELETE CASCADE（画师删则计数随之消失）
import { describe, it, expect } from 'vitest'
import Database from 'better-sqlite3'
// 先拉起共享模块图（connection → init → migrate → migrations/index），再开临时内存库——
// 范式同 migration-v86.test.ts，避免循环求值撞迁移链的版本升序断言。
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

interface SqlRow {
  sql: string
}

const TABLE = 'artist_exposure_daily'
const VERSION = 89

function versions(database: Database.Database): VersionRow[] {
  return database.prepare('SELECT version, name FROM schema_migrations WHERE version = ?').all(VERSION) as VersionRow[]
}

function columns(database: Database.Database, table = TABLE): ColumnRow[] {
  return database.prepare(`PRAGMA table_info(${table})`).all() as ColumnRow[]
}

function indexNames(database: Database.Database): string[] {
  return (database.prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name=?").all(TABLE) as IndexRow[])
    .map(i => i.name)
}

function tableSql(database: Database.Database): string {
  const row = database.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(TABLE) as SqlRow | undefined
  return (row?.sql ?? '').replace(/\s+/g, ' ')
}

function seedArtist(database: Database.Database, subdomain: string): number {
  const r = database.prepare(
    "INSERT INTO artists (qq_number, name, subdomain, artist_code, status) VALUES (?, ?, ?, ?, 'open')"
  ).run('9' + subdomain, 'x', subdomain, subdomain.toUpperCase())
  return Number(r.lastInsertRowid)
}

describe('迁移 v89: artist_exposure_daily + artists.quiet_note_day（B7 悄悄话）', () => {
  it('TC-V89-00: 迁移链登记——MIGRATIONS 里有且仅有一个 v89，名为 artist_exposure_daily', () => {
    const v89 = MIGRATIONS.filter(m => m.version === VERSION)
    expect(v89).toHaveLength(1)
    expect(v89[0].name).toBe('artist_exposure_daily')
    // 链尾随新迁移右移：只要求 v89 之后不再有更小号（升序/唯一由 index.ts 构建期断言保证）。
    // 不锁死「链尾就是 89」——那样每加一条迁移都要回来改这一行（PR #126 已按此口径放宽 v86 断言）。
    expect(MIGRATIONS[MIGRATIONS.length - 1].version).toBeGreaterThanOrEqual(VERSION)
    // 让号证据：v87 属下游 PR #126（法律合规）、v88 属本批 B1（门户展示位），本分支都看不到；
    // 本批只保证自己这一条不撞已合入的链（v86 及以前）。
    expect(MIGRATIONS.every((m, i) => i === 0 || m.version > MIGRATIONS[i - 1].version)).toBe(true)
  })

  it('TC-V89-01: 真实入口 initDatabase 跑完后 schema_migrations 有 v89 行（不是直调 up）', () => {
    const rows = versions(db)
    expect(rows).toHaveLength(1)
    expect(rows[0].name).toBe('artist_exposure_daily')

    const fresh = new Database(':memory:')
    initDatabase(fresh)
    expect(versions(fresh)).toHaveLength(1)
    fresh.close()
  })

  it('TC-V89-02: 表结构 5 列、复合主键 (artist_id, day, kind, surface)、count 非空默认 0', () => {
    const fresh = new Database(':memory:')
    initDatabase(fresh)
    const cols = columns(fresh)
    expect(cols.map(c => c.name)).toEqual(['artist_id', 'day', 'kind', 'surface', 'count'])
    // 复合主键：PRAGMA table_info 的 pk 序号依次为 1..4（不是 id 自增单主键）
    const pkCols = cols.filter(c => c.pk > 0).sort((a, b) => a.pk - b.pk).map(c => c.name)
    expect(pkCols).toEqual(['artist_id', 'day', 'kind', 'surface'])
    for (const name of ['artist_id', 'day', 'kind', 'surface', 'count']) {
      const col = cols.find(c => c.name === name)!
      expect(col.notnull, `${name} 应 NOT NULL`).toBe(1)
    }
    expect(cols.find(c => c.name === 'count')!.dflt_value).toBe('0')
    fresh.close()
  })

  it('TC-V89-03: 两处 CHECK 枚举生效（kind 三态 / surface 三态），非法值被库拒', () => {
    const fresh = new Database(':memory:')
    initDatabase(fresh)
    const sql = tableSql(fresh)
    expect(sql).toContain("CHECK(kind IN ('impression', 'peek', 'visit'))")
    expect(sql).toContain("CHECK(surface IN ('hub', 'list', 'peek'))")

    const artistId = seedArtist(fresh, 'v89check')
    const insert = fresh.prepare('INSERT INTO artist_exposure_daily (artist_id, day, kind, surface, count) VALUES (?, ?, ?, ?, ?)')
    expect(() => insert.run(artistId, '2026-11-28', 'impression', 'hub', 1)).not.toThrow()
    expect(() => insert.run(artistId, '2026-11-28', 'ghost', 'hub', 1)).toThrow(/CHECK/)
    expect(() => insert.run(artistId, '2026-11-28', 'impression', 'ghost', 1)).toThrow(/CHECK/)
    fresh.close()
  })

  it('TC-V89-04: artists.quiet_note_day 存在、可空、默认 NULL', () => {
    const fresh = new Database(':memory:')
    initDatabase(fresh)
    const col = columns(fresh, 'artists').find(c => c.name === 'quiet_note_day')
    expect(col).toBeTruthy()
    expect(col!.type).toBe('TEXT')
    expect(col!.notnull).toBe(0)
    expect(col!.dflt_value).toBeNull()
    fresh.close()
  })

  it('TC-V89-05: 查询索引就位（day 打头，供 TTL 按日区间删）', () => {
    const fresh = new Database(':memory:')
    initDatabase(fresh)
    expect(indexNames(fresh)).toContain('idx_exposure_daily_day')
    const info = fresh.prepare("PRAGMA index_info('idx_exposure_daily_day')").all() as Array<{ name: string }>
    expect(info.map(i => i.name)).toEqual(['day'])
    fresh.close()
  })

  it('TC-V89-06: 幂等——已应用 v89 的库再跑 initDatabase 不抛，版本行仍是 1 行、列数不变', () => {
    const fresh = new Database(':memory:')
    initDatabase(fresh)
    expect(() => initDatabase(fresh)).not.toThrow()
    expect(versions(fresh)).toHaveLength(1)
    expect(columns(fresh)).toHaveLength(5)
    expect(columns(fresh, 'artists').filter(c => c.name === 'quiet_note_day')).toHaveLength(1)
    fresh.close()
  })

  it('TC-V89-07: 升级路径——v88 已应用但无本表的老库，initDatabase 补建表 + 补列 + 写 v89 行', () => {
    const legacy = new Database(':memory:')
    legacy.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at DATETIME DEFAULT CURRENT_TIMESTAMP)')
    const mark = legacy.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)')
    // 模拟「v87（PR #126 法律合规）+ v88（B1 门户展示位）都已合入」的库：版本行到 88，但没有本表。
    // v87/v88 的文件不在本分支，故用占位名——本用例只验证 89 的增量行为。
    for (const m of MIGRATIONS) {
      if (m.version <= 86) mark.run(m.version, m.name)
    }
    mark.run(87, 'legal_consent')
    mark.run(88, 'portal_showcase')
    expect(legacy.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(TABLE)).toBeUndefined()

    expect(() => initDatabase(legacy)).not.toThrow()
    expect(legacy.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(TABLE)).toBeDefined()
    expect(versions(legacy)).toHaveLength(1)
    expect(columns(legacy, 'artists').some(c => c.name === 'quiet_note_day')).toBe(true)
    legacy.close()
  })

  it('TC-V89-08: ON CONFLICT 累加——同 (画师,日,类型,位置) 二次写入是 count 相加，不是整行替换', () => {
    const fresh = new Database(':memory:')
    initDatabase(fresh)
    const artistId = seedArtist(fresh, 'v89upsert')
    const upsert = fresh.prepare(`
      INSERT INTO artist_exposure_daily (artist_id, day, kind, surface, count)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(artist_id, day, kind, surface) DO UPDATE SET count = count + excluded.count
    `)
    upsert.run(artistId, '2026-11-28', 'impression', 'hub', 3)
    upsert.run(artistId, '2026-11-28', 'impression', 'hub', 4)
    const row = fresh.prepare('SELECT count FROM artist_exposure_daily WHERE artist_id = ?').get(artistId) as { count: number }
    expect(row.count).toBe(7)
    // 换一天 / 换位置各自成行（四维即主键）
    upsert.run(artistId, '2026-11-29', 'impression', 'hub', 1)
    upsert.run(artistId, '2026-11-28', 'impression', 'list', 1)
    const n = fresh.prepare('SELECT COUNT(*) AS c FROM artist_exposure_daily WHERE artist_id = ?').get(artistId) as { c: number }
    expect(n.c).toBe(3)
    fresh.close()
  })

  it('TC-V89-09: ON DELETE CASCADE——画师行被删，其曝光计数随之消失（不留孤儿）', () => {
    const fresh = new Database(':memory:')
    fresh.pragma('foreign_keys = ON')
    initDatabase(fresh)
    const artistId = seedArtist(fresh, 'v89cascade')
    fresh.prepare('INSERT INTO artist_exposure_daily (artist_id, day, kind, surface, count) VALUES (?, ?, ?, ?, ?)')
      .run(artistId, '2026-11-28', 'impression', 'hub', 9)
    expect((fresh.prepare('SELECT COUNT(*) AS c FROM artist_exposure_daily').get() as { c: number }).c).toBe(1)
    fresh.prepare('DELETE FROM artists WHERE id = ?').run(artistId)
    expect((fresh.prepare('SELECT COUNT(*) AS c FROM artist_exposure_daily').get() as { c: number }).c).toBe(0)
    expect(fresh.pragma('foreign_key_check')).toEqual([])
    fresh.close()
  })
})
