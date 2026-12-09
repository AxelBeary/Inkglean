// 2026-12-05 审计收口批回归：
// - A09-02：sanitizePrice 消毒 + paidThisMonth 整分累加防浮点漂移
// - A09-04：localMonthOf 纯日期串月日合法性校验（含平/闰年、两位数年份）
// - A09-05：LOCAL_LEDGER_UPDATED_EVENT 跨窗广播与 FloatDeadline 防抖强制重刷 + 卸载竞态清理
// - A08-03：utf8Decode 无 TextDecoder 后备分支 RFC 3629 过长编码与代理对拒绝
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import type { App } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import FloatDeadline from '../components/home/FloatDeadline.vue'
import {
  LOCAL_LEDGER_UPDATED_EVENT,
  localMonthOf,
  sanitizePrice,
  useLocalLedgerStore
} from '../stores/localLedger'
import type { LocalOrder } from '../stores/localLedger'
import { utf8Decode, utf8Encode } from '../modules/pack'

type EventHandler = (event: { payload: unknown }) => void

const hoisted = vi.hoisted(() => {
  const listeners = new Map<string, EventHandler[]>()
  const emitMock = vi.fn(async (_event: string, _payload?: unknown) => {})
  const listenMock = vi.fn(async (event: string, cb: EventHandler) => {
    const arr = listeners.get(event) ?? []
    arr.push(cb)
    listeners.set(event, arr)
    return () => {
      const cur = listeners.get(event) ?? []
      listeners.set(event, cur.filter(fn => fn !== cb))
    }
  })
  const dbExecute = vi.fn(async () => ({ lastInsertId: 42 }))
  const dbSelect = vi.fn(async (): Promise<Record<string, unknown>[]> => [])
  const openLocalDb = vi.fn(async () => ({ select: dbSelect, execute: dbExecute }))
  const readLocalDeadlineOrders = vi.fn(async (): Promise<Record<string, unknown>[]> => [])
  return { listeners, emitMock, listenMock, dbExecute, dbSelect, openLocalDb, readLocalDeadlineOrders }
})

vi.mock('@tauri-apps/api/event', () => ({
  listen: hoisted.listenMock,
  emit: hoisted.emitMock
}))

vi.mock('../api/artist', () => ({
  fetchDeadlineSoon: vi.fn(async () => ({ items: [] }))
}))

vi.mock('../bridge/db', () => ({
  openLocalDb: hoisted.openLocalDb,
  readLocalDeadlineOrders: hoisted.readLocalDeadlineOrders,
  closeLocalDb: vi.fn(async () => {}),
  localDbPath: vi.fn(async () => '/appdata/local.db')
}))

const win = window as unknown as Record<string, unknown>
let app: App | null = null
let root: HTMLElement | null = null

async function flushMicrotasks(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i++) await Promise.resolve()
  await nextTick()
}

function fakeOrder(p: Partial<LocalOrder> = {}): LocalOrder {
  return {
    id: p.id ?? 1,
    client_name: p.client_name ?? '测试客户',
    title: p.title ?? '头像',
    price: p.price ?? 0,
    deadline: p.deadline ?? null,
    status: p.status ?? 'in_progress',
    created_at: p.created_at ?? '',
    updated_at: p.updated_at ?? ''
  }
}

function deadlineAfter(days: number): string {
  const d = new Date()
  d.setHours(12, 0, 0, 0)
  d.setDate(d.getDate() + days)
  return d.toISOString()
}

beforeEach(() => {
  hoisted.listeners.clear()
  hoisted.emitMock.mockClear()
  hoisted.listenMock.mockClear()
  hoisted.dbExecute.mockClear()
  hoisted.dbSelect.mockReset()
  hoisted.dbSelect.mockResolvedValue([])
  hoisted.openLocalDb.mockClear()
  hoisted.readLocalDeadlineOrders.mockClear()
  hoisted.listenMock.mockImplementation(async (event: string, cb: EventHandler) => {
    const arr = hoisted.listeners.get(event) ?? []
    arr.push(cb)
    hoisted.listeners.set(event, arr)
    return () => {
      const cur = hoisted.listeners.get(event) ?? []
      hoisted.listeners.set(event, cur.filter(fn => fn !== cb))
    }
  })
})

afterEach(() => {
  if (app) { app.unmount(); app = null }
  if (root) { root.remove(); root = null }
  delete win.__TAURI_INTERNALS__
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('A09-04 · localMonthOf 纯日期串合法性校验', () => {
  it('闰年 2 月 29 日与正常月末合法，返回 YYYY-MM', () => {
    expect(localMonthOf('2024-02-29')).toBe('2024-02')
    expect(localMonthOf('2000-02-29')).toBe('2000-02')
    expect(localMonthOf('2026-02-28')).toBe('2026-02')
    expect(localMonthOf('2026-04-30')).toBe('2026-04')
    // 两位数年份（0004 为闰年，0005 为平年）：验证 setFullYear 不触发 +1900 偏移
    expect(localMonthOf('0004-02-29')).toBe('0004-02')
  })

  it('平年 2 月 29 日与非法月/日一律返回 null', () => {
    expect(localMonthOf('2026-02-29')).toBeNull()
    expect(localMonthOf('1900-02-29')).toBeNull()
    expect(localMonthOf('0005-02-29')).toBeNull()
    expect(localMonthOf('2026-04-31')).toBeNull()
    expect(localMonthOf('2026-99-99')).toBeNull()
    expect(localMonthOf('2026-00-10')).toBeNull()
    expect(localMonthOf('2026-13-01')).toBeNull()
    expect(localMonthOf('2026-01-00')).toBeNull()
  })
})

describe('A09-02 · sanitizePrice 与 paidThisMonth 整分累加', () => {
  it('sanitizePrice 处理非有限数、负值、上限钳制与分位舍入', () => {
    expect(sanitizePrice(Number.NaN)).toBe(0)
    expect(sanitizePrice(Number.POSITIVE_INFINITY)).toBe(0)
    expect(sanitizePrice(Number.NEGATIVE_INFINITY)).toBe(0)
    expect(sanitizePrice(-50)).toBe(0)
    expect(sanitizePrice('100')).toBe(0)
    expect(sanitizePrice(null)).toBe(0)
    expect(sanitizePrice(10_000_000)).toBe(9_999_999.99)
    expect(sanitizePrice(12.345)).toBe(12.35)
    expect(sanitizePrice(0.1)).toBe(0.1)
  })

  it('paidThisMonth 按整数分累加：0.1 + 0.2 === 0.3，无浮点尾差', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 8, 15, 12, 0))
    const ts = new Date(2026, 8, 15, 10, 0).toISOString()
    setActivePinia(createPinia())
    const ledger = useLocalLedgerStore()
    ledger.orders = [
      fakeOrder({ id: 1, price: 0.1, status: 'paid', updated_at: ts }),
      fakeOrder({ id: 2, price: 0.2, status: 'paid', updated_at: ts })
    ]
    expect(ledger.paidThisMonth).toBe(0.3)
  })

  it('addOrder / advanceStatus 写库成功后消毒价格并广播 LOCAL_LEDGER_UPDATED_EVENT', async () => {
    win.__TAURI_INTERNALS__ = {}
    setActivePinia(createPinia())
    const ledger = useLocalLedgerStore()

    const created = await ledger.addOrder({
      client_name: '阿七',
      title: '半身',
      price: 12.345,
      deadline: null
    })
    expect(created).not.toBeNull()
    expect(created!.price).toBe(12.35)
    expect(hoisted.emitMock).toHaveBeenCalledWith(LOCAL_LEDGER_UPDATED_EVENT, undefined)

    hoisted.emitMock.mockClear()
    await ledger.advanceStatus(created!.id)
    expect(ledger.orders[0].status).toBe('in_progress')
    expect(hoisted.emitMock).toHaveBeenCalledWith(LOCAL_LEDGER_UPDATED_EVENT, undefined)
  })

  it('loadAll 行归一化对脏价格调用 sanitizePrice 消毒', async () => {
    win.__TAURI_INTERNALS__ = {}
    hoisted.dbSelect.mockResolvedValueOnce([
      { id: 1, client_name: '甲', title: '图', price: -99, deadline: null, status: 'paid', created_at: '', updated_at: '' },
      { id: 2, client_name: '乙', title: '图', price: Number.POSITIVE_INFINITY, deadline: null, status: 'paid', created_at: '', updated_at: '' },
      { id: 3, client_name: '丙', title: '图', price: 12.345, deadline: null, status: 'paid', created_at: '', updated_at: '' }
    ])
    setActivePinia(createPinia())
    const ledger = useLocalLedgerStore()
    await ledger.loadAll()
    expect(ledger.orders.map(o => o.price)).toEqual([0, 0, 12.35])
  })
})

describe('A09-05 · FloatDeadline 跨窗同步与卸载清理', () => {
  it('本地模式已加载状态下收到广播：防抖合并后强制调用 loadAll(true) 并刷新截稿', async () => {
    vi.useFakeTimers()
    win.__TAURI_INTERNALS__ = {}
    const pinia = createPinia()
    const ledger = useLocalLedgerStore(pinia)
    ledger.loaded = true
    ledger.unavailable = false
    ledger.orders = []

    const refreshedRow = fakeOrder({ id: 88, client_name: '新同步客户', deadline: deadlineAfter(2) })
    const loadSpy = vi.spyOn(ledger, 'loadAll').mockImplementation(async () => {
      ledger.orders = [refreshedRow]
      ledger.unavailable = false
      ledger.loaded = true
    })

    root = document.createElement('div')
    document.body.appendChild(root)
    app = createApp(FloatDeadline, { mode: 'local' })
    app.use(pinia)
    app.mount(root)
    await flushMicrotasks()

    expect(loadSpy).not.toHaveBeenCalled()
    const handlers = hoisted.listeners.get(LOCAL_LEDGER_UPDATED_EVENT) ?? []
    expect(handlers).toHaveLength(1)

    // 连续触发两次广播，防抖合并为一次强制只读重刷
    handlers[0]({ payload: null })
    handlers[0]({ payload: null })
    await vi.advanceTimersByTimeAsync(150)
    await flushMicrotasks()

    expect(loadSpy).toHaveBeenCalledTimes(1)
    expect(loadSpy).toHaveBeenCalledWith(true)
    expect(root.textContent).toContain('新同步客户')

    // 卸载时解绑监听
    app.unmount()
    app = null
    expect(hoisted.listeners.get(LOCAL_LEDGER_UPDATED_EVENT) ?? []).toHaveLength(0)
  })

  it('云端模式收到本地账本广播时不触发 loadAll', async () => {
    vi.useFakeTimers()
    win.__TAURI_INTERNALS__ = {}
    const pinia = createPinia()
    const ledger = useLocalLedgerStore(pinia)
    const loadSpy = vi.spyOn(ledger, 'loadAll').mockResolvedValue()

    root = document.createElement('div')
    document.body.appendChild(root)
    app = createApp(FloatDeadline, { mode: 'cloud' })
    app.use(pinia)
    app.mount(root)
    await flushMicrotasks()

    const handlers = hoisted.listeners.get(LOCAL_LEDGER_UPDATED_EVENT) ?? []
    expect(handlers).toHaveLength(1)
    handlers[0]({ payload: null })
    await vi.advanceTimersByTimeAsync(200)
    await flushMicrotasks()

    expect(loadSpy).not.toHaveBeenCalled()
  })

  it('竞态清理：异步 listen 尚未 resolve 时组件已卸载，resolve 后立即调用 unlisten', async () => {
    win.__TAURI_INTERNALS__ = {}
    let resolveListen!: (fn: () => void) => void
    const unlistenSpy = vi.fn()
    hoisted.listenMock.mockImplementationOnce(
      () => new Promise<() => void>((resolve) => { resolveListen = resolve })
    )

    const pinia = createPinia()
    const ledger = useLocalLedgerStore(pinia)
    ledger.loaded = true

    root = document.createElement('div')
    document.body.appendChild(root)
    app = createApp(FloatDeadline, { mode: 'local' })
    app.use(pinia)
    app.mount(root)
    await flushMicrotasks()

    expect(hoisted.listenMock).toHaveBeenCalledTimes(1)
    app.unmount()
    app = null

    resolveListen(unlistenSpy)
    await flushMicrotasks()
    expect(unlistenSpy).toHaveBeenCalledTimes(1)
  })
})

describe('A08-03 · utf8Decode 无 TextDecoder 后备分支 RFC 3629 加固', () => {
  it('拒绝 3/4 字节过长编码与 UTF-16 代理对，保留合法多字节解码', () => {
    const origDesc = Object.getOwnPropertyDescriptor(globalThis, 'TextDecoder')
    Object.defineProperty(globalThis, 'TextDecoder', {
      value: undefined,
      configurable: true,
      writable: true
    })
    try {
      // 合法 ASCII / 中文 / 4 字节 emoji 正常往返
      expect(utf8Decode(utf8Encode('拾绘 🎨 ok'))).toBe('拾绘 🎨 ok')
      // 3 字节过长编码（U+0000 / U+07FF）
      expect(utf8Decode(Uint8Array.from([0xe0, 0x80, 0x80]))).toBeNull()
      expect(utf8Decode(Uint8Array.from([0xe0, 0x9f, 0xbf]))).toBeNull()
      // 4 字节过长编码（U+0000 / U+FFFF）
      expect(utf8Decode(Uint8Array.from([0xf0, 0x80, 0x80, 0x80]))).toBeNull()
      expect(utf8Decode(Uint8Array.from([0xf0, 0x8f, 0xbf, 0xbf]))).toBeNull()
      // UTF-16 代理对码点（U+D800 / U+DFFF）
      expect(utf8Decode(Uint8Array.from([0xed, 0xa0, 0x80]))).toBeNull()
      expect(utf8Decode(Uint8Array.from([0xed, 0xbf, 0xbf]))).toBeNull()
      // 超过 Unicode 上界（U+110000）
      expect(utf8Decode(Uint8Array.from([0xf4, 0x90, 0x80, 0x80]))).toBeNull()
    } finally {
      if (origDesc) Object.defineProperty(globalThis, 'TextDecoder', origDesc)
    }
  })
})
