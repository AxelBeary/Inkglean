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
      accentColor: '#3f5e80',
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
        accentColor: '#356b69',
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
    expect(live.accentColor).toBe('#356b69')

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

  it('旧资料入口更新外观后，公开主页与已发布配置读取同一主列且旧版本失效', async () => {
    const artist = seedArtist({ subdomain: 'liveappearance' })
    const headers = { authorization: `Bearer ${tokenFor(artist)}` }
    const published = await app.inject({
      method: 'POST', url: '/api/artist/showcase/publish', headers,
      payload: { skeleton: 'shop', blocks: [], templateId: 'folio', paletteId: 'moss', accentColor: '#356b69' }
    })
    expect(published.statusCode).toBe(200)
    const revision = published.json().revision as string
    const update = await app.inject({
      method: 'PUT', url: '/api/artist/profile', headers,
      payload: { templateId: 'classic', paletteId: 'ink', accentColor: '#3f5e80' }
    })
    expect(update.statusCode).toBe(200)
    const state = (await app.inject({ method: 'GET', url: '/api/artist/showcase', headers })).json()
    const live = (await app.inject({ method: 'GET', url: '/api/artists/liveappearance' })).json()
    expect(state.published).toMatchObject({ templateId: 'classic', paletteId: 'ink', accentColor: '#3f5e80' })
    expect(live.showcaseConfig).toEqual(state.published)
    expect(state.revision).not.toBe(revision)
    const stale = await app.inject({
      method: 'POST', url: '/api/artist/showcase/publish', headers: { ...headers, 'if-match': revision }, payload: {}
    })
    expect(stale.statusCode).toBe(409)
  })

  it.each([{ typo: true }, { skeleton: 'brand' }, ['bad'], null])(
    '非法发布载荷 %j 返回400并保留原有已发布态和草稿', async payload => {
      const artist = seedArtist()
      const headers = { authorization: `Bearer ${tokenFor(artist)}` }
      await app.inject({
        method: 'POST', url: '/api/artist/showcase/publish', headers,
        payload: { skeleton: 'shop', blocks: [], templateId: 'folio' }
      })
      const saved = await app.inject({
        method: 'PUT', url: '/api/artist/showcase/draft', headers,
        payload: { skeleton: 'brand', blocks: [] }
      })
      const rejected = await app.inject({
        method: 'POST', url: '/api/artist/showcase/publish',
        headers: { ...headers, 'content-type': 'application/json' }, payload: JSON.stringify(payload)
      })
      expect(rejected.statusCode).toBe(400)
      const after = await app.inject({ method: 'GET', url: '/api/artist/showcase', headers })
      expect(after.json()).toEqual(saved.json())
    }
  )

  it('不带body发布保留兼容行为，发布当前草稿', async () => {
    const artist = seedArtist()
    const headers = { authorization: `Bearer ${tokenFor(artist)}` }
    await app.inject({
      method: 'PUT', url: '/api/artist/showcase/draft', headers,
      payload: { skeleton: 'brand', blocks: [] }
    })
    const published = await app.inject({ method: 'POST', url: '/api/artist/showcase/publish', headers })
    expect(published.statusCode).toBe(200)
    expect(published.json().published.skeleton).toBe('brand')
    expect(published.json().draft).toBeNull()
  })

  it('草稿归一化生成的最终积木ID全部唯一且不超64字符', async () => {
    const artist = seedArtist()
    const headers = { authorization: `Bearer ${tokenFor(artist)}` }
    const saved = await app.inject({
      method: 'PUT', url: '/api/artist/showcase/draft', headers,
      payload: {
        skeleton: 'gallery',
        blocks: ['x', 'x-3', 'x', 'x-1', 'x', 'y'.repeat(64), 'y'.repeat(64)].map(id => ({
          id, type: 'intro', span: 'full', hidden: false
        }))
      }
    })
    expect(saved.statusCode).toBe(200)
    const ids = (saved.json().draft.blocks as Array<{ id: string }>).map(block => block.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.every(id => id.length <= 64)).toBe(true)
  })

  it.each(['save', 'publish', 'discard'] as const)('多端%s拒绝旧版本，保留其他窗口草稿并允许新版本重试', async action => {
    const artist = seedArtist()
    const headers = { authorization: `Bearer ${tokenFor(artist)}` }
    const initial = (await app.inject({ method: 'GET', url: '/api/artist/showcase', headers })).json()
    expect(initial.revision).toMatch(/^[0-9a-f]{64}$/)
    const saved = await app.inject({
      method: 'PUT', url: '/api/artist/showcase/draft', headers: { ...headers, 'if-match': initial.revision },
      payload: { skeleton: 'brand', blocks: [] }
    })
    expect(saved.statusCode).toBe(200)
    const state = saved.json()
    const mutation = {
      method: action === 'save' ? 'PUT' as const : action === 'publish' ? 'POST' as const : 'DELETE' as const,
      url: `/api/artist/showcase/${action === 'publish' ? 'publish' : 'draft'}`,
      ...(action === 'discard' ? {} : { payload: { skeleton: 'shop', blocks: [] } })
    }
    const stale = await app.inject({ ...mutation, headers: { ...headers, 'if-match': initial.revision } })
    expect(stale.statusCode).toBe(409)
    expect(stale.json().code).toBe('SHOWCASE_CONFLICT')
    const after = await app.inject({ method: 'GET', url: '/api/artist/showcase', headers })
    expect(after.json()).toEqual(state)
    const retried = await app.inject({ ...mutation, headers: { ...headers, 'if-match': `"${state.revision}"` } })
    expect(retried.statusCode).toBe(200)
  })

  it('发布含混合大小写合法强调色的草稿时，主列 artists.accent_color 与公开返回均归一化为小写', async () => {
    const artist = seedArtist({ subdomain: 'mixedcaseaccent' })
    const headers = { authorization: `Bearer ${tokenFor(artist)}` }
    const pubRes = await app.inject({
      method: 'POST',
      url: '/api/artist/showcase/publish',
      headers,
      payload: { skeleton: 'gallery', blocks: [], accentColor: '#3F5e80' }
    })
    expect(pubRes.statusCode).toBe(200)
    expect(pubRes.json().published.accentColor).toBe('#3f5e80')

    const profRes = await app.inject({ method: 'GET', url: '/api/artist/profile', headers })
    expect(profRes.statusCode).toBe(200)
    expect(profRes.json().accent_color).toBe('#3f5e80')

    const liveRes = await app.inject({ method: 'GET', url: '/api/artists/mixedcaseaccent' })
    expect(liveRes.statusCode).toBe(200)
    expect(liveRes.json().accentColor).toBe('#3f5e80')
  })

})
