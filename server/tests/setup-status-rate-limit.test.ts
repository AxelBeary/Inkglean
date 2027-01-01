// Code Scanning #33（js/missing-rate-limiting）：GET /api/setup/status 限流回归
// 覆盖：真实 buildApp() 入口下同 IP 60 次/分钟放行、第 61 次 429 RATE_LIMITED、
// 滑动窗口满 60s 恢复单次名额，以及不同 IP 桶相互隔离。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { db, cleanDb } from './setup.js'
import { initDatabase } from '../src/db/init.js'
import { buildApp } from '../src/app.js'
import { resetRateLimitBuckets } from '../src/shared/middleware/rate-limit.js'

describe('Code Scanning #33: GET /api/setup/status 限流', () => {
  let app: FastifyInstance

  beforeEach(async () => {
    cleanDb()
    resetRateLimitBuckets()
    initDatabase(db)
    db.prepare("UPDATE platform_config SET value = '' WHERE key = 'admin_qq'").run()
    db.prepare("UPDATE platform_config SET value = '' WHERE key = 'setup_completed'").run()
    app = await buildApp({ logger: false })
    await app.ready()
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    resetRateLimitBuckets()
    await app.close()
  })

  it('同 IP 60 次/分钟放行，第 61 次返回 429 RATE_LIMITED，滑动窗口到期后恢复放行', async () => {
    const start = Date.now()
    const now = vi.spyOn(Date, 'now').mockReturnValue(start)
    const read = () => app.inject({ method: 'GET', url: '/api/setup/status' })

    const first = await read()
    expect(first.statusCode).toBe(200)
    expect(first.json()).toEqual({ initialized: false, tokenRequired: expect.any(Boolean) })

    now.mockReturnValue(start + 10_000)
    for (let i = 1; i < 60; i++) {
      expect((await read()).statusCode).toBe(200)
    }

    const blocked = await read()
    expect(blocked.statusCode).toBe(429)
    expect(blocked.json()).toMatchObject({ code: 'RATE_LIMITED' })

    now.mockReturnValue(start + 59_999)
    expect((await read()).statusCode).toBe(429)

    // 首个请求刚出窗口，仅释放 1 个名额
    now.mockReturnValue(start + 60_000)
    expect((await read()).statusCode).toBe(200)
    expect((await read()).statusCode).toBe(429)
  })

  it('按 IP 独立计桶：单一来源打满后不影响其他 IP 正常探测', async () => {
    const readFrom = (remoteAddress: string) =>
      app.inject({ method: 'GET', url: '/api/setup/status', remoteAddress })

    for (let i = 0; i < 60; i++) {
      expect((await readFrom('10.0.0.1')).statusCode).toBe(200)
    }
    const blocked = await readFrom('10.0.0.1')
    expect(blocked.statusCode).toBe(429)
    expect(blocked.json()).toMatchObject({ code: 'RATE_LIMITED' })

    const other = await readFrom('10.0.0.2')
    expect(other.statusCode).toBe(200)
    expect(other.json()).toEqual({ initialized: false, tokenRequired: expect.any(Boolean) })
  })
})
