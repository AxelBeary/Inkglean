import { describe, it, expect, afterEach } from 'vitest'
import type Database from 'better-sqlite3'
import { db } from './setup.js'
import { initDatabase } from '../src/db/init.js'
import { MIGRATIONS } from '../src/db/migrations/index.js'
import {
  preTargetDb, buildPreTarget, isApplied, replayVersion, tableExists, columnNames, ALL_VERSIONS
} from './migration-real-entry.js'

/**
 * v88: artist_showcase（门户展示位）专属迁移回归
 *
 * 卡 t-mwzxgd9c-6w0kr6 验收第 1 条：「v88 迁移 + schema.ts 基线同步；可从 v86 干净升级且重复执行幂等」。
 *
 * 【issue #117 判据】不直调 `migration.up(mem)`——那会绕开 initDatabase 的版本调度语义
 * （schema_migrations 版本行 / per-migration 原子事务），直调绿的用例在生产路径上可能零效果。
 * 本文件统一走 `preTargetDb(88, revert)`：以 schema 基线起库 → 手术回 v87 前夜形态 →
 * 预置其余版本行 → 让真实调度器自己跑到 v88。
 *
 * ⚠ 版本号避让：**v87 号段已被下游 PR #126（法律合规 v87-legal-consent）预留**，
 * 本批顺延 v88。故「从 v86 干净升级」在本仓的等价形态是「预置到 v86，调度器跳过空的 v87
 * 直接跑 v88」——v87 缺席不影响升序断言（断言只比相邻元素，87→88 仍严格递增）。
 */

const SHOWCASE = 'artist_showcase'
const openedDbs: Database.Database[] = []

afterEach(() => {
  for (const d of openedDbs.splice(0)) {
    try { d.close() } catch { /* 已关闭 */ }
  }
})

/** 索引清单 */
function indexNames(database: Database.Database, table: string): string[] {
  return (database.prepare(
    'SELECT name FROM sqlite_master WHERE type = ? AND tbl_name = ?'
  ).all('index', table) as Array<{ name: string }>).map(r => r.name)
}

/** 唯一索引清单（PRAGMA index_list 的 unique 位） */
function uniqueIndexes(database: Database.Database, table: string): string[] {
  return (database.prepare(`PRAGMA index_list(${table})`).all() as Array<{ name: string; unique: number }>)
    .filter(i => i.unique === 1)
    .map(i => i.name)
}

describe('v88: artist_showcase 迁移回归', () => {
  it('TC-SHOWCASE-01: 共享库已应用 v88，表结构/唯一索引/外键与契约一致', () => {
    expect(isApplied(db, 88)).toBe(true)
    expect(tableExists(db, SHOWCASE)).toBe(true)
    expect(columnNames(db, SHOWCASE)).toEqual(['artist_id', 'sort_order', 'created_at'])

    // sort_order 唯一（禁止并列）——管理员手工拖出的次序必须是全序
    expect(uniqueIndexes(db, SHOWCASE)).toContain('artist_showcase_sort_order_uniq')
    expect(indexNames(db, SHOWCASE)).toContain('artist_showcase_sort_order_uniq')

    // artist_id 既是主键又是外键（ON DELETE CASCADE）
    const fks = db.prepare(`PRAGMA foreign_key_list(${SHOWCASE})`).all() as Array<{ table: string; from: string; on_delete: string }>
    expect(fks).toHaveLength(1)
    expect(fks[0].table).toBe('artists')
    expect(fks[0].from).toBe('artist_id')
    expect(fks[0].on_delete).toBe('CASCADE')

    // 主键列（artist_id 一画师至多一行）
    const cols = db.prepare(`PRAGMA table_info(${SHOWCASE})`).all() as Array<{ name: string; pk: number; notnull: number }>
    expect(cols.find(c => c.name === 'artist_id')?.pk).toBe(1)
    // sort_order NOT NULL（没有排序位的展示位行毫无意义）
    expect(cols.find(c => c.name === 'sort_order')?.notnull).toBe(1)
  })

  it('TC-SHOWCASE-02: 可从 v86 干净升级——调度器自己跑 v88，表建出来且 v88 版本行由它写回', () => {
    // 退回「v88 前夜」：schema 基线里本表已由本批同步建好，故必须先 DROP 掉才算真·前夜形态。
    // 不 DROP 的话 CREATE TABLE IF NOT EXISTS 会静默成功，用例就测不出「迁移真的建了表」（假绿）。
    const mem = preTargetDb(88, d => {
      d.exec(`DROP TABLE IF EXISTS ${SHOWCASE}`)
      if (tableExists(d, SHOWCASE)) throw new Error('夹具未退回 v87 前夜形态：artist_showcase 仍然存在')
      // 老库存量画师：升级后必须一条不丢
      d.exec("INSERT INTO artists (qq_number, name, subdomain) VALUES ('88001', '展示位画师', 'showcase-artist')")
    })
    openedDbs.push(mem)

    expect(isApplied(mem, 88), 'v88 版本行应由调度器写入').toBe(true)
    expect(tableExists(mem, SHOWCASE)).toBe(true)
    expect(columnNames(mem, SHOWCASE)).toEqual(['artist_id', 'sort_order', 'created_at'])
    expect(uniqueIndexes(mem, SHOWCASE)).toContain('artist_showcase_sort_order_uniq')
    // 存量数据零丢失
    expect((mem.prepare('SELECT COUNT(*) AS n FROM artists').get() as { n: number }).n).toBe(1)
  })

  it('TC-SHOWCASE-03: 重复执行幂等——撤掉 v88 版本行让调度器原样再跑一次不抛错、不重复建索引', () => {
    const mem = preTargetDb(88, d => {
      d.exec(`DROP TABLE IF EXISTS ${SHOWCASE}`)
    })
    openedDbs.push(mem)

    const before = indexNames(mem, SHOWCASE).filter(n => n === 'artist_showcase_sort_order_uniq')
    expect(before).toHaveLength(1)

    // 幂等复验：只撤 v88 版本行 → initDatabase 重放 v88（表与索引都已在）
    expect(replayVersion(mem, 88), 'v88 版本行应被重新写回').toBe(true)
    expect(tableExists(mem, SHOWCASE)).toBe(true)
    // 索引不会重复（同名的 IF NOT EXISTS），仍是一条
    expect(indexNames(mem, SHOWCASE).filter(n => n === 'artist_showcase_sort_order_uniq')).toHaveLength(1)

    // 再直接跑一次 initDatabase（模拟重启）：依旧不抛错、索引不重复
    expect(() => initDatabase(mem)).not.toThrow()
    expect(indexNames(mem, SHOWCASE).filter(n => n === 'artist_showcase_sort_order_uniq')).toHaveLength(1)
  })

  it('TC-SHOWCASE-04: 唯一约束真的生效——并列排序位被库层拒绝', () => {
    const mem = preTargetDb(88, d => { d.exec(`DROP TABLE IF EXISTS ${SHOWCASE}`) })
    openedDbs.push(mem)
    mem.exec("INSERT INTO artists (qq_number, name, subdomain) VALUES ('88002', 'A画师', 'showcase-a')")
    mem.exec("INSERT INTO artists (qq_number, name, subdomain) VALUES ('88003', 'B画师', 'showcase-b')")

    mem.prepare('INSERT INTO artist_showcase (artist_id, sort_order) VALUES (?, ?)').run(1, 0)
    // 第二条给同一个 sort_order → 必须被唯一索引拒绝（管理员手工排序不允许并列）
    expect(() =>
      mem.prepare('INSERT INTO artist_showcase (artist_id, sort_order) VALUES (?, ?)').run(2, 0)
    ).toThrow(/UNIQUE constraint failed/i)

    // 同 artist_id 再插一次 → 主键冲突（一画师至多一行）
    expect(() =>
      mem.prepare('INSERT INTO artist_showcase (artist_id, sort_order) VALUES (?, ?)').run(1, 1)
    ).toThrow(/UNIQUE constraint failed/i)
  })

  it('TC-SHOWCASE-05: ON DELETE CASCADE——画师物理删时展示位一并消失', () => {
    const mem = preTargetDb(88, d => { d.exec(`DROP TABLE IF EXISTS ${SHOWCASE}`) })
    openedDbs.push(mem)
    mem.exec("INSERT INTO artists (qq_number, name, subdomain) VALUES ('88004', 'C画师', 'showcase-c')")
    mem.prepare('INSERT INTO artist_showcase (artist_id, sort_order) VALUES (?, ?)').run(1, 0)
    expect((mem.prepare('SELECT COUNT(*) AS n FROM artist_showcase').get() as { n: number }).n).toBe(1)

    // better-sqlite3 默认 foreign_keys 关；preTargetDb/buildPreTarget 显式开了 ON，
    // 这里再断言一次前置，避免「CASCADE 假绿其实是 FK 没开」
    expect(mem.pragma('foreign_keys', { simple: true })).toBe(1)
    mem.prepare('DELETE FROM artists WHERE id = ?').run(1)
    expect((mem.prepare('SELECT COUNT(*) AS n FROM artist_showcase').get() as { n: number }).n).toBe(0)
  })

  it('TC-SHOWCASE-06: 迁移链升序唯一，v88 在链上且不是终态（v87=合规、v89=画师悄悄话）', () => {
    // 严格升序 + 唯一（生产约束：重复/乱序在模块加载期就抛错，这里正向断言一遍）
    for (let i = 1; i < MIGRATIONS.length; i++) {
      expect(MIGRATIONS[i].version).toBeGreaterThan(MIGRATIONS[i - 1].version)
    }
    // 合批口径（2026-11-29）：v87=#126 法律合规 / v88=本卡 / v89=B7 画师悄悄话。
    // 本断言不再要求 v88 是链尾——否则每加一条迁移都要回来改这里；升序唯一性由上面那个
    // 循环 + migrations/index.ts 的构建期断言双重保证，链尾具体号不是本卡验收对象。
    expect(ALL_VERSIONS).toContain(88)
    const i88 = MIGRATIONS.findIndex(m => m.version === 88)
    expect(i88).toBeGreaterThanOrEqual(0)
    expect(MIGRATIONS[i88].name).toBe('artist_showcase')
    expect(MIGRATIONS[i88 - 1].version).toBeLessThan(88)
    if (i88 + 1 < MIGRATIONS.length) expect(MIGRATIONS[i88 + 1].version).toBeGreaterThan(88)
  })

  it('TC-SHOWCASE-07: 迁移若真抛错则该版本行不得写入（原子性，防半截账）', () => {
    // 造一个「表被占成不兼容形态」的库：把同名表建成缺列的样子，
    // 此时 CREATE TABLE IF NOT EXISTS 静默跳过（不抛），但唯一索引引用 sort_order 会炸 → 迁移失败。
    // 目的是证明失败时不会留下 v88 版本行（否则下次启动会跳过迁移，库永远缺索引）。
    const mem = buildPreTarget(88, d => {
      d.exec('DROP TABLE IF EXISTS artist_showcase')
      d.exec('CREATE TABLE artist_showcase (artist_id INTEGER PRIMARY KEY)') // 缺 sort_order
    })
    openedDbs.push(mem)

    expect(() => initDatabase(mem)).toThrow()
    expect(isApplied(mem, 88), '迁移失败不得写入版本行').toBe(false)
  })
})
