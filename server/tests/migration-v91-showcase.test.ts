import { afterEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3'
import { initDatabase } from '../src/db/init.js'
import { buildPreTarget, columnNames, dropColumnIfExists, isApplied, replayVersion } from './migration-real-entry.js'

const opened: Database.Database[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const database of opened.splice(0)) database.close()
})

function oldDatabase() {
  const database = buildPreTarget(91, db => {
    dropColumnIfExists(db, 'artists', 'showcase_published')
    dropColumnIfExists(db, 'artists', 'showcase_draft')
    db.exec("INSERT INTO artists (qq_number, name, subdomain) VALUES ('91001', 'Migration fixture', 'migration-v91')")
  })
  opened.push(database)
  return database
}

describe('v91 showcase migration through the production scheduler', () => {
  it('upgrades v90 without data loss and can be replayed', () => {
    const database = oldDatabase()
    initDatabase(database)
    expect(isApplied(database, 91)).toBe(true)
    expect(columnNames(database, 'artists')).toEqual(expect.arrayContaining(['showcase_published', 'showcase_draft']))
    expect(database.prepare('SELECT name, showcase_published, showcase_draft FROM artists').get()).toEqual({
      name: 'Migration fixture', showcase_published: null, showcase_draft: null
    })
    expect(replayVersion(database, 91)).toBe(true)
  })

  it('rolls back both columns when the second column cannot be added', () => {
    const database = oldDatabase()
    const execute = database.exec.bind(database)
    const spy = vi.spyOn(database, 'exec').mockImplementation(sql => {
      if (sql.includes('ADD COLUMN showcase_draft')) throw new Error('injected second-column failure')
      return execute(sql)
    })
    expect(() => initDatabase(database)).toThrow('injected second-column failure')
    spy.mockRestore()
    expect(isApplied(database, 91)).toBe(false)
    expect(columnNames(database, 'artists')).not.toContain('showcase_published')
    expect(columnNames(database, 'artists')).not.toContain('showcase_draft')
    initDatabase(database)
    expect(isApplied(database, 91)).toBe(true)
  })
})
