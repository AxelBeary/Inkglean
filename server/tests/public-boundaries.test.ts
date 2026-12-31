import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanDb, db, seedArtist } from './setup.js'
import { buildApp } from '../src/app.js'
import { buildIcs } from '../src/features/artist/calendar-feed.service.js'
import { resetRateLimitBuckets } from '../src/shared/middleware/rate-limit.js'

describe('公开接口边界', () => {
  beforeEach(() => {
    cleanDb()
    resetRateLimitBuckets()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    resetRateLimitBuckets()
  })

  it('点赞只接受正十进制作品号，且增减分别计数', async () => {
    const artist = seedArtist()
    const id = db.prepare(
      'INSERT INTO artworks (artist_id, image_path, title, sort_order, like_count) VALUES (?, ?, ?, ?, ?)'
    ).run(artist.id, 'images/a.png', 'a', 0, 0).lastInsertRowid
    const app = await buildApp({ logger: false })
    try {
      for (const method of ['POST', 'DELETE'] as const) {
        const hit = (value: string) => app.inject({ method, url: `/api/public/artworks/${value}/like` })
        for (const bad of ['0', '-1', `0${id}`, `${id}.0`, '9007199254740992']) {
          expect((await hit(bad)).statusCode).toBe(400)
        }
        for (let n = 0; n < 5; n++) expect((await hit(String(id))).statusCode).toBe(200)
        expect((await hit(String(id))).statusCode).toBe(429)
      }
    } finally {
      await app.close()
    }
  })

  it('不同作品共享每个来源每分钟 60 次的点赞和取消预算', async () => {
    const app = await buildApp({ logger: false })
    try {
      for (let i = 1; i <= 61; i++) {
        const response = await app.inject({
          method: i % 2 ? 'POST' : 'DELETE',
          url: `/api/public/artworks/${i}/like`
        })
        expect(response.statusCode).toBe(i <= 60 ? 404 : 429)
      }
    } finally {
      await app.close()
    }
  })

  it('仅受信 HTTPS 请求启用 HSTS，同时约束页面来源和嵌入', async () => {
    vi.stubEnv('TRUST_PROXY', 'loopback')
    const app = await buildApp({ logger: false })
    try {
      const plain = await app.inject({ url: '/api/health' })
      expect(plain.headers['strict-transport-security']).toBeUndefined()
      const secure = await app.inject({ url: '/api/health', headers: { 'x-forwarded-proto': 'https' } })
      expect(secure.headers['strict-transport-security']).toBe('max-age=31536000')
      for (const rule of ["base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"]) {
        expect(secure.headers['content-security-policy']).toContain(rule)
      }
    } finally {
      await app.close()
    }
  })

  it('日历名称中不同换行符均为文本', () => {
    const ics = buildIcs({ id: 1, name: 'a\rb\r\nc\nd', calendar_feed_enabled: 1, calendar_feed_token: null })
    expect(ics).toContain('X-WR-CALNAME:a\\nb\\nc\\nd 的排期')
  })
})
