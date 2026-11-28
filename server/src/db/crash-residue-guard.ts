/* eslint-disable no-console -- 迁移基础设施按约定豁免（启动期 CLI 输出是本职，源头防屎门禁豁免项） */
import type Database from 'better-sqlite3'

/**
 * 崩溃残留启动守卫（issue #119 的「不动历史迁移」替代方案）
 *
 * 背景：重建型迁移（SQLite 改 NOT NULL/CHECK/外键 = 官方 12 步「CREATE x_new → 搬数 →
 * DROP x → RENAME x_new → x」）在 `DROP x` 与 `RENAME` 之间被强杀时，`x_new` 持**唯一数据副本**；
 * 下次启动 `initDatabase` 第一步 `database.exec(schema)` 会把 `x` 按当前基线重建为 **0 行空壳**。
 * 若迁移自己的残留分支只看「表存在」、不比行数（v49 就是），就会把 `x_new` 当陈旧残留删掉，
 * 用户数据静默丢失且迁移永久失败。
 *
 * 为什么放在调度器里而不是改历史迁移：issue #119 维护者 2026-11-28 裁决「记录保留、暂不修复」，
 * 核心理由是「历史迁移不得原地改写」。本守卫把 v50 已证明有效的「行数判据」提升为**所有**
 * `_new` 残留的启动前置检查，既修 v49，也覆盖未来新增的重建型迁移；v01..v86 一个字节不改。
 *
 * 调用位置（见 migrate.ts）：`database.exec(schema)` 之后、`BEGIN IMMEDIATE` 之内、
 * `backfillLegacyAddons` 之前。顺序是语义的一部分：
 * - schema 先跑，才能看到「主表已被重建为空壳」的真实形态；
 * - 在 BEGIN IMMEDIATE 之内，守卫的所有改动与迁移链同属一个事务，异常时整体 ROLLBACK，
 *   不会留半恢复态；
 * - 必须在 backfillLegacyAddons 之前，否则历史修复（DB-1）会往空壳主表插数据，
 *   把「主表 0 行」这条唯一可靠判据破坏掉。
 *
 * 判据（对齐 v50 的恢复分支，参数化到任意残留表）：
 * - 主表不存在 + `_new` 有数据 → 恢复（RENAME 回主表）；
 * - 主表不存在 + `_new` 空     → 清理（DROP 空残留）；
 * - 主表 0 行 + `_new` 有数据   → 恢复（DROP 空壳主表 + RENAME `_new` 回主表）；
 * - 主表有数据 + `_new` 空     → 清理（清空残留，主表数据不动）；
 * - 主表有数据 + `_new` 有数据  → **throw 明确错误，绝不静默 DROP 任一方**（异常半态，人工裁决）；
 * - 两边都空                    → 清理（DROP 无害残留）。
 *
 * 幂等：无残留时零操作；恢复后残留表消失，重跑不会重复处理。
 */
const RESIDUE_SUFFIX = '_new'

/** 一次守卫扫描的处理结果（供测试/日志断言；生产路径只用于 console 输出） */
export interface CrashResidueReport {
  /** 已从 `_new` 恢复为主表的表名（数据保留） */
  recovered: string[]
  /** 判定为无害并已清理的 `_new` 残留表名（含后缀） */
  dropped: string[]
}

interface TableNameRow {
  name: string
}

interface CountRow {
  n: number
}

/** 表名来自 sqlite_master，仍按标识符规则转义（防御异常表名） */
function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`
}

/** 表的当前行数（表名已确认存在于 sqlite_master） */
function countRows(database: Database.Database, table: string): number {
  return (database.prepare(`SELECT COUNT(*) AS n FROM ${quoteIdent(table)}`).get() as CountRow).n
}

/**
 * 扫描并处置重建型迁移的 `_new` 崩溃残留。必须在 `initDatabase` 的迁移锁事务内调用。
 *
 * @returns 恢复/清理明细（无残留时两个数组皆空）
 * @throws 主表与 `_new` 同时有数据时抛出（异常半态：宁可启动失败，也不静默删掉任何一份数据）
 */
export function recoverCrashResidue(database: Database.Database): CrashResidueReport {
  const tableNames = (database
    .prepare("SELECT name FROM sqlite_master WHERE type='table'")
    .all() as TableNameRow[]).map(row => row.name)
  const existing = new Set(tableNames)
  // 排序保证处理与日志顺序稳定（多表同时残留时，异常信息可复现）
  const residues = tableNames
    .filter(name => name.length > RESIDUE_SUFFIX.length && name.endsWith(RESIDUE_SUFFIX))
    .sort()

  const report: CrashResidueReport = { recovered: [], dropped: [] }
  for (const residue of residues) {
    const main = residue.slice(0, -RESIDUE_SUFFIX.length)
    const newCount = countRows(database, residue)

    if (!existing.has(main)) {
      // 主表缺失：只可能是「DROP 后、RENAME 前被杀」，`_new` 是否为唯一副本由行数决定
      if (newCount > 0) {
        console.warn(`⚠️ 崩溃残留守卫: 检测到 ${main} 缺失而 ${residue} 持 ${newCount} 行数据，续 RENAME 恢复（issue #119）`)
        database.exec(`ALTER TABLE ${quoteIdent(residue)} RENAME TO ${quoteIdent(main)}`)
        report.recovered.push(main)
      } else {
        console.warn(`⚠️ 崩溃残留守卫: 清理空残留 ${residue}（主表 ${main} 不存在且无数据可恢复）`)
        database.exec(`DROP TABLE ${quoteIdent(residue)}`)
        report.dropped.push(residue)
      }
      existing.delete(residue)
      if (newCount > 0) existing.add(main)
      continue
    }

    const mainCount = countRows(database, main)
    if (newCount === 0) {
      // `_new` 无数据：无论主表是否为空，删掉它都不可能丢用户数据
      console.warn(`⚠️ 崩溃残留守卫: 清理空残留 ${residue}（主表 ${main} 有 ${mainCount} 行，数据不动）`)
      database.exec(`DROP TABLE ${quoteIdent(residue)}`)
      report.dropped.push(residue)
      existing.delete(residue)
      continue
    }
    if (mainCount === 0) {
      // 关键恢复路径：主表是 schema 重建的 0 行空壳，`_new` 持唯一数据副本（v49 丢数据链的正中靶心）
      console.warn(`⚠️ 崩溃残留守卫: ${main} 是 0 行空壳而 ${residue} 持 ${newCount} 行数据，DROP 空壳并续 RENAME 恢复（issue #119）`)
      database.exec(`DROP TABLE ${quoteIdent(main)}`)
      database.exec(`ALTER TABLE ${quoteIdent(residue)} RENAME TO ${quoteIdent(main)}`)
      report.recovered.push(main)
      existing.delete(residue)
      continue
    }

    // 主表有数据、_new 也有数据：异常半态。任一方都可能是用户真实数据，守卫没有资格裁决，
    // 必须中止启动让人工确认（与 v50 的 throw 口径一致：宁可升级失败，不可静默删数据）。
    // 措辞保留「崩溃残留半态」——与 v50 既有判据/测试用词对齐（TC-P14-02 断言该词）。
    throw new Error(
      `崩溃残留半态（issue #119）：主表 ${main} 有 ${mainCount} 行、残留表 ${residue} 有 ${newCount} 行数据。` +
      '守卫已中止迁移以保护数据，绝不自动删除任何一方。请人工确认哪份是正确数据后，' +
      `保留其一（推荐用迁移前备份 .bak.vN 核对）并删除另一份残留表，再重新启动。`
    )
  }
  return report
}
