import db from '../../db/connection.js'

export interface SiteCapabilities {
  directoryEnabled: boolean
}

/** 旧站缺键时延续原有目录。已配置的值只认明确的开启标记。 */
export function getSiteCapabilities(): SiteCapabilities {
  const row = db.prepare("SELECT value FROM platform_config WHERE key = 'directory_enabled'")
    .get() as { value: string } | undefined
  return { directoryEnabled: row === undefined || row.value === 'true' || row.value === '1' }
}

/** 调用方将配置写入与管理动作留痕放进同一事务。 */
export function setDirectoryEnabled(enabled: boolean): void {
  db.prepare(`
    INSERT INTO platform_config (key, value) VALUES ('directory_enabled', ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(String(enabled))
}
