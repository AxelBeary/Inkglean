import { readFileSync } from 'node:fs'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import operations from '../bridge/local-operations.json'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => []) }))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn() }))

const win = window as unknown as Record<string, unknown>

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  win.__TAURI_INTERNALS__ = { invoke }
})

afterEach(() => {
  delete win.__TAURI_INTERNALS__
})

describe('本地数据库只发送业务操作和参数', () => {
  it('并发打开一次，IPC 不包含路径或 SQL，关库后失效', async () => {
    const { openLocalDb, closeLocalDb } = await import('../bridge/db')
    const [one, two] = await Promise.all([openLocalDb(), openLocalDb()])
    expect(one).toBe(two)
    expect(invoke).toHaveBeenCalledExactlyOnceWith('desktop_local_db_open')
    await one.select('SELECT file_path FROM local_files WHERE order_id = $1', [17])
    expect(invoke).toHaveBeenLastCalledWith('desktop_local_db_query', {
      operation: 'filePaths', values: [17]
    })
    await closeLocalDb()
    expect(invoke).toHaveBeenLastCalledWith('desktop_local_db_close')
    await expect(one.select('SELECT * FROM local_orders ORDER BY id DESC')).rejects.toThrow()
    expect(invoke).toHaveBeenCalledTimes(3)
  })

  it('开库失败可重试，在途关闭完成前不会重开', async () => {
    const { openLocalDb, closeLocalDb } = await import('../bridge/db')
    vi.mocked(invoke).mockRejectedValueOnce(new Error('busy'))
    await expect(openLocalDb()).rejects.toThrow('busy')
    const first = await openLocalDb()
    let release!: () => void
    vi.mocked(invoke).mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve }))
    const closing = closeLocalDb()
    const reopening = openLocalDb()
    await vi.waitFor(() => expect(invoke).toHaveBeenLastCalledWith('desktop_local_db_close'))
    expect(invoke).toHaveBeenCalledTimes(3)
    release()
    await closing
    expect(await reopening).not.toBe(first)
    expect(invoke).toHaveBeenNthCalledWith(4, 'desktop_local_db_open')
  })

  it('未登记语句和读写混用均在 IPC 前拒绝', async () => {
    const { openLocalDb } = await import('../bridge/db')
    const db = await openLocalDb()
    await expect(db.select('SELECT 1')).rejects.toThrow()
    await expect(db.execute('SELECT * FROM local_orders ORDER BY id DESC')).rejects.toThrow()
    await expect(db.select('DELETE FROM local_files WHERE id = $1', [1])).rejects.toThrow()
    expect(invoke).toHaveBeenCalledExactlyOnceWith('desktop_local_db_open')
  })
})

it('业务调用与原生操作清单一一对应，绑定参数齐全', () => {
  const files = [
    'bridge/db.ts', 'views/tools/ExportTool.vue',
    ...['localLedger', 'localFiles', 'localProfile', 'localTemplates', 'autoTime', 'imageCache']
      .map(name => 'stores/' + name + '.ts')
  ]
  const calls = files.flatMap(file => {
    const source = readFileSync('src/' + file, 'utf8')
    return Array.from(source.matchAll(/['\x60]((?:SELECT|INSERT|UPDATE|DELETE|PRAGMA) [^'\x60]+)['\x60]/g),
      match => match[1].trim().replace(/\s+/g, ' '))
  })
  const catalog = Object.values(operations)
  expect(new Set(calls)).toEqual(new Set(catalog.map(op => op.sql)))
  expect(new Set(calls).size).toBe(catalog.length)
  for (const { sql, params } of catalog) {
    const bindings = Array.from(sql.matchAll(/\$(\d+)/g), match => Number(match[1]))
    expect(new Set(bindings)).toEqual(new Set(params.map((_, i) => i + 1)))
  }
})
