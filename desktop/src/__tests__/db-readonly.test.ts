import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createPinia } from 'pinia'
import { invoke } from '@tauri-apps/api/core'
import { createApp } from 'vue'

const win = window as unknown as Record<string, unknown>

const DB_PATH = '/appdata/shihui/local.db'

/** 迷你库替身：记录每条 execute/select/close，便于按通道数调用次数 */
const h = vi.hoisted(() => {
  interface FakeDb {
    path: string
    executeCalls: string[]
    selectCalls: string[]
    closed: boolean
    execute(sql: string): Promise<{ rowsAffected: number; lastInsertId: number }>
    select<T>(sql: string): Promise<T>
    close(): Promise<boolean>
  }
  const opened: FakeDb[] = []
  const listened: Array<(event: { payload: unknown }) => Promise<void>> = []
  const loadedPaths: string[] = []

  function make(path: string): FakeDb {
    const db: FakeDb = {
      path,
      executeCalls: [],
      selectCalls: [],
      closed: false,
      async execute(sql: string) {
        db.executeCalls.push(sql)
        return { rowsAffected: 0, lastInsertId: 1 }
      },
      async select<T>(sql: string): Promise<T> {
        db.selectCalls.push(sql)
        return [] as unknown as T
      },
      async close() {
        db.closed = true
        return true
      }
    }
    opened.push(db)
    return db
  }

  return { opened, listened, loadedPaths, make }
})

vi.mock('@tauri-apps/plugin-sql', () => ({
  default: {
    load: async (path: string) => {
      h.loadedPaths.push(path)
      return h.make(path)
    }
  }
}))

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string) => (cmd === 'desktop_local_db_path' ? DB_PATH : []))
}))

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ label: 'floating-deadline' })
}))

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (_event: string, cb: (event: { payload: unknown }) => Promise<void>) => {
    h.listened.push(cb)
    return () => {}
  }),
  emit: vi.fn(async () => {})
}))

/** 取一份全新 db.ts 模块实例（单例归零）；须在钉好 __TAURI_INTERNALS__ 之后调用 */
async function freshDbModule(): Promise<typeof import('../bridge/db')> {
  vi.resetModules()
  return await import('../bridge/db')
}

beforeEach(() => {
  h.opened.length = 0
  h.listened.length = 0
  h.loadedPaths.length = 0
  vi.clearAllMocks()
  win.__TAURI_INTERNALS__ = {}
})

afterEach(() => {
  delete win.__TAURI_INTERNALS__
})

describe('桌面账本连接', () => {
  it('读写开库：execute 恰好 7 次（7 张建表），证明两条路径分离', async () => {
    const { openLocalDb } = await freshDbModule()
    await openLocalDb()

    expect(h.opened).toHaveLength(1)
    const stmts = h.opened[0].executeCalls
    expect(stmts).toHaveLength(7)
    const tables = stmts.map(s => /CREATE TABLE IF NOT EXISTS (\w+)/.exec(s)?.[1] ?? '')
    expect(tables.sort()).toEqual([
      'local_files',
      'local_img_cache',
      'local_order_time',
      'local_orders',
      'local_profile',
      'local_templates',
      'local_time_log'
    ])
  })

  it('关库回执等待在途原生读取结束，下次读取重新调用原生侧', async () => {
    const { readLocalDeadlineOrders } = await freshDbModule()
    const { emit } = await import('@tauri-apps/api/event')
    let resolveRead!: (rows: Record<string, unknown>[]) => void
    vi.mocked(invoke).mockImplementationOnce(() => new Promise(resolve => { resolveRead = resolve }))
    const firstRead = readLocalDeadlineOrders()

    await vi.waitFor(() => expect(h.listened).toHaveLength(1))
    const ack = h.listened[0]({ payload: { requestId: 'import' } })
    await Promise.resolve()
    expect(emit).not.toHaveBeenCalled()

    resolveRead([])
    await firstRead
    await ack
    expect(emit).toHaveBeenCalledWith('desktop-db-close-ack', {
      requestId: 'import', label: 'floating-deadline'
    })
    await readLocalDeadlineOrders()
    expect(invoke).toHaveBeenCalledTimes(2)
    expect(h.opened).toHaveLength(0)
  })

  it('纯浏览器环境：两条通道都抛 BridgeUnavailableError（逃生门不变）', async () => {
    delete win.__TAURI_INTERNALS__
    const { openLocalDb, readLocalDeadlineOrders } = await freshDbModule()

    // resetModules 会重评 errors.ts，instanceof 跨模块实例不可靠：按类名 + 能力名断言
    await expect(openLocalDb()).rejects.toMatchObject({
      name: 'BridgeUnavailableError',
      message: expect.stringContaining('openLocalDb')
    })
    await expect(readLocalDeadlineOrders()).rejects.toMatchObject({
      name: 'BridgeUnavailableError',
      message: expect.stringContaining('readLocalDeadlineOrders')
    })
    expect(h.opened).toHaveLength(0)
  })
})

describe('截稿窗的原生投影入口', () => {
  it('本地截稿卡通过无参数原生命令显示账目，不调用 SQL 插件', async () => {
    await freshDbModule()
    const { default: FloatDeadline } = await import('../components/home/FloatDeadline.vue')
    vi.mocked(invoke).mockResolvedValueOnce([{
      id: 4, client_name: '截稿客户', title: '待交付', deadline: new Date().toISOString(),
      status: 'in_progress'
    }])
    const root = document.createElement('div')
    const app = createApp(FloatDeadline, { mode: 'local' }).use(createPinia())
    app.mount(root)
    try {
      await vi.waitFor(() => expect(root.textContent).toContain('截稿客户'))
      expect(invoke).toHaveBeenCalledExactlyOnceWith('desktop_local_deadline_orders')
      expect(h.loadedPaths).toEqual([])
    } finally {
      app.unmount()
    }
  })

  it('loadAll() 不传参：仍走读写通道并建表（既有调用点行为不变）', async () => {
    vi.resetModules()
    const { useLocalLedgerStore } = await import('../stores/localLedger')

    const ledger = useLocalLedgerStore(createPinia())
    await ledger.loadAll()

    expect(h.opened).toHaveLength(1)
    expect(h.opened[0].executeCalls).toHaveLength(7)
    expect(ledger.unavailable).toBe(false)
  })

  it('一次失败后再成功：unavailable 复位为 false（U45 瞬时竞态可自愈）', async () => {
    vi.resetModules()
    const { useLocalLedgerStore } = await import('../stores/localLedger')

    const ledger = useLocalLedgerStore(createPinia())
    vi.mocked(invoke).mockRejectedValueOnce(new Error('表还没建好'))
    await ledger.loadAll(true)
    expect(ledger.unavailable).toBe(true)
    expect(ledger.loaded).toBe(true)

    await ledger.loadAll(true)
    expect(ledger.unavailable).toBe(false)
    expect(ledger.orders).toEqual([])
  })
})
