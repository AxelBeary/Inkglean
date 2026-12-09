import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { writeFileSync, readFileSync, mkdirSync, readdirSync, existsSync } from 'fs'
import { resolve, join } from 'path'
import sharp from 'sharp'
import { db, cleanDb, seedArtist, seedOrder } from './setup.js'
import { buildApp } from '../src/app.js'
import { createSession } from '../src/features/auth/auth.service.js'
import { publishArtwork } from '../src/features/order/order-gallery.service.js'
import type { FastifyInstance } from 'fastify'

/**
 * 合规整改（legal-audit-20261128 · 裁决书 §4.5）：公开作品目录 EXIF 剥离
 *
 * 锁三件事：
 * 1. images/{artistId}（公开前缀）写入后不再含 EXIF/IPTC/XMP，且按 Orientation 摆正；
 * 2. 干净图零改动（不做无谓的有损重压）；
 * 3. references/ 与 deliverables/ 原件不动——只在「复制进公开区的那一份副本」上剥，
 *    客户交付物必须逐字节不变。
 */

const UPLOAD_DIR = process.env.UPLOAD_DIR || './uploads'

function multipartBody(filename: string, contentType: string, content: Buffer) {
  const boundary = '----ExifBoundary' + Date.now() + Math.random().toString(36).slice(2)
  const head = Buffer.from(
    '--' + boundary + '\r\n' +
    'Content-Disposition: form-data; name="file"; filename="' + filename + '"\r\n' +
    'Content-Type: ' + contentType + '\r\n' +
    '\r\n',
    'utf8'
  )
  const tail = Buffer.from('\r\n--' + boundary + '--\r\n')
  return { boundary, body: Buffer.concat([head, content, tail]) }
}

/** 造一张带 EXIF（Orientation=6 + 相机型号）的 JPEG：10×20 → 转正后 20×10 */
async function jpegWithExif(width = 10, height = 20): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: '#ffffff' } })
    .withMetadata({ orientation: 6, exif: { IFD0: { Make: 'TestCam', Model: 'GPS-1' } } })
    .jpeg()
    .toBuffer()
}

/** 造一张带 EXIF 的 PNG（eXIf 块） */
async function pngWithExif(): Promise<Buffer> {
  return sharp({ create: { width: 12, height: 12, channels: 3, background: '#ffffff' } })
    .withMetadata({ exif: { IFD0: { Make: 'TestCam' } } })
    .png()
    .toBuffer()
}

async function readMeta(absPath: string) {
  const meta = await sharp(absPath).metadata()
  return {
    exif: meta.exif ?? null,
    iptc: meta.iptc ?? null,
    xmp: meta.xmp ?? null,
    orientation: meta.orientation ?? null,
    width: meta.width,
    height: meta.height
  }
}

describe('公开作品 EXIF 剥离', () => {
  let app: FastifyInstance

  beforeEach(async () => {
    cleanDb()
    mkdirSync(resolve(UPLOAD_DIR), { recursive: true })
    app = await buildApp({ logger: false })
    await app.ready()
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await app.close()
  })

  async function upload(token: string, filename: string, contentType: string, content: Buffer, url = '/api/upload/image', extraHeaders: Record<string, string> = {}) {
    const { boundary, body } = multipartBody(filename, contentType, content)
    return app.inject({
      method: 'POST',
      url,
      headers: {
        Authorization: `Bearer ${token}`,
        'content-type': 'multipart/form-data; boundary=' + boundary,
        ...extraHeaders
      },
      payload: body
    })
  }

  it('TC-EXIF-01: /api/upload/image 落盘即公开——JPEG 的 EXIF 被剥掉且按 Orientation 转正', async () => {
    const artist = seedArtist({ qq_number: '69001', subdomain: 'exif-a' })
    const token = createSession(artist.id, artist.token_version)
    const source = await jpegWithExif()
    const sourceMeta = await sharp(source).metadata()
    expect(sourceMeta.exif).toBeTruthy() // 前置：源图确实带 EXIF
    expect(sourceMeta.orientation).toBe(6)

    const res = await upload(token, 'photo.jpg', 'image/jpeg', source)
    expect(res.statusCode).toBe(200)
    const body = res.json() as { filePath: string; size: number }
    const abs = resolve(join(UPLOAD_DIR, body.filePath))
    const meta = await readMeta(abs)
    expect(meta.exif).toBeNull()
    expect(meta.orientation).toBeNull()
    // 转正：10×20 带 Orientation=6 → 20×10
    expect(meta.width).toBe(20)
    expect(meta.height).toBe(10)
    // 响应里的 size 以落盘终态为准
    expect(body.size).toBe(readFileSync(abs).length)
  })

  it('TC-EXIF-02: PNG 的 eXIf 块同样剥掉', async () => {
    const artist = seedArtist({ qq_number: '69002', subdomain: 'exif-b' })
    const token = createSession(artist.id, artist.token_version)
    const source = await pngWithExif()
    expect((await sharp(source).metadata()).exif).toBeTruthy()

    const res = await upload(token, 'work.png', 'image/png', source)
    expect(res.statusCode).toBe(200)
    const abs = resolve(join(UPLOAD_DIR, (res.json() as { filePath: string }).filePath))
    expect((await readMeta(abs)).exif).toBeNull()
  })

  it('TC-EXIF-03: 干净图零改动——无元数据不重编码，字节不变', async () => {
    const artist = seedArtist({ qq_number: '69003', subdomain: 'exif-c' })
    const token = createSession(artist.id, artist.token_version)
    const source = await sharp({ create: { width: 16, height: 9, channels: 3, background: '#123456' } }).png().toBuffer()
    expect((await sharp(source).metadata()).exif).toBeUndefined()

    const res = await upload(token, 'clean.png', 'image/png', source)
    expect(res.statusCode).toBe(200)
    const abs = resolve(join(UPLOAD_DIR, (res.json() as { filePath: string }).filePath))
    expect(readFileSync(abs).equals(source)).toBe(true)
  })

  it('TC-EXIF-04: GIF 跳过（重编码会毁动画帧），原样落盘', async () => {
    const artist = seedArtist({ qq_number: '69004', subdomain: 'exif-d' })
    const token = createSession(artist.id, artist.token_version)
    const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')

    const res = await upload(token, 'anim.gif', 'image/gif', gif)
    expect(res.statusCode).toBe(200)
    const abs = resolve(join(UPLOAD_DIR, (res.json() as { filePath: string }).filePath))
    expect(readFileSync(abs).equals(gif)).toBe(true)
  })

  it('TC-EXIF-05: references/ 一律不动——参考图原件保留 EXIF（签名私有 + 归属登记）', async () => {
    const anonRes = await app.inject({ method: 'POST', url: '/api/anon-token' })
    const anonToken = (anonRes.json() as { token: string }).token
    const source = await jpegWithExif()
    const { boundary, body } = multipartBody('ref.jpg', 'image/jpeg', source)
    const res = await app.inject({
      method: 'POST',
      url: '/api/upload/reference',
      headers: {
        'content-type': 'multipart/form-data; boundary=' + boundary,
        'x-anon-token': anonToken
      },
      payload: body
    })
    expect(res.statusCode).toBe(200)
    const filePath = (res.json() as { filePath: string }).filePath
    const abs = resolve(join(UPLOAD_DIR, filePath))
    expect((await readMeta(abs)).exif).toBeTruthy()
    expect(readFileSync(abs).equals(source)).toBe(true)
  })

  it('TC-EXIF-06: 「发布为作品」把交付物复制进公开区时剥 EXIF，deliverables 原件不动', async () => {
    const artist = seedArtist({ qq_number: '69006', subdomain: 'exif-pub' })
    const order = seedOrder(artist.id, { order_no: 'EXIF-001', status: 'delivered' })

    const source = await jpegWithExif(20, 30)
    const delivRel = `deliverables/${artist.id}/final.jpg`
    const delivAbs = resolve(join(UPLOAD_DIR, delivRel))
    mkdirSync(resolve(UPLOAD_DIR, `deliverables/${artist.id}`), { recursive: true })
    writeFileSync(delivAbs, source)
    const inserted = db.prepare('INSERT INTO deliverables (order_id, file_path, original_name, file_size) VALUES (?, ?, ?, ?)')
      .run(order.id, delivRel, 'final.jpg', source.length)
    const deliverableId = Number(inserted.lastInsertRowid)

    const published = await publishArtwork(order.id, artist.id, [deliverableId], '发布作品')
    expect(published).toHaveLength(1)
    const imagePath = published[0].imagePath
    expect(imagePath.startsWith(`images/${artist.id}/`)).toBe(true)

    const copyAbs = resolve(join(UPLOAD_DIR, imagePath))
    const copyMeta = await readMeta(copyAbs)
    expect(copyMeta.exif).toBeNull()
    expect(copyMeta.iptc).toBeNull()
    expect(copyMeta.xmp).toBeNull()
    // 转正
    expect(copyMeta.width).toBe(30)
    expect(copyMeta.height).toBe(20)

    // 原件逐字节不变（客户交付下载到的必须是原图）
    expect(readFileSync(delivAbs).equals(source)).toBe(true)
    expect((await readMeta(delivAbs)).exif).toBeTruthy()
  })

  it('rejects publication when metadata reading exceeds the pixel budget', async () => {
    const artist = seedArtist({ qq_number: '69007', subdomain: 'exif-budget' })
    const token = createSession(artist.id, artist.token_version)
    const order = seedOrder(artist.id, { order_no: 'EXIF-002', status: 'delivered' })
    // Exercise the configured limit without decoding a large image in the test.
    vi.stubEnv('UPLOAD_MAX_INPUT_PIXELS', '500')
    const source = await jpegWithExif(20, 30)
    expect((await sharp(source).metadata()).exif).toBeTruthy()
    const delivery = await upload(token, 'final.jpg', 'image/jpeg', source, '/api/upload/deliverable')
    expect(delivery.statusCode).toBe(200)
    const { filePath } = delivery.json() as { filePath: string }
    const inserted = db.prepare(
      'INSERT INTO deliverables (order_id, file_path, original_name, file_size) VALUES (?, ?, ?, ?)'
    ).run(order.id, filePath, 'final.jpg', source.length)

    const res = await app.inject({
      method: 'POST',
      url: `/api/artist/orders/${order.id}/publish-artwork`,
      headers: { authorization: `Bearer ${token}` },
      payload: { deliverableIds: [Number(inserted.lastInsertRowid)], title: '发布作品' }
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('ILLEGAL_FILE_TYPE')
    expect(db.prepare('SELECT id FROM artworks WHERE source_deliverable_id = ?')
      .get(inserted.lastInsertRowid)).toBeUndefined()

    const publicDir = join(UPLOAD_DIR, 'images', String(artist.id))
    expect(existsSync(publicDir) ? readdirSync(publicDir) : []).toEqual([])
    expect(readdirSync(UPLOAD_DIR).filter(name => name.startsWith('.publish-'))).toEqual([])
    expect(readFileSync(join(UPLOAD_DIR, filePath))).toEqual(source)
    expect((await app.inject({ method: 'GET', url: `/uploads/${filePath}` })).statusCode).toBe(403)
  })

})
