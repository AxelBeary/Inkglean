// useExposure —— 展示位曝光采集（B7）
//
// 钉住的四条硬口径（卡面验收）：
//   ① IO 0.6 + 停留 0.8s 才算一次曝光（露一半就记、或刚露出还没停够都不算）；
//   ② 每会话每位置只记一次（sessionStorage 标记，重复挂载不重复记）；
//   ③ sendBeacon 批量发送；不可用时退 fetch keepalive；1.5s 定时兜底 flush；
//   ④ **DNT / GPC 开了就完全不采集**（不入队、不写 sessionStorage、不发请求）。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

/** IO 桩：手动驱动回调，避免依赖真实视口 */
class FakeIO {
  static instances: FakeIO[] = []
  readonly callback: (entries: Array<{ isIntersecting: boolean; target: Element }>) => void
  readonly options: IntersectionObserverInit | undefined
  readonly observed: Element[] = []
  disconnected = false
  constructor(cb: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    this.callback = cb as unknown as FakeIO['callback']
    this.options = options
    FakeIO.instances.push(this)
  }
  observe(el: Element): void { this.observed.push(el) }
  unobserve(): void { /* 本套件不覆盖 */ }
  disconnect(): void { this.disconnected = true }
  takeRecords(): [] { return [] }
  /** 驱动一次「进入视口」 */
  intersect(el: Element): void { this.callback([{ isIntersecting: true, target: el }]) }
  /** 驱动一次「离开视口」 */
  leave(el: Element): void { this.callback([{ isIntersecting: false, target: el }]) }
}

/**
 * 载入一份干净的 useExposure（模块级队列是单例，必须逐用例重置）。
 * 同时登记到 loadedModules：队列/定时器是模块级状态，不显式清空会跨用例泄漏
 * （上一个用例的 1.5s 定时器会在后面的用例里真的发出请求，把 spy 计数搅乱）。
 */
type ExposureModule = typeof import('../useExposure')
const loadedModules: ExposureModule[] = []

async function loadModule(): Promise<ExposureModule> {
  vi.resetModules()
  const mod = await import('../useExposure')
  loadedModules.push(mod)
  return mod
}

function setDnt(value: string | null): void {
  Object.defineProperty(window.navigator, 'doNotTrack', { value, configurable: true })
}

function setGpc(value: boolean | undefined): void {
  Object.defineProperty(window.navigator, 'globalPrivacyControl', { value, configurable: true })
}

const sentBodies: string[] = []

beforeEach(() => {
  FakeIO.instances = []
  sentBodies.length = 0
  vi.stubGlobal('IntersectionObserver', FakeIO)
  window.sessionStorage.clear()
  // PR #126 合入后 statsConsent 存在且**默认 deny**（匿名统计默认关，用户点了页脚开关才 allow）。
  // 本套件的「发送」用例测的是曝光链路本身，故先显式置 allow；
  // 「默认 deny → 一条都不发」这条隐私契约见 TC-EXW-17。
  window.localStorage.setItem('huiyue_stats_consent', 'allow')
  setDnt(null)
  setGpc(undefined)
  Object.defineProperty(window.navigator, 'sendBeacon', {
    value: (_url: string, data: Blob) => {
      // Blob 内容在 happy-dom 下是异步可读的，这里同步读取 text() 的 promise 结果不可靠，
      // 故改用附带的可读副本：测试只关心「发了什么」，用 FileReader 等价的 text() 在断言前 await。
      ;(data as Blob & { __capturedBody?: Promise<string> }).__capturedBody = data.text()
      sentBodies.push('__PENDING__')
      return true
    },
    configurable: true
  })
})

afterEach(() => {
  // 先清各模块的队列与定时器，再还计时器——顺序反了会让清空后的 flush 立即跑一遍
  for (const mod of loadedModules.splice(0)) mod.__resetExposureForTest()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  window.sessionStorage.clear()
  window.localStorage.removeItem('huiyue_stats_consent')
})

describe('useExposure：隐私开关（硬口径 ④）', () => {
  it('TC-EXW-01: DNT=1 → isOptedOut 为真，trackExposure 不入队、不写 sessionStorage', async () => {
    setDnt('1')
    const mod = await loadModule()
    expect(mod.isOptedOut()).toBe(true)
    expect(mod.canCollect()).toBe(false)
    mod.trackExposure('alice', 'impression', 'hub')
    expect(mod.__peekQueue()).toEqual([])
    expect(window.sessionStorage.length).toBe(0)
  })

  it('TC-EXW-02: GPC=true → 同样完全跳过（DNT 未设也算退出）', async () => {
    setGpc(true)
    const mod = await loadModule()
    expect(mod.isOptedOut()).toBe(true)
    mod.trackExposure('alice', 'impression', 'hub')
    expect(mod.__peekQueue()).toEqual([])
  })

  it('TC-EXW-03: DNT=yes（部分浏览器的取值）也按退出处理；DNT=0 + GPC=false 才采集', async () => {
    setDnt('yes')
    let mod = await loadModule()
    expect(mod.isOptedOut()).toBe(true)

    setDnt('0')
    setGpc(false)
    mod = await loadModule()
    expect(mod.isOptedOut()).toBe(false)
    mod.trackExposure('alice', 'impression', 'hub')
    expect(mod.__peekQueue()).toHaveLength(1)
  })

  it('TC-EXW-04: DNT 开启时 useImpression **连观察者都不挂**（不是挂了再过滤）', async () => {
    setDnt('1')
    const mod = await loadModule()
    const attach = mod.useImpression(() => 'alice', 'impression', 'hub')
    attach(document.createElement('article'))
    expect(FakeIO.instances).toHaveLength(0)
    expect(window.sessionStorage.length).toBe(0)
  })

  // #188-7：注释里承诺的 TC-EXW-17（本套件 beforeAll 一直置 allow，此前没有任何 deny 用例）
  it('TC-EXW-17: 默认 deny → 不写 sessionStorage 的 seen 标记、不挂观察者、一条都不发', async () => {
    window.localStorage.removeItem('huiyue_stats_consent')
    vi.useFakeTimers()
    const beaconSpy = vi.fn((_url: string, _data: Blob) => true)
    Object.defineProperty(window.navigator, 'sendBeacon', { value: beaconSpy, configurable: true })
    const mod = await loadModule()
    expect(mod.canCollect()).toBe(false)

    // 挂观察者入口：默认 deny 时连 IO 都不建、sessionStorage 一字不写
    mod.useImpression(() => 'alice', 'impression', 'hub')(document.createElement('article'))
    expect(FakeIO.instances).toHaveLength(0)
    expect(window.sessionStorage.length).toBe(0)

    // 直接入口同样不得写 seen 标记、不得入队
    mod.trackExposureOnce('alice', 'impression', 'hub')
    expect(window.sessionStorage.length).toBe(0)
    expect(mod.__peekQueue()).toEqual([])

    vi.advanceTimersByTime(2000)
    await vi.runAllTicks()
    expect(beaconSpy).not.toHaveBeenCalled()
  })
})

describe('useExposure：IO 阈值 + 停留（硬口径 ①）', () => {
  it('TC-EXW-05: 观察者用 threshold 0.6；露出但未满 800ms 不入队', async () => {
    vi.useFakeTimers()
    const mod = await loadModule()
    const attach = mod.useImpression(() => 'alice', 'impression', 'hub')
    const el = document.createElement('article')
    attach(el)

    expect(FakeIO.instances).toHaveLength(1)
    expect(FakeIO.instances[0].options?.threshold).toBe(0.6)
    expect(mod.IO_THRESHOLD).toBe(0.6)
    expect(mod.DWELL_MS).toBe(800)

    FakeIO.instances[0].intersect(el)
    vi.advanceTimersByTime(799)
    expect(mod.__peekQueue()).toEqual([])
    expect(window.sessionStorage.length).toBe(0)

    vi.advanceTimersByTime(1)
    expect(mod.__peekQueue()).toEqual([{ slug: 'alice', kind: 'impression', surface: 'hub' }])
  })

  it('TC-EXW-06: 中途离开视口 → 停留计时作废，再次进入需重新等满 800ms', async () => {
    vi.useFakeTimers()
    const mod = await loadModule()
    const attach = mod.useImpression(() => 'alice', 'impression', 'hub')
    const el = document.createElement('article')
    attach(el)

    FakeIO.instances[0].intersect(el)
    vi.advanceTimersByTime(500)
    FakeIO.instances[0].leave(el)
    vi.advanceTimersByTime(400) // 若计时没作废，此刻已 900ms
    expect(mod.__peekQueue()).toEqual([])

    FakeIO.instances[0].intersect(el)
    vi.advanceTimersByTime(799)
    expect(mod.__peekQueue()).toEqual([])
    vi.advanceTimersByTime(1)
    expect(mod.__peekQueue()).toHaveLength(1)
  })

  it('TC-EXW-07b: 同一元素重复 attach **不重置停留计时**（inline :ref 每次父组件重渲染都会重跑）', async () => {
    vi.useFakeTimers()
    const mod = await loadModule()
    const attach = mod.useImpression(() => 'alice', 'impression', 'hub')
    const el = document.createElement('article')
    attach(el)
    FakeIO.instances[0].intersect(el)
    vi.advanceTimersByTime(700)
    // 父组件重渲染 → 同一个 el 再次回调：不能把 700ms 清零
    attach(el)
    vi.advanceTimersByTime(100)
    expect(mod.__peekQueue()).toHaveLength(1)
  })

  it('TC-EXW-07c: 记过之后即使模板 ref 再次回调，也不再记第二次', async () => {
    vi.useFakeTimers()
    // 断言口径修正（合批后）：改用「累计发出的事件数」而不是队列快照。
    // 原因：合批把 statsConsent 从异步 glob 探测改成静态 import 后，1.5s 兜底 flush 在
    // fake timers 下真的会跑了。旧断言 advance 2000ms 之后读 __peekQueue() 期望 1，
    // 但那 1500ms 时队列已被 flush 抽干 → 读到的必然是 0，与「有没有记第二次」无关。
    // 本用例要钉的是「记第二次」这件事，故数发出去了几条，而不是队列里剩几条。
    const sent: string[] = []
    Object.defineProperty(window.navigator, 'sendBeacon', {
      value: (_url: string, data: Blob) => {
        void data.text().then((t) => sent.push(t))
        return true
      },
      configurable: true
    })
    const mod = await loadModule()
    const attach = mod.useImpression(() => 'alice', 'impression', 'hub')
    const el = document.createElement('article')
    attach(el)
    FakeIO.instances[0].intersect(el)
    vi.advanceTimersByTime(800)
    expect(mod.__peekQueue()).toHaveLength(1)

    const ioCount = FakeIO.instances.length
    attach(el)
    vi.advanceTimersByTime(2000) // 足够让「万一真的记了第二次」也发出去
    await vi.runAllTicks()

    // 只发过一批，且那一批里只有 1 条 —— 没有第二次
    expect(sent).toHaveLength(1)
    expect((JSON.parse(sent[0]) as { events: unknown[] }).events).toHaveLength(1)
    // 也没有为同一元素再建观察者
    expect(FakeIO.instances).toHaveLength(ioCount)
  })

  it('TC-EXW-07: 记过之后断开观察者（同会话不再观察同一张卡）', async () => {
    vi.useFakeTimers()
    const mod = await loadModule()
    const attach = mod.useImpression(() => 'alice', 'impression', 'hub')
    const el = document.createElement('article')
    attach(el)
    FakeIO.instances[0].intersect(el)
    vi.advanceTimersByTime(800)
    expect(FakeIO.instances[0].disconnected).toBe(true)
  })
})

describe('useExposure：每会话每位置一次（硬口径 ②）', () => {
  it('TC-EXW-08: 已标记的 (slug,kind,surface) 不再挂观察者（同会话第二次渲染直接跳过）', async () => {
    vi.useFakeTimers()
    const mod = await loadModule()
    const first = mod.useImpression(() => 'alice', 'impression', 'hub')
    const el = document.createElement('article')
    first(el)
    FakeIO.instances[0].intersect(el)
    vi.advanceTimersByTime(800)
    expect(window.sessionStorage.getItem('ig:exp:impression:hub:alice')).toBe('1')

    // 重新挂（模拟同会话内再次进入该页）：不再建观察者
    const before = FakeIO.instances.length
    mod.useImpression(() => 'alice', 'impression', 'hub')(document.createElement('article'))
    expect(FakeIO.instances).toHaveLength(before)
  })

  it('TC-EXW-09: 去重键含 kind——同一画师的 impression 不会顶掉 visit', async () => {
    const mod = await loadModule()
    const el = document.createElement('article')
    // impression 先记
    vi.useFakeTimers()
    mod.useImpression(() => 'alice', 'impression', 'hub')(el)
    FakeIO.instances[0].intersect(el)
    vi.advanceTimersByTime(800)
    vi.useRealTimers()

    // visit 仍可记（不同 kind）
    mod.trackExposureOnce('alice', 'visit', 'hub')
    expect(mod.__peekQueue().map(e => e.kind)).toEqual(['impression', 'visit'])
    // 再记一次 visit → 被去重
    mod.trackExposureOnce('alice', 'visit', 'hub')
    expect(mod.__peekQueue().filter(e => e.kind === 'visit')).toHaveLength(1)
  })

  // #188-7：同一 slug 在移动/桌面两套 DOM 各挂一个观察者 → 挂载时都通过检查，触发时必须互斥
  it('TC-EXW-18: 同 slug 两个观察者各露 800ms → 只计一次（跨实例去重）', async () => {
    vi.useFakeTimers()
    const mod = await loadModule()
    const el1 = document.createElement('article')
    const el2 = document.createElement('article')
    mod.useImpression(() => 'alice', 'impression', 'hub')(el1)
    mod.useImpression(() => 'alice', 'impression', 'hub')(el2)
    expect(FakeIO.instances).toHaveLength(2)

    FakeIO.instances[0].intersect(el1)
    FakeIO.instances[1].intersect(el2)
    vi.advanceTimersByTime(800)

    expect(mod.__peekQueue()).toHaveLength(1)
    expect(window.sessionStorage.length).toBe(1)
  })

  it('TC-EXW-10: 不同 surface / 不同 slug 互不干扰', async () => {
    const mod = await loadModule()
    mod.trackExposureOnce('alice', 'impression', 'hub')
    mod.trackExposureOnce('alice', 'impression', 'list')
    mod.trackExposureOnce('bob', 'impression', 'hub')
    expect(mod.__peekQueue()).toHaveLength(3)
  })
})

describe('useExposure：发送（硬口径 ③）', () => {
  it('TC-EXW-11: 1.5s 定时兜底——入队后到点自动 flush，走 sendBeacon 且带 Blob(application/json)', async () => {
    vi.useFakeTimers()
    const beaconSpy = vi.fn((_url: string, _data: Blob) => true)
    Object.defineProperty(window.navigator, 'sendBeacon', { value: beaconSpy, configurable: true })
    const mod = await loadModule()
    mod.trackExposure('alice', 'impression', 'hub')
    expect(mod.__peekQueue()).toHaveLength(1)
    expect(beaconSpy).not.toHaveBeenCalled()

    expect(mod.FLUSH_DELAY_MS).toBe(1500)
    vi.advanceTimersByTime(1500)
    await vi.waitFor(() => expect(beaconSpy).toHaveBeenCalledTimes(1))

    const [url, blob] = beaconSpy.mock.calls[0]
    expect(url).toBe('/api/portal/exposure')
    expect(blob.type).toBe('application/json')
    expect(JSON.parse(await blob.text())).toEqual({ events: [{ slug: 'alice', kind: 'impression', surface: 'hub' }] })
    expect(mod.__peekQueue()).toEqual([])
  })

  it('TC-EXW-12: 批量切片 ≤ 40（一次 flush 只发 40 条，其余继续发）', async () => {
    vi.useFakeTimers()
    // 参数签名显式声明：vi.fn(() => true) 的 calls 元组是空参数，取 calls[0][1] 会被 TS 判越界
    const beaconSpy = vi.fn((_url: string, _data: Blob) => true)
    Object.defineProperty(window.navigator, 'sendBeacon', { value: beaconSpy, configurable: true })
    const mod = await loadModule()
    for (let i = 0; i < 45; i++) mod.trackExposure(`artist-${i}`, 'impression', 'hub')
    vi.advanceTimersByTime(1500)
    await vi.waitFor(() => expect(beaconSpy.mock.calls.length).toBeGreaterThanOrEqual(2))

    const first = JSON.parse(await beaconSpy.mock.calls[0][1].text()) as { events: unknown[] }
    const second = JSON.parse(await beaconSpy.mock.calls[1][1].text()) as { events: unknown[] }
    expect(first.events).toHaveLength(40)
    expect(second.events).toHaveLength(5)
    expect(mod.MAX_BATCH).toBe(40)
  })

  it('TC-EXW-13: sendBeacon 不可用 → 退 fetch keepalive（同 URL 同 body）', async () => {
    vi.useFakeTimers()
    Object.defineProperty(window.navigator, 'sendBeacon', { value: undefined, configurable: true })
    const fetchSpy = vi.fn(() => Promise.resolve(new Response('{}', { status: 200 })))
    vi.stubGlobal('fetch', fetchSpy)
    const mod = await loadModule()
    mod.trackExposure('alice', 'peek', 'peek')
    vi.advanceTimersByTime(1500)

    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1))
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit & { keepalive?: boolean }]
    expect(url).toBe('/api/portal/exposure')
    expect(init.method).toBe('POST')
    expect(init.keepalive).toBe(true)
    expect(JSON.parse(String(init.body))).toEqual({ events: [{ slug: 'alice', kind: 'peek', surface: 'peek' }] })
  })

  it('TC-EXW-14: 发送前再判一次隐私开关——入队后才开 DNT 的，一条都不发且队列被清空', async () => {
    vi.useFakeTimers()
    const beaconSpy = vi.fn(() => true)
    Object.defineProperty(window.navigator, 'sendBeacon', { value: beaconSpy, configurable: true })
    const mod = await loadModule()
    mod.trackExposure('alice', 'impression', 'hub')
    setDnt('1')
    vi.advanceTimersByTime(1500)
    await vi.waitFor(() => expect(mod.__peekQueue()).toEqual([]))
    expect(beaconSpy).not.toHaveBeenCalled()
  })

  it('TC-EXW-15: pagehide 触发 flush（页面关闭也能发出去）', async () => {
    const beaconSpy = vi.fn((_url: string, _data: Blob) => true)
    Object.defineProperty(window.navigator, 'sendBeacon', { value: beaconSpy, configurable: true })
    const mod = await loadModule()
    mod.trackExposure('alice', 'impression', 'hub')
    const before = beaconSpy.mock.calls.length
    window.dispatchEvent(new Event('pagehide'))
    await vi.waitFor(() => expect(beaconSpy.mock.calls.length).toBeGreaterThan(before))
    // 断言发出去的确实是这一条（不是别处残留的批次）
    const bodies = await Promise.all(beaconSpy.mock.calls.slice(before).map(c => c[1].text()))
    expect(bodies.some(b => b.includes('"slug":"alice"'))).toBe(true)
    expect(mod.__peekQueue()).toEqual([])
  })

  it('TC-EXW-16: visibilitychange(hidden) 触发 flush；visible 不触发', async () => {
    const beaconSpy = vi.fn(() => true)
    Object.defineProperty(window.navigator, 'sendBeacon', { value: beaconSpy, configurable: true })
    const mod = await loadModule()
    mod.trackExposure('alice', 'impression', 'hub')

    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(beaconSpy).not.toHaveBeenCalled()

    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.waitFor(() => expect(beaconSpy).toHaveBeenCalledTimes(1))
  })
})
