import type { Migration } from './types.js'

/**
 * v88: 门户展示位表 artist_showcase（编辑精选 + 管理员手工排序）
 *
 * 为什么是 v88 而不是 v87：master 链尾是 v86，**v87 已被下游 PR #126（法律合规
 * `server/src/db/migrations/v87-legal-consent.ts`）占用**；`migrations/index.ts` 末尾
 * 有严格升序 + 唯一性断言，两个 v87 会在模块加载期直接抛错。本批与 #126 是解耦的两条线，
 * 故顺延到 v88（与 v85/v86 的避让组合同款）。
 *
 * 为什么独立成表而不是 artists 上的布尔位：
 *   制作人 2026-11-28 拍板「顺序由管理员手工拖决定」——只靠布尔位列无法表达顺序。
 *   `artists.status` 是画师自述态（open/full/break/hidden），**不是运营展示位**，不复用。
 *
 * 语义边界（已拍板，勿扩）：
 *   - 展示位 = **编辑精选，不做付费**：无钱包、无账单、无到期下架，故本表无 expires_at / paid_* 列。
 *   - 展示位只是「愿意展示」的候选；**能不能真的出现在首页由读路径的三重过滤决定**
 *     （readyIds ∪ !is_banned ∪ !isArtistHomeHidden，与 GET /api/artists 同口径）——
 *     被勾选但店铺空/被封禁/自己隐身的画师，即使行在本表里也不会被公开端点返回。
 *   - 行数上限 12 由**写路径**（PUT /api/admin/showcase）强制，不用 CHECK 约束：
 *     上限是运营口径（版面桌面 3 列 / 手机 2 列），将来版面变了只需改一处常量，不必再开迁移。
 *
 * 为何 sort_order 建 UNIQUE 索引：
 *   管理员手工排序若允许并列，读取时的次序就退化成「实现相关」（SQLite 不保证 tie-break）。
 *   唯一索引把「禁止并列」写进库层，写路径整体覆盖写 0..n-1 时天然满足。
 *
 * 为何无 noTransaction：纯 CREATE TABLE + CREATE INDEX，不重建父表、不需要 PRAGMA 事务外。
 * 为何 artist_id 建 FK ON DELETE CASCADE：与其余从属表同款——画师物理删时展示位一并消失；
 *   软删（deleted_at）不触发 FK，读路径靠 readyIds 侧过滤挡住。
 *
 * 幂等：建表与建索引全部 IF NOT EXISTS —— 老库升级走本迁移、新装库由 schema.ts 直建，
 * 两路径终态一致（由 tests/audit-batch-f-ddl-consistency.test.ts 双轨自动比对）。
 * 索引同时登记在 schema.ts 的 schemaIndexes（F0101 归口）；本迁移内也建一次，
 * 保证「只跑迁移、不跑基线索引段」的历史库同样拿得到。
 */
export const migration: Migration = {
  version: 88,
  name: 'artist_showcase',
  up(database) {
    database.exec(`
      CREATE TABLE IF NOT EXISTS artist_showcase (
        artist_id INTEGER PRIMARY KEY REFERENCES artists(id) ON DELETE CASCADE,
        sort_order INTEGER NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `)
    // 禁止并列排序位：管理员手工拖出的次序必须是全序
    database.exec('CREATE UNIQUE INDEX IF NOT EXISTS artist_showcase_sort_order_uniq ON artist_showcase(sort_order);')
  }
}
