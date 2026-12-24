// REQ-045 Wave 5（v91）真路由 + 迁移测试：画师门面草稿 / 已发布双态隔离
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { db, cleanDb, seedArtist, type ArtistRow } from './setup.js'
import { createSession } from '../src/features/auth/auth.service.js'
import { buildApp } from '../src/app.js'

function tokenFor(artist: ArtistRow): string {
  return createSession(artist.id, artist.token_version ?? 0)
}

describe('REQ-045 Wave 5 (v91): 画师门面草稿与线上发布双态隔离', () => {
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

  it('真实 initDatabase 路径已记录 v91 迁移且 artists 具备双态隔离列', () => {
    const mig = db.prepare('SELECT version, name FROM schema_migrations WHERE version = 91').get() as
      | { version: number; name: string }
      | undefined
    expect(mig).toEqual({ version: 91, name: 'artists_showcase_draft' })

    const cols = db.prepare('PRAGMA table_info(artists)').all() as Array<{ name: string }>
    expect(cols.some(c => c.name === 'showcase_published')).toBe(true)
    expect(cols.some(c => c.name === 'showcase_draft')).toBe(true)
  })

  it('未登录拒绝访问 /api/artist/showcase；草稿保存绝不污染公开主页与 profile DTO', async () => {
    const artist = seedArtist({ subdomain: 'wave5demo', status: 'open' })
    const token = tokenFor(artist)

    const unauth = await app.inject({ method: 'GET', url: '/api/artist/showcase' })
    expect(unauth.statusCode).toBe(401)

    const draftPayload = {
      skeleton: 'brand',
      templateId: 'folio',
      paletteId: 'dusk',
      accentColor: '#3B6E8C',
      blocks: [
        { id: 'b-intro', type: 'intro', span: 'full', hidden: false },
        { id: 'b-pricing', type: 'pricing', span: 'half', hidden: false },
        { id: 'b-guestbook', type: 'guestbook', span: 'half', hidden: true }
      ]
    }
    const saveRes = await app.inject({
      method: 'PUT',
      url: '/api/artist/showcase/draft',
      headers: { authorization: `Bearer ${token}` },
      payload: draftPayload
    })
    expect(saveRes.statusCode).toBe(200)
    const state = saveRes.json()
    expect(state.hasDraft).toBe(true)
    expect(state.published).toBeNull()
    expect(state.draft.skeleton).toBe('brand')
    expect(state.draft.blocks).toHaveLength(3)

    // 公开主页必须完全看不到草稿，模板/配色/强调色保持旧值
    const pubRes = await app.inject({ method: 'GET', url: `/api/artists/${artist.subdomain}` })
    expect(pubRes.statusCode).toBe(200)
    const pub = pubRes.json()
    expect(pub.showcaseConfig).toBeNull()
    expect(pub.showcase_draft).toBeUndefined()
    expect(pub.templateId).toBe('default')
    expect(pub.paletteId).toBe('paper')
    expect(pub.accentColor).toBeNull()

    // /api/artist/profile 走 publicArtistDTO 也不外泄 showcase_draft
    const profRes = await app.inject({
      method: 'GET',
      url: '/api/artist/profile',
      headers: { authorization: `Bearer ${token}` }
    })
    expect(profRes.statusCode).toBe(200)
    expect(profRes.json().showcase_draft).toBeUndefined()
    expect(profRes.json().showcaseConfig).toBeNull()
  })

  it('发布草稿原子生效并同步主列；二次草稿放弃不影响已发布版本', async () => {
    const artist = seedArtist({ subdomain: 'wave5pub', status: 'open' })
    const token = tokenFor(artist)

    await app.inject({
      method: 'PUT',
      url: '/api/artist/showcase/draft',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        skeleton: 'shop',
        templateId: 'atelier',
        paletteId: 'moss',
        accentColor: '#4A7C59',
        blocks: [
          { id: 'b-1', type: 'gallery', span: 'full', hidden: false },
          { id: 'b-2', type: 'pricing', span: 'full', hidden: false }
        ]
      }
    })

    const pubAction = await app.inject({
      method: 'POST',
      url: '/api/artist/showcase/publish',
      headers: { authorization: `Bearer ${token}` },
      payload: {}
    })
    expect(pubAction.statusCode).toBe(200)
    const afterPub = pubAction.json()
    expect(afterPub.hasDraft).toBe(false)
    expect(afterPub.draft).toBeNull()
    expect(afterPub.published.skeleton).toBe('shop')
    expect(afterPub.published.blocks).toHaveLength(2)

    const liveRes = await app.inject({ method: 'GET', url: `/api/artists/${artist.subdomain}` })
    expect(liveRes.statusCode).toBe(200)
    const live = liveRes.json()
    expect(live.showcaseConfig.skeleton).toBe('shop')
    expect(live.templateId).toBe('atelier')
    expect(live.paletteId).toBe('moss')
    expect(live.accentColor).toBe('#4A7C59')

    // 再存第二份草稿后放弃，线上配置保持 atelier/moss/shop 不动
    await app.inject({
      method: 'PUT',
      url: '/api/artist/showcase/draft',
      headers: { authorization: `Bearer ${token}` },
      payload: { skeleton: 'gallery', templateId: 'classic', blocks: [{ id: 'x', type: 'intro', span: 'half', hidden: false }] }
    })
    const delRes = await app.inject({
      method: 'DELETE',
      url: '/api/artist/showcase/draft',
      headers: { authorization: `Bearer ${token}` }
    })
    expect(delRes.statusCode).toBe(200)
    expect(delRes.json().hasDraft).toBe(false)
    expect(delRes.json().published.skeleton).toBe('shop')

    const liveAfterDiscard = (await app.inject({ method: 'GET', url: `/api/artists/${artist.subdomain}` })).json()
    expect(liveAfterDiscard.templateId).toBe('atelier')
    expect(liveAfterDiscard.showcaseConfig.skeleton).toBe('shop')
  })

  it('非法草稿载荷按白名单清洗，过滤未知骨架、未知积木与非法强调色', async () => {
    const artist = seedArtist({ subdomain: 'wave5clean', status: 'open' })
    const token = tokenFor(artist)

    const res = await app.inject({
      method: 'PUT',
      url: '/api/artist/showcase/draft',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        skeleton: 'evil-skeleton',
        templateId: 'default',
        paletteId: 'neon',
        accentColor: 'javascript:alert(1)',
        blocks: [
          { id: 'ok', type: 'intro', span: 'half', hidden: false },
          { id: 'bad', type: 'script', span: 'full', hidden: false }
        ]
      }
    })
    expect(res.statusCode).toBe(200)
    const draft = res.json().draft
    expect(draft.skeleton).toBe('gallery')
    expect(draft.templateId).toBeUndefined()
    expect(draft.paletteId).toBeUndefined()
    expect(draft.accentColor).toBeUndefined()
    expect(draft.blocks).toEqual([{ id: 'ok', type: 'intro', span: 'half', hidden: false }])
  })
})
