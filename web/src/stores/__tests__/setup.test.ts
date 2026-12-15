// issue #52-7: setup store 的三个写接口必须「先判 res.ok 再解析」
// 旧实现先 res.json() 再判 ok：5xx/反代 HTML 错误页会抛 SyntaxError，
// 把「服务器报错」伪装成「解析失败」，调用方拿不到 status/code 也展示不出错误文案。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

vi.mock('../../i18n/index.js', () => ({
  i18n: { global: { t: (key: string) => key } }
}))

import { useSetupStore } from '../setup'

/** 非 JSON 错误体（反代 502/HTML 错误页的典型形状） */
function htmlResponse(status: number): Response {
  return new Response('<html><body>Bad Gateway</body></html>', {
    status,
    headers: { 'Content-Type': 'text/html' }
  })
}

/** 响应头已到、body 永远卡住（只在 abort 时 reject）的 fetch 替身：模拟半开连接 */
function stubHangingBodyFetch() {
  vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => {
    const signal = init?.signal
    const res = {
      ok: true,
      status: 200,
      json: () => new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
      })
    } as unknown as Response
    return Promise.resolve(res)
  }))
}

/** 推进 15s 超时并排空微任务后读取 promise 的落定状态（未落定 = 'pending'，快速判红不等 vitest 超时） */
async function settleAfterTimeout<T>(p: Promise<T>): Promise<{ state: 'pending' | 'resolved' | 'rejected', value?: T }> {
  const box: { state: 'pending' | 'resolved' | 'rejected', value?: T } = { state: 'pending' }
  p.then(v => { box.state = 'resolved'; box.value = v }, () => { box.state = 'rejected' })
  await vi.advanceTimersByTimeAsync(15_000)
  for (let i = 0; i < 20; i++) await Promise.resolve()
  return box
}

describe('setup store 先判 ok 后解析（issue #52-7）', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    window.localStorage.clear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('submitAdmin：500 + 非法 JSON → 抛带 status 的业务错误，而不是解析错', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(htmlResponse(500))))

    const err = (await useSetupStore().submitAdmin({ qq: '10001' }).catch(e => e)) as {
      message: string; status?: number; code?: string
    }

    expect(err.message).toBe('setup.submitAdminFailed')
    expect(err.status).toBe(500)
    expect(err.code).toBeUndefined()
  })

  it('submitAdmin：409 + JSON 错误体 → 透传后端 error/code/status', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(
      JSON.stringify({ code: 'SETUP_ALREADY_DONE', error: '已完成初始化' }),
      { status: 409, headers: { 'Content-Type': 'application/json' } }
    ))))

    const err = (await useSetupStore().submitAdmin({}).catch(e => e)) as {
      message: string; status?: number; code?: string
    }

    expect(err.message).toBe('已完成初始化')
    expect(err.code).toBe('SETUP_ALREADY_DONE')
    expect(err.status).toBe(409)
  })

  it('confirmTotp：500 + 非法 JSON → 走失败分支而非抛解析错', async () => {
    const store = useSetupStore()
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(htmlResponse(502))))

    const err = (await store.confirmTotp('123456').catch(e => e)) as {
      message: string; status?: number
    }

    expect(err.message).toBe('setup.confirmTotpFailed')
    expect(err.status).toBe(502)
    expect(store.initialized).toBe(false) // 失败不得把向导标成已完成
  })

  it('F0259：响应头已到但 body 卡住 → 15s 计时器仍会中止（覆盖到 body 读完）', async () => {
    // 回归：旧实现 fetch 一 resolve 就 clearTimeout，随后 res.json() 卡在半开连接上会永久 pending
    vi.useFakeTimers()
    try {
      vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => {
        const signal = init?.signal
        const res = {
          ok: true,
          status: 200,
          json: () => new Promise((_resolve, reject) => {
            signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
          })
        } as unknown as Response
        return Promise.resolve(res)
      }))
      const store = useSetupStore()
      const pending = store.submitAdmin({}).then(() => 'resolved' as const, () => 'rejected' as const)
      await vi.advanceTimersByTimeAsync(15_000)
      // 旧实现下 body 永远不 settle，race 立刻返回 'pending'（快速判红，不等 vitest 超时）
      expect(await Promise.race([pending, Promise.resolve('pending' as const)])).toBe('rejected')
    } finally {
      vi.useRealTimers()
    }
  })

  it('F0259：checkStatus 的 body 卡住 → 15s 后返回未知状态，不覆盖已有站点状态', async () => {
    vi.useFakeTimers()
    try {
      stubHangingBodyFetch()
      const store = useSetupStore()
      store.tokenRequired = true
      const box = await settleAfterTimeout(store.checkStatus())
      expect(box.state).toBe('resolved')
      expect(box.value).toBeNull()
      expect(store.tokenRequired).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('F0259：confirmTotp 的 body 卡住 → 15s 计时器中止并抛错，不把向导标成已完成', async () => {
    vi.useFakeTimers()
    try {
      stubHangingBodyFetch()
      const store = useSetupStore()
      const box = await settleAfterTimeout(store.confirmTotp('123456'))
      expect(box.state).toBe('rejected')
      expect(store.initialized).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('确认失败保留重试信息，成功后清空临时安装数据', async () => {
    const store = useSetupStore()
    store.setupToken = store.totpSecret = store.otpauthUri = store.adminQq = 'temporary'
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response('{}', { status: 400 }))
      .mockResolvedValueOnce(new Response('{}')))
    await expect(store.confirmTotp('123456')).rejects.toThrow()
    expect(store.totpSecret).toBe('temporary')
    await store.confirmTotp('123456')
    expect([store.setupToken, store.totpSecret, store.otpauthUri, store.adminQq]).toEqual(['', '', '', ''])
    expect(store.initialized).toBe(true)
  })

  it('成功路径不受影响：ok 才解析并回填管理员字段', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify({
      artist: { qqNumber: '10001', name: '画师A' },
      totpSecret: 'SECRET',
      otpauthUri: 'otpauth://x'
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }))))

    const store = useSetupStore()
    const res = await store.submitAdmin({})
    expect(res.artist.name).toBe('画师A')
    expect(store.adminQq).toBe('10001')
    expect(store.totpSecret).toBe('SECRET')
  })
})
