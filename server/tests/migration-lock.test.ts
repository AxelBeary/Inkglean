import './setup.js'
import { expect, it, vi } from 'vitest'
import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { initDatabase, MIGRATIONS } from '../src/db/init.js'

it('锁库被占用时说明重试方法，主库未写入，解锁后可完整迁移', () => {
  const dir = mkdtempSync(join(tmpdir(), 'inkglean-migration-busy-'))
  const path = join(dir, 'test.db')
  const database = new Database(path)
  const holder = new Database(path + '.migrate.lock')
  const exec = Database.prototype.exec
  // 仅缩短锁库的等待时间，仍由 SQLite 在两个连接争锁时返回真实错误。
  const spy = vi.spyOn(Database.prototype, 'exec').mockImplementation(function (this: Database.Database, sql: string) {
    if (this.name === holder.name && sql === 'BEGIN IMMEDIATE') this.pragma('busy_timeout = 0')
    return exec.call(this, sql)
  })
  try {
    holder.exec('BEGIN IMMEDIATE')
    expect(() => initDatabase(database)).toThrow(/数据库迁移互斥锁获取失败.*重试/)
    expect(database.prepare('SELECT COUNT(*) FROM sqlite_master').pluck().get()).toBe(0)
    holder.exec('ROLLBACK')
    initDatabase(database)
    expect(database.prepare('SELECT max(version) FROM schema_migrations').pluck().get())
      .toBe(Math.max(...MIGRATIONS.map(m => m.version)))
  } finally {
    spy.mockRestore()
    holder.close()
    database.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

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
