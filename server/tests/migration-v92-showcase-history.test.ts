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
  const database = buildPreTarget(92, db => {
    dropColumnIfExists(db, 'artists', 'showcase_history')
    db.exec("INSERT INTO artists (qq_number, name, subdomain, showcase_published) VALUES ('92001', 'Migration v92', 'migration-v92', '{\"v\":1,\"skeleton\":\"brand\",\"blocks\":[]}')")
  })
  opened.push(database)
  return database
}

describe('v92 showcase history migration through the production scheduler', () => {
  it('upgrades v91 without data loss and can be replayed idempotently', () => {
    const database = oldDatabase()
    initDatabase(database)
    expect(isApplied(database, 92)).toBe(true)
    expect(columnNames(database, 'artists')).toContain('showcase_history')
    expect(database.prepare('SELECT name, showcase_published, showcase_history FROM artists').get()).toEqual({
      name: 'Migration v92',
      showcase_published: '{"v":1,"skeleton":"brand","blocks":[]}',
      showcase_history: null
    })
    expect(replayVersion(database, 92)).toBe(true)
  })
})
