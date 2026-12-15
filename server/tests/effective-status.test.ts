import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { db, cleanDb, seedArtist, seedOrder } from './setup.js'
import { buildApp } from '../src/app.js'
import { replaceShowcase } from '../src/features/portal/showcase.service.js'

function listedArtist(subdomain: string, qq: string) {
  const { id } = seedArtist({ subdomain, qq_number: qq })
  db.prepare("INSERT INTO artworks (artist_id, image_path) VALUES (?, 'work.webp')").run(id)
  const style = db.prepare("INSERT INTO art_styles (artist_id, name) VALUES (?, '画风')").run(id)
  db.prepare("INSERT INTO style_sizes (art_style_id, name, base_price) VALUES (?, '头像', 100)").run(style.lastInsertRowid)
  return id
}

describe('#54 公开 API effectiveStatus 字段', () => {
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

  it('目录与精选使用主页有效状态，保留精选顺序、手动状态和候补余位', async () => {
    const quota = listedArtist('quota', '98101')
    const batch = listedArtist('batch', '98102')
    const waiting = listedArtist('waiting', '98103')
    const rest = listedArtist('rest', '98104')
    const zero = listedArtist('zero', '98105')
    db.prepare('UPDATE artists SET monthly_quota = 1 WHERE id = ?').run(quota)
    db.prepare('UPDATE artists SET batch_limit = 1, buffer_limit = 1 WHERE id IN (?, ?)').run(batch, waiting)
    db.prepare("UPDATE artists SET status = 'break', monthly_quota = 0 WHERE id = ?").run(rest)
    db.prepare('UPDATE artists SET monthly_quota = 0 WHERE id = ?').run(zero)
    seedOrder(quota, { status: 'delivered' })
    seedOrder(batch, { status: 'pending', queue_zone: 'formal' })
    seedOrder(batch, { status: 'pending', queue_zone: 'buffer' })
    seedOrder(waiting, { status: 'pending', queue_zone: 'formal' })
    seedOrder(waiting, { status: 'cancelled', queue_zone: 'buffer' })
    replaceShowcase([rest, batch, waiting, quota, zero])

    const statuses = (items: Array<{ subdomain: string; status: string }>) =>
      Object.fromEntries(items.map(a => [a.subdomain, a.status]))
    const expected = { quota: 'full', batch: 'full', waiting: 'open', rest: 'break', zero: 'full' }
    const directory = await app.inject({ method: 'GET', url: '/api/artists' })
    const showcase = await app.inject({ method: 'GET', url: '/api/public/showcase' })
    expect(statuses(directory.json())).toEqual(expected)
    expect(statuses(showcase.json().items)).toEqual(expected)
    expect(showcase.json().items.map((a: { id: number }) => a.id)).toEqual([rest, batch, waiting, quota, zero])
  })

  it('正式与候补都满后主页显示已接满，取消候补后恢复开放，保留原始 status', async () => {
    const { id } = seedArtist({ subdomain: 'slots' })
    db.prepare('UPDATE artists SET batch_limit = 1, buffer_limit = 1 WHERE id = ?').run(id)
    seedOrder(id, { status: 'pending', queue_zone: 'formal' })
    const waiting = seedOrder(id, { status: 'pending', queue_zone: 'buffer' })
    const read = async () => (await app.inject({ method: 'GET', url: '/api/artists/slots' })).json()
    expect(await read()).toMatchObject({
      status: 'open', effectiveStatus: 'full', slotDisplay: '已接满', formalCount: 1, bufferCount: 1
    })
    db.prepare("UPDATE orders SET status = 'cancelled' WHERE id = ?").run(waiting.id)
    expect(await read()).toMatchObject({
      status: 'open', effectiveStatus: 'open', slotDisplay: '可候补', formalCount: 1, bufferCount: 0
    })
  })

  it('TC-54-01: open + 额度耗尽 → effectiveStatus=full', async () => {
    const artist = seedArtist({ subdomain: 'quota-full', status: 'open' })
    db.prepare('UPDATE artists SET monthly_quota = 1 WHERE id = ?').run(artist.id)
    seedOrder(artist.id, { status: 'pending', queue_zone: 'formal' })

    const res = await app.inject({
      method: 'GET',
      url: '/api/artists/quota-full'
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.status).toBe('open')
    expect(body.effectiveStatus).toBe('full')
    expect(body.slotDisplay).toBe('本月已约满')
  })

  it('TC-54-02: open + 额度充足 → effectiveStatus=open', async () => {
    const artist = seedArtist({ subdomain: 'quota-ok', status: 'open' })
    db.prepare('UPDATE artists SET monthly_quota = 5 WHERE id = ?').run(artist.id)

    const res = await app.inject({
      method: 'GET',
      url: '/api/artists/quota-ok'
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.effectiveStatus).toBe('open')
  })

  it('TC-54-03: full 状态 → effectiveStatus=full（原样透传）', async () => {
    seedArtist({ subdomain: 'manual-full', status: 'full' })

    const res = await app.inject({
      method: 'GET',
      url: '/api/artists/manual-full'
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().effectiveStatus).toBe('full')
  })

  it('TC-54-04: break 状态 → effectiveStatus=break', async () => {
    seedArtist({ subdomain: 'on-break', status: 'break' })

    const res = await app.inject({
      method: 'GET',
      url: '/api/artists/on-break'
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().effectiveStatus).toBe('break')
  })

  it('TC-54-05: 无额度配置 → effectiveStatus=status 原样', async () => {
    seedArtist({ subdomain: 'no-quota', status: 'open' })

    const res = await app.inject({
      method: 'GET',
      url: '/api/artists/no-quota'
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().effectiveStatus).toBe('open')
  })
})
