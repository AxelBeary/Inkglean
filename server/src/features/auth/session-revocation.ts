import type Database from 'better-sqlite3'

/** 复用全端会话作废规则，且不打开数据库或修改连接配置。 */
export function revokeAccountSessions(db: Database.Database, artistId: number): void {
  db.transaction(() => {
    db.prepare('UPDATE artists SET token_version = COALESCE(token_version, 1) + 1 WHERE id = ?').run(artistId)
    db.prepare('DELETE FROM desktop_devices WHERE artist_id = ?').run(artistId)
  })()
}
