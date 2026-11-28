// 崩溃残留启动守卫（issue #119 的「不动历史迁移」替代方案）——路径级回归
//
// 为什么必须有这组用例：
// - issue #117 的教训是「直调 migration.up() 绿、生产入口零效果」。本守卫的真实语义只在
//   initDatabase 这条生产路径上成立（exec(schema) 重建空壳 → BEGIN IMMEDIATE → 守卫 →
//   backfillLegacyAddons → 迁移链），因此**所有场景一律走 initDatabase**，不直调任何迁移/守卫内部步骤。
// - 守卫修的是 issue #119 的完整丢数据链：重建型迁移在 DROP 主表与 RENAME 之间被强杀 →
//   下次启动 schema 把主表重建成 0 行空壳 → v49 只看表存在、不看行数 → 把 `_new`（唯一副本）当
//   陈旧残留删掉。v50 早有行数判据，守卫把它提升为所有 `_new` 残留的启动前置检查。
//
// 四类必测语义（任务书要求的恢复/中止/无残留/空残留）+ 两条加固：
//   TC-CRG-01 恢复：主表 0 行空壳 + `_new` 持唯一副本（v49 真实链路）→ 恢复后 v49 继续跑完
//   TC-CRG-02 恢复：主表不存在 + `_new` 持数据（schema 不覆盖的表）
//   TC-CRG-03 中止：主表与 `_new` 都有数据 → throw、一分数据不删、v49 不标已应用
//   TC-CRG-04 无残留：正常 v49 升级路径 → 守卫零操作、零告警
//   TC-CRG-05 空残留：两边都空 → DROP 无害残留 + warn，v49 正常重建
//   TC-CRG-06 空残留：主表有数据 + `_new` 空 → DROP 残留 + warn，主表数据不动
//   TC-CRG-07 顺序：守卫必须先于 backfillLegacyAddons（历史修复会往空壳插数据，破坏行数判据）
import './setup.js' // 先拉起共享模块图（范式同 migration-v49.test.ts，避免循环求值撞版本升序断言）
import type Database from 'better-sqlite3'
import { describe, it, expect, vi } from 'vitest'
import { initDatabase } from '../src/db/init.js'
import { buildPreTarget, isApplied, columnNames, tableExists } from './migration-real-entry.js'

/**
 * 把基线库手术回 v49 前夜（v48 形态）：
 * - addon_templates 回旧形（pricing_mode，无 kind/max_quantity）
 * - style_addons 回旧形（options_override，无快照列）
 * 其余表沿用基线；并塞一名画师 + 一条旧增项 + 一条关联（与 migration-v49.test.ts 的 revertToV48 同形）。
 */
function revertToV48(d: Database.Database): void {
  d.exec('DROP TABLE IF EXISTS addon_templates')
  d.exec(`
    CREATE TABLE addon_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      artist_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      control_type TEXT NOT NULL DEFAULT 'switch' CHECK(control_type IN ('switch','quantity','radio')),
      pricing_mode TEXT NOT NULL DEFAULT 'fixed' CHECK(pricing_mode IN ('fixed','per_unit','per_option')),
      default_price REAL NOT NULL DEFAULT 0,
      options TEXT,
      unit_label TEXT,
      sort_order INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (artist_id) REFERENCES artists(id) ON DELETE CASCADE
    )
  `)
  d.exec('DROP TABLE IF EXISTS style_addons')
  d.exec(`
    CREATE TABLE style_addons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      art_style_id INTEGER NOT NULL,
      addon_template_id INTEGER NOT NULL,
      is_enabled INTEGER DEFAULT 1,
      price_override REAL,
      options_override TEXT,
      FOREIGN KEY (art_style_id) REFERENCES art_styles(id) ON DELETE CASCADE,
      FOREIGN KEY (addon_template_id) REFERENCES addon_templates(id) ON DELETE CASCADE,
      UNIQUE(art_style_id, addon_template_id)
    )
  `)
  // 前置自检：夹具必须是 v48 形态，否则 v49 会早退 → 断言假绿
  if (columnNames(d, 'addon_templates').includes('kind')) throw new Error('夹具未退回 v48 形态：addon_templates 已有 kind')
  if (columnNames(d, 'style_addons').includes('tpl_kind')) throw new Error('夹具未退回 v48 形态：style_addons 已有 tpl_kind')
  d.exec("INSERT INTO artists (id, qq_number, name, subdomain) VALUES (1, '49001', '崩溃画师', 'crash-artist')")
  d.exec("INSERT INTO art_styles (id, artist_id, name) VALUES (1, 1, '默认')")
  d.exec("INSERT INTO addon_templates (id, artist_id, name, default_price) VALUES (1, 1, '加背景', 50)")
  d.exec('INSERT INTO style_addons (art_style_id, addon_template_id, is_enabled) VALUES (1, 1, 1)')
}

/** v49 真实产物形态的 addon_templates_new（崩溃瞬间唯一数据副本的 DDL） */
const V49_TEMPLATE_NEW_DDL = `
  CREATE TABLE addon_templates_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    artist_id INTEGER,
    name TEXT NOT NULL,
    control_type TEXT NOT NULL DEFAULT 'switch' CHECK(control_type IN ('switch','quantity','radio')),
    pricing_mode TEXT NOT NULL DEFAULT 'fixed' CHECK(pricing_mode IN ('fixed','per_unit','per_option')),
    default_price REAL NOT NULL DEFAULT 0,
    options TEXT,
    unit_label TEXT,
    sort_order INTEGER DEFAULT 0,
    kind TEXT NOT NULL DEFAULT 'add' CHECK(kind IN ('add','multiply')),
    max_quantity INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`

/** 当前库里以 `_new` 结尾的残留表（升序，便于整表断言） */
function residueTables(d: Database.Database): string[] {
  return (d.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>)
    .map(row => row.name)
    .filter(name => name.endsWith('_new'))
    .sort()
}

/** 捕获守卫的 console.warn（守卫用 warn 记录每一处恢复/清理；生产日志可检索） */
function captureWarn(): { warns: string[]; restore: () => void } {
  const warns: string[] = []
  const spy = vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
    warns.push(args.map(arg => String(arg)).join(' '))
  })
  return { warns, restore: () => spy.mockRestore() }
}

describe('崩溃残留启动守卫（issue #119，真实入口 initDatabase）', () => {
  it('TC-CRG-01 (恢复): v49 真实崩溃链路——空壳主表 + _new 唯一副本 → 恢复后 v49 继续跑完，数据不丢', () => {
    const mem = buildPreTarget(49, d => {
      revertToV48(d)
      // 模拟 v49 执行到「CREATE+INSERT _new 后、DROP 主表 后、RENAME 前」被强杀：
      // 主表缺失、addon_templates_new 持唯一数据副本
      d.exec(V49_TEMPLATE_NEW_DDL)
      d.prepare("INSERT INTO addon_templates_new (id, artist_id, name, default_price) VALUES (1, 1, '加背景', 50)").run()
      // 真实顺序里 v49 是先 pragma foreign_keys=OFF 再 DROP；夹具照做，否则 DROP 主表会按 FK
      // ON DELETE CASCADE 把 style_addons 的关联行一起删掉（那是夹具失真，不是被测行为）
      d.pragma('foreign_keys = OFF')
      d.exec('DROP TABLE addon_templates')
      d.pragma('foreign_keys = ON')
    })
    const { warns, restore } = captureWarn()
    try {
      // 守卫在 BEGIN IMMEDIATE 内恢复：DROP schema 重建的 0 行空壳 + RENAME 唯一副本回主表
      expect(() => initDatabase(mem)).not.toThrow()
      expect(residueTables(mem)).toEqual([])
      expect(tableExists(mem, 'addon_templates_new')).toBe(false)

      // 唯一副本完整保留（连旧形 pricing_mode 都还在 → 证明是恢复而非重建空表）
      expect(mem.prepare('SELECT name, pricing_mode FROM addon_templates ORDER BY id').all())
        .toEqual([{ name: '加背景', pricing_mode: 'fixed' }])

      // v49 后续的 style_addons 重建也能跑（旧缺陷正是死在这里的 no such column: at.pricing_mode）
      expect(mem.prepare('SELECT tpl_name, tpl_pricing_mode FROM style_addons').all())
        .toEqual([{ tpl_name: '加背景', tpl_pricing_mode: 'fixed' }])
      expect(isApplied(mem, 49)).toBe(true)

      // 守卫必须明确记录「0 行空壳 → 恢复」这条关键判据（生产可检索）
      expect(warns.some(w => w.includes('0 行空壳') && w.includes('issue #119'))).toBe(true)
    } finally {
      restore()
      mem.close()
    }
  })

  it('TC-CRG-02 (恢复): 主表不存在 + _new 持数据（schema 不覆盖的表）→ RENAME 恢复', () => {
    // schema.ts 只覆盖当前基线表；这里用一个基线外的表，专门走守卫「主表不存在」分支
    const mem = buildPreTarget(49, d => {
      d.exec('CREATE TABLE legacy_widget_new (id INTEGER PRIMARY KEY, label TEXT NOT NULL)')
      d.exec("INSERT INTO legacy_widget_new (id, label) VALUES (7, '旧组件')")
    })
    const { warns, restore } = captureWarn()
    try {
      expect(() => initDatabase(mem)).not.toThrow()
      expect(tableExists(mem, 'legacy_widget_new')).toBe(false)
      expect(tableExists(mem, 'legacy_widget')).toBe(true)
      expect(mem.prepare('SELECT id, label FROM legacy_widget').all()).toEqual([{ id: 7, label: '旧组件' }])
      expect(warns.some(w => w.includes('续 RENAME 恢复') && w.includes('legacy_widget_new'))).toBe(true)
    } finally {
      restore()
      mem.close()
    }
  })

  it('TC-CRG-03 (中止): 主表与 _new 都有数据 → throw 明确错误，绝不删除任何一方', () => {
    const mem = buildPreTarget(49, d => {
      revertToV48(d) // 主表 1 行（崩溃前未被 DROP 的正常态）
      d.exec(V49_TEMPLATE_NEW_DDL)
      d.exec("INSERT INTO addon_templates_new (id, artist_id, name, default_price) VALUES (11, 1, '副本甲', 1), (12, 1, '副本乙', 2)")
    })
    try {
      expect(() => initDatabase(mem)).toThrow(/崩溃残留半态/)
      // 异常半态：任一方都可能是真实数据，守卫无权裁决 → 两张表、三行数据原样
      expect(tableExists(mem, 'addon_templates_new')).toBe(true)
      expect((mem.prepare('SELECT COUNT(*) AS c FROM addon_templates').get() as { c: number }).c).toBe(1)
      expect((mem.prepare('SELECT COUNT(*) AS c FROM addon_templates_new').get() as { c: number }).c).toBe(2)
      // 调度器失败后不得把 v49 记成已应用（否则下次启动永久跳过，半态被固化）
      expect(isApplied(mem, 49)).toBe(false)
    } finally {
      mem.close()
    }
  })


  it('TC-CRG-08 (等价副本·自愈): 主表与 _new 内容相同 → 判定陈旧副本并清理，不 throw（v49 DROP 前窗口）', () => {
    // 【为什么必须有这一条】
    // 守卫原实现的第 5 分支「两侧都有数据 → throw」在 v49 一个**真实可达**的窗口上把
    // 「本来能自愈的启动」变成了「永久启动失败」：
    //   v49 是 noTransaction（:10）、DROP 主表前先 INSERT..SELECT 完成 → 若在「INSERT 完成、
    //   DROP 之前」被杀，物理态就是「主表有数据 + _new 有数据」，且两者内容**完全相同**
    //   （_new 就是主表的逐行拷贝）。v49 自己的 hasMain && hasNew 分支对此的处置是
    //   「主表完好，_new 是陈旧副本，丢弃它」——master 上这条路径能自愈。
    //   guard 一律 throw 等于用「高概率新故障」换「低概率旧故障」（INSERT..SELECT 耗时
    //   远长于 DROP+RENAME 的微秒级）。
    // 本用例钉住修复后的口径：内容等价 → 当陈旧副本清理并 warn；内容不同 → 才 throw（TC-CRG-03）。
    const mem = buildPreTarget(49, d => {
      revertToV48(d) // 主表 1 行（'加背景' 50）
      d.exec(V49_TEMPLATE_NEW_DDL)
      // _new 是主表的逐行拷贝（v49 真实产物：INSERT INTO _new ... SELECT ... FROM 主表）
      d.exec("INSERT INTO addon_templates_new (id, artist_id, name, default_price) VALUES (1, 1, '加背景', 50)")
    })
    const { warns, restore } = captureWarn()
    try {
      expect(() => initDatabase(mem)).not.toThrow()
      // 陈旧副本被清掉，主表数据完好，v49 继续重走重建并写回版本行
      expect(tableExists(mem, 'addon_templates_new')).toBe(false)
      expect(isApplied(mem, 49)).toBe(true)
      expect(mem.prepare('SELECT name FROM addon_templates ORDER BY id').all())
        .toEqual([{ name: '加背景' }])
      // 必须明确记「内容等价 → 判定陈旧副本」这条判据（生产可检索）
      expect(warns.some(w => w.includes('内容等价') && w.includes('issue #119'))).toBe(true)
    } finally {
      restore()
      mem.close()
    }
  })

  it('TC-CRG-04 (无残留): 正常 v49 升级路径 → 守卫零操作、零告警，v49 照常完成', () => {
    const mem = buildPreTarget(49, revertToV48)
    const { warns, restore } = captureWarn()
    try {
      expect(() => initDatabase(mem)).not.toThrow()
      expect(residueTables(mem)).toEqual([])
      expect(isApplied(mem, 49)).toBe(true)
      expect(mem.prepare('SELECT name FROM addon_templates ORDER BY id').all())
        .toEqual([{ name: '加背景' }])
      // 无残留时守卫不应产生任何噪声日志（防止「每启动必 warn」）
      expect(warns.filter(w => w.includes('崩溃残留守卫'))).toEqual([])
    } finally {
      restore()
      mem.close()
    }
  })

  it('TC-CRG-05 (空残留): 主表 0 行 + _new 空 → DROP 无害残留并 warn，v49 正常重建', () => {
    const mem = buildPreTarget(49, d => {
      revertToV48(d)
      d.exec('DELETE FROM addon_templates') // 主表 v48 形态、0 行
      d.exec(V49_TEMPLATE_NEW_DDL) // 崩溃早于 INSERT：_new 空
    })
    const { warns, restore } = captureWarn()
    try {
      expect(() => initDatabase(mem)).not.toThrow()
      expect(residueTables(mem)).toEqual([])
      expect(isApplied(mem, 49)).toBe(true)
      // v49 照常重建（产出 kind 形表）且无数据
      expect(columnNames(mem, 'addon_templates')).toContain('kind')
      expect((mem.prepare('SELECT COUNT(*) AS c FROM addon_templates').get() as { c: number }).c).toBe(0)
      expect(warns.some(w => w.includes('清理空残留') && w.includes('addon_templates_new'))).toBe(true)
    } finally {
      restore()
      mem.close()
    }
  })

  it('TC-CRG-06 (空残留): 主表有数据 + _new 空 → DROP 残留并 warn，主表数据不动', () => {
    const mem = buildPreTarget(49, d => {
      revertToV48(d)
      d.exec(V49_TEMPLATE_NEW_DDL) // 崩溃发生在 CREATE _new 之后、INSERT 之前：_new 空、主表完好
    })
    const { warns, restore } = captureWarn()
    try {
      expect(() => initDatabase(mem)).not.toThrow()
      expect(residueTables(mem)).toEqual([])
      expect(isApplied(mem, 49)).toBe(true)
      expect(mem.prepare('SELECT name FROM addon_templates ORDER BY id').all())
        .toEqual([{ name: '加背景' }])
      expect(warns.some(w => w.includes('清理空残留'))).toBe(true)
    } finally {
      restore()
      mem.close()
    }
  })

  it('TC-CRG-07 (顺序): 守卫先于 backfillLegacyAddons——否则历史修复往空壳插数会破坏行数判据', () => {
    const mem = buildPreTarget(49, d => {
      revertToV48(d)
      // 崩溃现场：主表缺失、_new 持唯一副本
      d.exec(V49_TEMPLATE_NEW_DDL)
      d.prepare("INSERT INTO addon_templates_new (id, artist_id, name, default_price) VALUES (1, 1, '加背景', 50)").run()
      d.pragma('foreign_keys = OFF') // 同 v49 真实顺序：先关 FK 再 DROP 主表（否则 CASCADE 带走子表行）
      d.exec('DROP TABLE addon_templates')
      d.pragma('foreign_keys = ON')
      // DB-1 历史修复的输入：price_addons 仍在（version<43 窗口）→ backfillLegacyAddons 会往
      // addon_templates 插一条「旧增项」。若守卫排在它后面，主表就不是 0 行，会误判异常半态 throw。
      d.exec(`
        CREATE TABLE price_addons (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          artist_id INTEGER NOT NULL,
          name TEXT NOT NULL,
          select_mode TEXT NOT NULL DEFAULT 'toggle',
          price_value REAL NOT NULL DEFAULT 0,
          sort_order INTEGER DEFAULT 0
        )
      `)
      d.exec("INSERT INTO price_addons (id, artist_id, name, select_mode, price_value, sort_order) VALUES (1, 1, '旧增项', 'toggle', 20, 1)")
    })
    try {
      expect(() => initDatabase(mem)).not.toThrow()
      expect(residueTables(mem)).toEqual([])
      // 恢复的唯一副本 + 历史修复的旧增项同时存在 → 顺序正确（守卫先、backfill 后）
      expect(mem.prepare('SELECT name FROM addon_templates ORDER BY name').all())
        .toEqual([{ name: '加背景' }, { name: '旧增项' }])
      expect(isApplied(mem, 49)).toBe(true)
    } finally {
      mem.close()
    }
  })
})
