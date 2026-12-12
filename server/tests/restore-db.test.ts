import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import Database from 'better-sqlite3'
import { restoreDb } from '../scripts/restore-db.js'

const hooks = vi.hoisted(() => ({
  beforeMove: vi.fn<(from: string, to: string) => void>(),
  afterCopy: vi.fn<(to: string) => void>()
}))
vi.mock('fs', async importOriginal => {
  const fs = await importOriginal<typeof import('fs')>()
  return {
    ...fs,
    renameSync(from: string, to: string) {
      hooks.beforeMove(from, to)
      fs.renameSync(from, to)
    },
    copyFileSync(from: string, to: string, flags?: number) {
      fs.copyFileSync(from, to, flags)
      hooks.afterCopy(to)
    }
  }
})

const { copyFileSync } = await vi.importActual<typeof import('fs')>('fs')
let dir: string, dbPath: string, backupFile: string
const suffixes = ['', '-wal', '-shm']
function snapshot(path: string) {
  return suffixes.map(suffix => readFileSync(path + suffix))
}
function value(path: string) {
  const db = new Database(path, { readonly: true })
  try { return db.prepare('SELECT id FROM marker').pluck().get() } finally { db.close() }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'restore-test-'))
  dbPath = join(dir, 'demo.db')
  backupFile = join(dir, 'commission.db.bak-2026-08-02T00-00-00-000Z')
  const backup = new Database(backupFile)
  backup.exec('CREATE TABLE marker(id INTEGER); INSERT INTO marker VALUES (2)')
  backup.close()
  // 复制静止的 WAL 组，保留仅写入 WAL 的已提交记录。演示目标没有打开的连接。
  const source = join(dir, 'seed.db')
  const seed = new Database(source)
  try {
    seed.pragma('journal_mode = WAL')
    seed.exec('CREATE TABLE marker(id INTEGER); INSERT INTO marker VALUES (1)')
    for (const suffix of suffixes) copyFileSync(source + suffix, dbPath + suffix)
  } finally { seed.close() }
})
afterEach(() => {
  hooks.beforeMove.mockReset()
  hooks.afterCopy.mockReset()
  rmSync(dir, { recursive: true, force: true })
})

it('isolates the old WAL group without replaying it into the replacement', () => {
  const before = snapshot(dbPath)
  const { preRestorePath } = restoreDb({ dbPath, backupDir: dir })
  expect(value(dbPath)).toBe(2)
  expect(snapshot(String(preRestorePath))).toEqual(before)
  expect(value(String(preRestorePath))).toBe(1)
})

it('preserves orphaned sidecars even if there was no main database', () => {
  rmSync(dbPath)
  const wal = readFileSync(dbPath + '-wal')
  const result = restoreDb({ dbPath, backupDir: dir })
  expect(result.preRestorePath).toBeNull()
  expect(value(dbPath)).toBe(2)
  const archived = readdirSync(dir).find(name => name.includes('bak-pre-restore') && name.endsWith('-wal'))
  expect(readFileSync(join(dir, String(archived)))).toEqual(wal)
})

it('undoes a partial move and stops before copying when moving SHM fails', () => {
  const before = snapshot(dbPath)
  hooks.beforeMove.mockImplementation(from => {
    if (from === dbPath + '-shm') throw new Error('move failed')
  })
  expect(() => restoreDb({ dbPath, backupDir: dir })).toThrow(/move failed/)
  expect(hooks.afterCopy).not.toHaveBeenCalled()
  expect(snapshot(dbPath)).toEqual(before)
})

it('removes failed output and its new sidecars before rolling back all original files', () => {
  const before = snapshot(dbPath)
  hooks.afterCopy.mockImplementation(to => {
    for (const suffix of suffixes) writeFileSync(to + suffix, 'invalid copy')
  })
  expect(() => restoreDb({ dbPath, backupDir: dir })).toThrow(/魔数头/)
  expect(snapshot(dbPath)).toEqual(before)
  expect(value(dbPath)).toBe(1)
})

it('reports the retained path and never tries a second candidate after incomplete rollback', () => {
  copyFileSync(backupFile, join(dir, 'commission.db.bak-2026-08-01T00-00-00-000Z'))
  hooks.afterCopy.mockImplementation(to => writeFileSync(to, 'invalid copy'))
  hooks.beforeMove.mockImplementation((_, to) => {
    if (to === dbPath + '-wal') throw new Error('rollback failed')
  })
  expect(() => restoreDb({ dbPath, backupDir: dir })).toThrow(/bak-pre-restore.*rollback failed/)
  expect(hooks.afterCopy).toHaveBeenCalledTimes(1)
})
