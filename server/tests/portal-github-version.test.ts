import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { db, cleanDb } from './setup.js'
import { buildApp } from '../src/app.js'
import { resetRateLimitBuckets } from '../src/shared/middleware/rate-limit.js'
import * as ghService from '../src/features/portal/github-version.service.js'

/**
 * 门户 GitHub 版本号代理（v88）——卡 t-mwzxgd9c-6w0kr6 验收第 5 条：
 *   GET /api/public/github-version：4 秒超时 + 30 分钟缓存 + 失败返回 live:false 不 500
 *
 * 覆盖三个硬约束（逐条独立用例，不合并成一个「三合一」断言）：
 *   1. 失败（404/403/网络错/超时）一律 live:false + 字段全 null，**HTTP 200 而非 5xx**；
 *   2. 30 分钟内存缓存：TTL 内不重拉；失败结果同样缓存（防 GitHub 挂了时每个访客放大故障）；
 *   3. 只解析 tag_name / published_at / html_url 三个字段——**不取 stars/forks/issues**。
 */

/** 一份「像真的」release 响应：带上会被误取的字段，用来证明我们没有把它们透出去 */
const RELEASE_OK = {
  tag_name: 'v1.2.0',
  published_at: '2026-11-28T10:00:00Z',
  html_url: 'https://github.com/AxelBeary/Inkglean/releases/tag/v1.2.0',
  // ⛔ 以下字段一律不得出现在响应体里（卡面明确否掉）
  name: 'v1.2.0 发版',
  body: 'release notes',
  stargazers_count: 999,
  forks_count: 88,
  open_issues_count: 7,
  watchers_count: 42,
  author: { login: 'AxelBeary' }
}

describe('v88: 门户 GitHub 版本号代理', () => {
  let app: FastifyInstance
  const realFetch = global.fetch

  beforeEach(async () => {
    cleanDb()
    resetRateLimitBuckets()
    ghService._resetReleaseCache()
    delete process.env.GITHUB_TOKEN
    app = await buildApp({ logger: false })
    await app.ready()
  })

  afterEach(() => {
    global.fetch = realFetch
    delete process.env.GITHUB_TOKEN
    ghService._resetReleaseCache()
  })

  /** 把 fetch 换成一个返回给定响应的假实现，并记录调用次数 */
  function stubFetch(impl: () => Promise<unknown>): { calls: number } {
    const state = { calls: 0 }
    global.fetch = vi.fn(async () => { state.calls += 1; return impl() }) as unknown as typeof fetch
    return state
  }

  interface GhBody {
    tag: string | null
    publishedAt: string | null
    url: string | null
    live: boolean
  }

  it('TC-GH-01: 拉取成功 → { tag, publishedAt, url, live:true }，只这三字段', async () => {
    stubFetch(async () => ({ ok: true, json: async () => RELEASE_OK }))
    const res = await app.inject({ method: 'GET', url: '/api/public/github-version' })
    expect(res.statusCode).toBe(200)
    const body = res.json() as GhBody
    expect(body).toEqual({
      tag: 'v1.2.0',
      publishedAt: '2026-11-28T10:00:00Z',
      url: 'https://github.com/AxelBeary/Inkglean/releases/tag/v1.2.0',
      live: true
    })
    // 契约形状钉死：**多一个字段就算违约**（stars/forks/issues 已明确不要）
    expect(Object.keys(body).sort()).toEqual(['live', 'publishedAt', 'tag', 'url'].sort())
  })

  it('TC-GH-02: GitHub 返回 404/403/5xx → HTTP 200 + live:false + 字段全 null（绝不 500）', async () => {
    for (const status of [404, 403, 500, 503]) {
      ghService._resetReleaseCache()
      stubFetch(async () => ({ ok: false, status, json: async () => ({ message: 'nope' }) }))
      const res = await app.inject({ method: 'GET', url: '/api/public/github-version' })
      expect(res.statusCode, 'HTTP ' + status + ' 时首页端点必须仍然 200').toBe(200)
      expect(res.json()).toEqual({ tag: null, publishedAt: null, url: null, live: false })
    }
  })

  it('TC-GH-03: 网络异常（fetch 抛错）→ live:false 且不 500', async () => {
    stubFetch(async () => { throw new Error('ECONNREFUSED') })
    const res = await app.inject({ method: 'GET', url: '/api/public/github-version' })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ tag: null, publishedAt: null, url: null, live: false })
  })

  it('TC-GH-04: 缺 tag_name（返回了 JSON 但没有可用版本）→ 按降级处理', async () => {
    stubFetch(async () => ({ ok: true, json: async () => ({ published_at: '2026-01-01T00:00:00Z' }) }))
    const res = await app.inject({ method: 'GET', url: '/api/public/github-version' })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ tag: null, publishedAt: null, url: null, live: false })
  })

  it('TC-GH-05: 30 分钟内存缓存——TTL 内重复请求只打一次 GitHub', async () => {
    const state = stubFetch(async () => ({ ok: true, json: async () => RELEASE_OK }))
    for (let i = 0; i < 5; i++) {
      const res = await app.inject({ method: 'GET', url: '/api/public/github-version' })
      expect(res.statusCode).toBe(200)
    }
    expect(state.calls, '5 次请求只应打 1 次 GitHub').toBe(1)
  })

  it('TC-GH-06: 失败结果同样缓存——GitHub 挂了时不会被每个访客反复重试放大', async () => {
    const state = stubFetch(async () => { throw new Error('down') })
    for (let i = 0; i < 3; i++) {
      const res = await app.inject({ method: 'GET', url: '/api/public/github-version' })
      expect(res.statusCode).toBe(200)
      expect((res.json() as GhBody).live).toBe(false)
    }
    expect(state.calls, '失败态也应走缓存，3 次请求只打 1 次').toBe(1)
  })

  it('TC-GH-07: 缓存 TTL 是 30 分钟、超时是 4 秒（常量契约，防被悄悄改小/改大）', () => {
    expect(ghService.CACHE_TTL_MS).toBe(30 * 60 * 1000)
    expect(ghService.FETCH_TIMEOUT_MS).toBe(4000)
    expect(ghService.GITHUB_REPO).toBe('AxelBeary/Inkglean')
  })

  it('TC-GH-08: 4 秒超时真的会中止——fetch 挂死时既不 500 也不无限等', async () => {
    // 假 fetch：永不 resolve，只在 signal abort 时 reject（模拟 TCP 挂死）
    let aborted = false
    global.fetch = vi.fn((_url: unknown, init?: { signal?: AbortSignal }) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          aborted = true
          reject(new Error('The operation was aborted'))
        })
      })
    }) as unknown as typeof fetch

    const t0 = Date.now()
    const res = await app.inject({ method: 'GET', url: '/api/public/github-version' })
    const elapsed = Date.now() - t0
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ tag: null, publishedAt: null, url: null, live: false })
    expect(aborted, '超时必须真的触发 AbortController.abort()').toBe(true)
    // 允许少量调度开销；超过 4s + 2s 说明超时没接上
    expect(elapsed).toBeLessThan(ghService.FETCH_TIMEOUT_MS + 2000)
  })

  it('TC-GH-09: 配了 GITHUB_TOKEN 就带上 Authorization，没配就不带（不因缺 token 拒绝服务）', async () => {
    const seen: Array<Record<string, string>> = []
    global.fetch = vi.fn(async (_url: unknown, init?: { headers?: Record<string, string> }) => {
      seen.push(init?.headers ?? {})
      return { ok: true, json: async () => RELEASE_OK }
    }) as unknown as typeof fetch

    await app.inject({ method: 'GET', url: '/api/public/github-version' })
    expect(seen[0].Authorization).toBeUndefined()
    expect(seen[0]['User-Agent']).toBeTruthy()

    ghService._resetReleaseCache()
    process.env.GITHUB_TOKEN = 'ghp_test_token_placeholder'
    await app.inject({ method: 'GET', url: '/api/public/github-version' })
    expect(seen[1].Authorization).toBe('Bearer ghp_test_token_placeholder')
  })

  it('TC-GH-10: 拉的是 releases/latest（不是 commits/master，那是管理端更新检查的口径）', async () => {
    const urls: string[] = []
    global.fetch = vi.fn(async (url: unknown) => {
      urls.push(String(url))
      return { ok: true, json: async () => RELEASE_OK }
    }) as unknown as typeof fetch
    await app.inject({ method: 'GET', url: '/api/public/github-version' })
    expect(urls[0]).toBe('https://api.github.com/repos/AxelBeary/Inkglean/releases/latest')
  })

  it('TC-GH-11: 公开端点匿名可访问（不需要登录）', async () => {
    stubFetch(async () => ({ ok: true, json: async () => RELEASE_OK }))
    const res = await app.inject({ method: 'GET', url: '/api/public/github-version' })
    expect(res.statusCode).toBe(200)
  })
})
