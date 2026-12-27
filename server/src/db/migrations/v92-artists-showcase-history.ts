/* eslint-disable no-console -- 迁移脚本按约定豁免 */
import type { ColumnInfo, Migration } from './types.js'

/**
 * v92: 画师门面发布历史快照（REQ-045 Wave 6 / T18）
 *
 * artists 增加一列：
 * - showcase_history：最近发布的门面快照数组 JSON（上限 10 条，仅画师本人可读，支持恢复为新草稿）
 *
 * 幂等：PRAGMA table_info 逐列检查。新增可空列由迁移调度器的原子事务统一保护。
 */
export const migration: Migration = {
  version: 92,
  name: 'artists_showcase_history',
  up(database) {
    const cols = database.prepare('PRAGMA table_info(artists)').all() as ColumnInfo[]
    if (cols.some(c => c.name === 'showcase_history')) return

    database.exec('ALTER TABLE artists ADD COLUMN showcase_history TEXT DEFAULT NULL')
    console.log('📦 迁移 v92: artists.showcase_history 已添加（门面发布历史快照）')
  }
}
