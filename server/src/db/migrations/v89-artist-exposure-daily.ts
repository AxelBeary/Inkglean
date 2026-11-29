import type { ColumnInfo, Migration } from './types.js'

/**
 * v89: 展示位曝光按天聚合表 artist_exposure_daily + artists.quiet_note_day
 *     （B7「画师悄悄话」；2026-11-29）
 *
 * 为什么是 v89（不是 v87/v88）：本 worktree 从 master `2bd92124` 起，链尾是 v86。
 * 下游 PR #126（法律合规）已占 **v87**（`v87-legal-consent.ts`），本批 B1（门户展示位）
 * 分到 **v88**。migrations/index.ts 末尾有升序唯一性断言，撞号会在模块加载期直接抛错，
 * 故本迁移让号到 v89（动手前已 `ls migrations/ | tail` + 核对 index.ts 实跑确认）。
 *
 * 为什么新表而不是复用 events（判断结论详见 AGENTS 报告 / 执行报告）：
 * - `/api/events` 的匿名上报要求携带 anon token（v44 anon_tokens），那是 localStorage 里
 *   30 天滚动的**持久标识**，与本卡「不记录任何访客标识、不设 cookie」硬冲突；
 * - events 表按「一条事件一行」存，本卡要的是 (画师, 日, 类型, 位置) 四维累加计数——
 *   逐日聚合要靠 GROUP BY 扫全表，且 events.artist_id 语义是**上报者**，不是**被曝光的画师**；
 * - 白名单事件名是「动作」语义（表单步骤/后台页），没有 slug 维度。
 * 结论：**不复用 events 表，但复用其隐私口径与批量上报形态**（不新起第二套埋点服务）。
 *
 * 隐私口径（用户已拍板，写进表结构即可自证）：
 * - 只有 (artist_id, day, kind, surface, count) 五列——**没有 IP、没有 UA、没有 cookie、
 *   没有指纹、没有会话 id**；计数按天累加，无法回溯到任何一个访客；
 * - day 为 `YYYY-MM-DD` 文本，**固定 Asia/Shanghai 自然日**（服务端写入时算好，
 *   不用 SQLite localtime——C 运行时 TZ 分叉是全仓老坑，见 server/src/utils/date.ts）。
 *
 * 为何带外键：本表是**纯计数缓存**，画师被物理删除时其曝光行没有任何保留价值
 * （对比 activity_events 审计流水「必须比被审计对象活得久」——那是证据，这是统计）。
 * ON DELETE CASCADE 同时让测试/运维的 DELETE FROM artists 自动收走计数行，不留孤儿。
 *
 * 保留期：90 天，接 db/gc-database-ttl.ts 的统一 TTL（app.ts 传 EXPOSURE_TTL_DAYS）。
 *
 * 幂等：建表 IF NOT EXISTS；加列前 PRAGMA table_info 命中即跳过（沿 v68/v80 范式）。
 * 老库升级走本迁移、新装库由 schema.ts 直建，两路径终态一致
 * （双轨由 tests/audit-batch-f-ddl-consistency.test.ts 自动比对）。
 */
export const migration: Migration = {
  version: 89,
  name: 'artist_exposure_daily',
  up(database) {
    database.exec(`
      CREATE TABLE IF NOT EXISTS artist_exposure_daily (
        artist_id INTEGER NOT NULL,
        day TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('impression', 'peek', 'visit')),
        surface TEXT NOT NULL CHECK(surface IN ('hub', 'list', 'peek')),
        count INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (artist_id, day, kind, surface),
        FOREIGN KEY (artist_id) REFERENCES artists(id) ON DELETE CASCADE
      )
    `)

    // artists.quiet_note_day：记录「今天这句悄悄话已经说过了」
    // 只存日期（'YYYY-MM-DD'，Asia/Shanghai），不存说过什么——文案由接口按当天数据现算。
    const cols = database.prepare('PRAGMA table_info(artists)').all() as ColumnInfo[]
    if (!cols.some(c => c.name === 'quiet_note_day')) {
      database.exec('ALTER TABLE artists ADD COLUMN quiet_note_day TEXT NULL')
    }
  }
}
