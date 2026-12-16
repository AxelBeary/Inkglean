import './setup.js'
import { expect, it } from 'vitest'
import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { initDatabase, MIGRATIONS } from '../src/db/init.js'

it('事务外迁移期间另一连接不能进入恢复流程，迁移结束后可重复启动', () => {
  const dir = mkdtempSync(join(tmpdir(), 'inkglean-migration-'))
  const path = join(dir, 'test.db')
  const database = new Database(path)
  const probe = new Database(path + '.migrate.lock', { timeout: 0 })
  const migration = MIGRATIONS.find(m => m.noTransaction)!
  const up = migration.up
  let checked = false
  try {
    migration.up = db => {
      expect(db.inTransaction).toBe(false)
      expect(() => probe.exec('BEGIN IMMEDIATE')).toThrow(/locked/)
      checked = true
      up(db)
    }
    initDatabase(database)
    expect(checked).toBe(true)
    expect(database.prepare('SELECT version FROM schema_migrations WHERE version = ?').get(migration.version)).toBeDefined()
    initDatabase(database)
  } finally {
    migration.up = up
    probe.close()
    database.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
