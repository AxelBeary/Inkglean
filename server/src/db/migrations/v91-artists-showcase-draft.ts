/* eslint-disable no-console -- 迁移脚本按约定豁免 */
import { backupDbBeforeMigration } from '../migrate.js'
import type { ColumnInfo, Migration } from './types.js'

/**
 * v91: 画师门面草稿 / 已发布双态隔离（REQ-045 Wave 5）
 *
 * artists 增加两列：
 * - showcase_published：已发布的门面配置 JSON（骨架 + 积木排序/显隐/占宽；公开主页只读此列）
 * - showcase_draft：未发布草稿 JSON（仅画师本人工作台 / 就地编辑态可读，公开端点永不泄露）
 *
 * 幂等：PRAGMA table_info 逐列检查；必须 noTransaction（backupDbBeforeMigration 依赖 VACUUM INTO）。
 */
export const migration: Migration = {
  version: 91,
  name: 'artists_showcase_draft',
  noTransaction: true,
  up(database) {
    const cols = database.prepare('PRAGMA table_info(artists)').all() as ColumnInfo[]
    const hasPublished = cols.some(c => c.name === 'showcase_published')
    const hasDraft = cols.some(c => c.name === 'showcase_draft')
    if (hasPublished && hasDraft) return

    backupDbBeforeMigration(91, database)

    if (!hasPublished) {
      database.exec('ALTER TABLE artists ADD COLUMN showcase_published TEXT DEFAULT NULL')
    }
    if (!hasDraft) {
      database.exec('ALTER TABLE artists ADD COLUMN showcase_draft TEXT DEFAULT NULL')
    }
    console.log('📦 迁移 v91: artists.showcase_published / showcase_draft 已添加（草稿与线上发布隔离）')
  }
}
