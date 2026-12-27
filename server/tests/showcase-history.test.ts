// REQ-045 Wave 6（v92 / T18 / T19）真路由测试：门面发布历史归档、上限裁剪、恢复为草稿不覆写线上、隐私隔离与 409 并发冲突
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { db, cleanDb, seedArtist, type ArtistRow } from './setup.js'
import { createSession } from '../src/features/auth/auth.service.js'
import { buildApp } from '../src/app.js'
import { MAX_SHOWCASE_HISTORY } from '../src/features/artist/showcase-config.service.js'

function tokenFor(artist: ArtistRow): string {
  return createSession(artist.id, artist.token_version ?? 0)
}

describe('REQ-045 Wave 6 (v92): 门面发布历史快照与恢复为草稿', () => {
  let app: FastifyInstance

  beforeAll(async () => {
    app = await buildApp({ logger: false })
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(() => {
    cleanDb()
  })

  it('二次发布自动归档旧线上快照；公开页与 profile DTO 绝不泄露 showcase_history', async () => {
    const artist = seedArtist({ subdomain: 'wave6hist', status: 'open' })
    const headers = { authorization: `Bearer ${tokenFor(artist)}` }

    const first = await app.inject({
      method: 'POST',
      url: '/api/artist/showcase/publish',
      headers,
      payload: {
        skeleton: 'gallery',
        templateId: 'classic',
        paletteId: 'paper',
        accentColor: '#356B69',
        blocks: [{ id: 'b1', type: 'intro', span: 'full', hidden: false }]
      }
    })
    expect(first.statusCode).toBe(200)
    expect(first.json().history).toEqual([])

    const second = await app.inject({
      method: 'POST',
      url: '/api/artist/showcase/publish',
      headers,
      payload: {
        skeleton: 'shop',
        templateId: 'folio',
        paletteId: 'moss',
        accentColor: '#3F5E80',
        blocks: [{ id: 'b2', type: 'pricing', span: 'full', hidden: false }]
      }
    })
    expect(second.statusCode).toBe(200)
    const state = second.json()
    expect(state.published.skeleton).toBe('shop')
    expect(state.history).toHaveLength(1)
    expect(state.history[0].config).toMatchObject({
      skeleton: 'gallery',
      templateId: 'classic',
      paletteId: 'paper',
      accentColor: '#356B69'
    })

    // 公开主页与 /api/artist/profile 严禁泄露 showcase_history
    const pub = (await app.inject({ method: 'GET', url: `/api/artists/${artist.subdomain}` })).json()
    expect(pub.showcase_history).toBeUndefined()
    expect(pub.showcaseConfig.skeleton).toBe('shop')

    const prof = (await app.inject({ method: 'GET', url: '/api/artist/profile', headers })).json()
    expect(prof.showcase_history).toBeUndefined()
  })

  it('恢复历史快照只写入 showcase_draft，绝不覆盖线上已发布态，且受 If-Match 乐观锁保护', async () => {
    const artist = seedArtist({ subdomain: 'wave6restore', status: 'open' })
    const headers = { authorization: `Bearer ${tokenFor(artist)}` }

    await app.inject({
      method: 'POST',
      url: '/api/artist/showcase/publish',
      headers,
      payload: {
        skeleton: 'brand',
        templateId: 'atelier',
        paletteId: 'dusk',
        accentColor: '#5E5494',
        blocks: [{ id: 'old-1', type: 'gallery', span: 'full', hidden: false }]
      }
    })
    const second = await app.inject({
      method: 'POST',
      url: '/api/artist/showcase/publish',
      headers,
      payload: {
        skeleton: 'shop',
        templateId: 'classic',
        paletteId: 'paper',
        accentColor: '#356B69',
        blocks: [{ id: 'new-1', type: 'pricing', span: 'full', hidden: false }]
      }
    })
    const stateAfterSecond = second.json()
    const historyId = stateAfterSecond.history[0].id as string
    const staleRevision = '0'.repeat(64)

    // 过期 revision 必须返回 409 SHOWCASE_CONFLICT，不改动草稿与线上
    const conflict = await app.inject({
      method: 'POST',
      url: `/api/artist/showcase/history/${historyId}/restore`,
      headers: { ...headers, 'if-match': staleRevision }
    })
    expect(conflict.statusCode).toBe(409)
    expect(conflict.json().code).toBe('SHOWCASE_CONFLICT')

    // 正确 revision 恢复历史为新草稿
    const restored = await app.inject({
      method: 'POST',
      url: `/api/artist/showcase/history/${historyId}/restore`,
      headers: { ...headers, 'if-match': stateAfterSecond.revision }
    })
    expect(restored.statusCode).toBe(200)
    const nextState = restored.json()
    expect(nextState.hasDraft).toBe(true)
    expect(nextState.draft).toMatchObject({
      skeleton: 'brand',
      templateId: 'atelier',
      paletteId: 'dusk',
      accentColor: '#5E5494'
    })
    // 线上已发布态和公开端点必须保持 shop / classic / paper 不动
    expect(nextState.published).toMatchObject({
      skeleton: 'shop',
      templateId: 'classic',
      paletteId: 'paper',
      accentColor: '#356B69'
    })
    const live = (await app.inject({ method: 'GET', url: `/api/artists/${artist.subdomain}` })).json()
    expect(live.showcaseConfig.skeleton).toBe('shop')
    expect(live.templateId).toBe('classic')
    expect(live.paletteId).toBe('paper')
    expect(live.accentColor).toBe('#356B69')

    // 不存在的 historyId 返回 404
    const missing = await app.inject({
      method: 'POST',
      url: '/api/artist/showcase/history/sh-does-not-exist/restore',
      headers
    })
    expect(missing.statusCode).toBe(404)
    expect(missing.json().code).toBe('SHOWCASE_HISTORY_NOT_FOUND')
  })

  it('连续发布超过上限时历史列表严格裁剪至 MAX_SHOWCASE_HISTORY 且最新在前', async () => {
    const artist = seedArtist({ subdomain: 'wave6cap', status: 'open' })
    const headers = { authorization: `Bearer ${tokenFor(artist)}` }
    const skeletons = ['gallery', 'brand', 'shop'] as const

    for (let i = 0; i < MAX_SHOWCASE_HISTORY + 4; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/artist/showcase/publish',
        headers,
        payload: {
          skeleton: skeletons[i % skeletons.length],
          blocks: [{ id: `blk-${i}`, type: 'intro', span: 'full', hidden: false }]
        }
      })
      expect(res.statusCode).toBe(200)
    }

    const latest = (await app.inject({ method: 'GET', url: '/api/artist/showcase', headers })).json()
    expect(latest.history).toHaveLength(MAX_SHOWCASE_HISTORY)
    // 最新归档的应是倒数第二次发布（blk-12）
    expect(latest.history[0].config.blocks[0].id).toBe(`blk-${MAX_SHOWCASE_HISTORY + 2}`)
    const mig = db.prepare('SELECT version FROM schema_migrations WHERE version = 92').get() as { version: number } | undefined
    expect(mig?.version).toBe(92)
  })
})
