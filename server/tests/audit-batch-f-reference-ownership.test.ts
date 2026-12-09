import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { db, cleanDb, seedArtist, seedOrder, type ArtistRow, CONSENT_FIELDS } from './setup.js'
import { createSession } from '../src/features/auth/auth.service.js'
import { resetRateLimitBuckets } from '../src/shared/middleware/rate-limit.js'
import { buildApp } from '../src/app.js'
import { mkdirSync, writeFileSync } from 'fs'
import { join, resolve } from 'path'

// ============================================
// 审计批 F-10（P2-13 后端侧）: 参考图归属凭据
// 迁移 v55 reference_uploads 登记表 + 上传登记 + 下单归属校验/绑定
// A token 上传的文件 B token 挂不上；绑定后仅允许归属画师复用；未登记路径禁止新挂载
// ============================================

/** 构造 multipart/form-data 请求体（Buffer 拼装：d3 图片魔数校验要求真实文件头） */
function multipartBody(filename: string, contentType: string, content: Buffer | string): { boundary: string; body: Buffer } {
  const boundary = '----F10Boundary' + Date.now() + Math.random().toString(36).slice(2)
  const head = Buffer.from([
    '--' + boundary,
    'Content-Disposition: form-data; name="file"; filename="' + filename + '"',
    'Content-Type: ' + contentType,
    ''
  ].join('\r\n') + '\r\n')
  const tail = Buffer.from('\r\n--' + boundary + '--')
  const mid = Buffer.isBuffer(content) ? content : Buffer.from(String(content))
  return { boundary, body: Buffer.concat([head, mid, tail]) }
}

/** 1x1 透明 PNG（真实魔数，过 d3 图片魔数校验） */
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
)

async function uploadReference(app: FastifyInstance, anonToken: string | null) {
  const { boundary, body } = multipartBody('ref.png', 'image/png', PNG_1X1)
  const headers: Record<string, string> = { 'content-type': 'multipart/form-data; boundary=' + boundary }
  if (anonToken) headers['x-anon-token'] = anonToken
  return app.inject({ method: 'POST', url: '/api/upload/reference', headers, payload: body })
}

async function issueAnonToken(app: FastifyInstance): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/anon-token' })
  expect(res.statusCode).toBe(200)
  return res.json().token as string
}

function createLegacyReferenceFile(filePath: string): string {
  const uploadRoot = resolve(process.env.UPLOAD_DIR || './uploads')
  const abs = join(uploadRoot, filePath)
  mkdirSync(join(uploadRoot, 'references'), { recursive: true })
  writeFileSync(abs, 'legacy-file')
  return abs
}

describe('审计批 F-10 参考图归属凭据', () => {
  let app: FastifyInstance
  let artist: ArtistRow

  beforeEach(async () => {
    cleanDb()
    db.prepare('DELETE FROM reference_uploads').run()
    resetRateLimitBuckets()
    app = await buildApp({ logger: false })
    await app.ready()
    artist = seedArtist({ qq_number: '88440', subdomain: 'f10-ref' })
  })

  afterEach(() => app.close())

  function orderPayload(filePath: string): { subdomain: string; clientQq: string; agreeRules: boolean; references: string[] } {
    return {
      subdomain: artist.subdomain,
      clientQq: '88441',
      agreeRules: true, ...CONSENT_FIELDS,
      references: [filePath]
    }
  }

  it('TC-F10-01: 迁移 v55 后 reference_uploads 表存在', () => {
    const table = db.prepare(
      "SELECT sql FROM sqlite_master WHERE type='table' AND name='reference_uploads'"
    ).get() as { sql: string }
    expect(table).toBeTruthy()
    expect(table.sql).toContain('file_path TEXT NOT NULL UNIQUE')
    expect(table.sql).toContain('anon_id INTEGER NOT NULL')
  })

  it('TC-F10-02: 上传无 x-anon-token / 无效 token → 400 拒绝', async () => {
    const noToken = await uploadReference(app, null)
    expect(noToken.statusCode).toBe(400)
    expect(noToken.json().code).toBe('INVALID_ANON_TOKEN')

    const badToken = await uploadReference(app, 'deadbeef'.repeat(8))
    expect(badToken.statusCode).toBe(400)
    expect(badToken.json().code).toBe('INVALID_ANON_TOKEN')
  })

  it('TC-F10-03: 有效 token 上传成功并登记 (anon_id, file_path, order_id=NULL)', async () => {
    const token = await issueAnonToken(app)
    const res = await uploadReference(app, token)
    expect(res.statusCode).toBe(200)
    const filePath = res.json().filePath as string
    expect(filePath).toMatch(/^references\//)

    const row = db.prepare('SELECT anon_id, file_path, order_id FROM reference_uploads WHERE file_path = ?').get(filePath) as { anon_id: number; file_path: string; order_id: number | null }
    expect(row).toBeTruthy()
    expect(row.order_id).toBeNull()
    const anonId = (db.prepare('SELECT id FROM anon_tokens WHERE token = ?').get(token) as { id: number }).id
    expect(row.anon_id).toBe(anonId)
  })

  it('TC-F10-04: A token 上传的文件，B token 下单挂不上（ILLEGAL_PATH，无半态）', async () => {
    const tokenA = await issueAnonToken(app)
    const tokenB = await issueAnonToken(app)
    const upload = await uploadReference(app, tokenA)
    const filePath = upload.json().filePath as string

    const order = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { 'x-anon-token': tokenB },
      payload: orderPayload(filePath)
    })
    expect(order.statusCode).toBe(400)
    expect(order.json().code).toBe('ILLEGAL_PATH')

    // 无订单、登记记录未被绑定
    expect((db.prepare('SELECT COUNT(*) AS c FROM orders').get() as { c: number }).c).toBe(0)
    const row = db.prepare('SELECT order_id FROM reference_uploads WHERE file_path = ?').get(filePath) as { order_id: number | null }
    expect(row.order_id).toBeNull()
  })

  it('TC-F10-05: 同 token 正常下单并绑定，随后不可二次使用', async () => {
    const token = await issueAnonToken(app)
    const upload = await uploadReference(app, token)
    const filePath = upload.json().filePath as string

    const first = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { 'x-anon-token': token },
      payload: orderPayload(filePath)
    })
    expect(first.statusCode).toBe(200)
    expect(first.json().orderNo).toBeTruthy()

    const order = db.prepare('SELECT id FROM orders ORDER BY id DESC LIMIT 1').get() as { id: number }
    const row = db.prepare('SELECT order_id FROM reference_uploads WHERE file_path = ?').get(filePath) as { order_id: number | null }
    expect(row.order_id).toBe(order.id)
    expect((db.prepare('SELECT COUNT(*) AS c FROM order_references WHERE order_id = ? AND file_path = ?').get(order.id, filePath) as { c: number }).c).toBe(1)

    // 已绑定 → 同 token 再下单也被拒（防复用同一张参考图重复挂单）
    const second = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { 'x-anon-token': token },
      payload: orderPayload(filePath)
    })
    expect(second.statusCode).toBe(400)
    expect(second.json().code).toBe('ILLEGAL_PATH')
    expect((db.prepare('SELECT COUNT(*) AS c FROM orders').get() as { c: number }).c).toBe(1)
  })

  it('TC-F10-06: 无参考图下单不需要 token（向后兼容）', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/orders',
      payload: {
        subdomain: artist.subdomain,
        clientQq: '88442',
        agreeRules: true, ...CONSENT_FIELDS
      }
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().orderNo).toBeTruthy()
  })

  it('TC-F10-07: references 非空但无 token → ILLEGAL_PATH', async () => {
    const token = await issueAnonToken(app)
    const upload = await uploadReference(app, token)
    const filePath = upload.json().filePath as string

    const res = await app.inject({
      method: 'POST',
      url: '/api/orders',
      payload: orderPayload(filePath)
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('ILLEGAL_PATH')
    expect((db.prepare('SELECT COUNT(*) AS c FROM orders').get() as { c: number }).c).toBe(0)
  })

  it('TC-F10-08: 未登记的文件不能在自助下单中新挂载', async () => {
    const legacyPath = 'references/legacy-before-v55.png'
    createLegacyReferenceFile(legacyPath)
    const token = await issueAnonToken(app)

    const res = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { 'x-anon-token': token },
      payload: orderPayload(legacyPath)
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('ILLEGAL_PATH')
  })

  it('TC-F10-09: 不存在的路径 + 有效 token 仍被存在性校验拒绝', async () => {
    const token = await issueAnonToken(app)
    const res = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { 'x-anon-token': token },
      payload: orderPayload('references/ghost.png')
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('ILLEGAL_PATH')
  })

  it.each(['manual', 'append'])('%s requires authority over the source reference', async (mode) => {
    const order = seedOrder(artist.id)
    const otherArtist = seedArtist({ qq_number: '88449', subdomain: 'f10-other' })
    const otherOrder = seedOrder(otherArtist.id)
    const auth = { Authorization: `Bearer ${createSession(artist.id, artist.token_version)}` }
    const uploader = await issueAnonToken(app)
    const unrelatedToken = await issueAnonToken(app)
    const upload = await uploadReference(app, uploader)
    expect(upload.statusCode).toBe(200)
    const filePath = upload.json().filePath as string
    const legacyPath = 'references/manual-legacy.png'
    createLegacyReferenceFile(legacyPath)

    function attach(path: string, token?: string) {
      return app.inject({
        method: 'POST',
        url: mode === 'manual' ? '/api/artist/orders/manual' : `/api/artist/orders/${order.id}/references`,
        headers: token ? { ...auth, 'x-anon-token': token } : auth,
        payload: mode === 'manual' ? { clientQq: '88443', references: [path] } : { filePath: path }
      })
    }

    for (const res of [
      await attach(filePath),
      await attach(filePath, unrelatedToken),
      await attach(legacyPath, uploader)
    ]) {
      expect(res.statusCode).toBe(400)
      expect(res.json().code).toBe('ILLEGAL_PATH')
    }
    expect(db.prepare('SELECT order_id FROM reference_uploads WHERE file_path = ?').get(filePath))
      .toEqual({ order_id: null })

    // The original order still controls a bound upload, even if the uploader credential is presented.
    db.prepare('UPDATE reference_uploads SET order_id = ? WHERE file_path = ?').run(otherOrder.id, filePath)
    db.prepare('INSERT INTO order_references (order_id, file_path) VALUES (?, ?)').run(otherOrder.id, filePath)
    const denied = await attach(filePath, uploader)
    expect(denied.statusCode).toBe(400)
    expect(denied.json().code).toBe('ILLEGAL_PATH')
    expect(db.prepare('SELECT COUNT(*) AS n FROM orders').get()).toEqual({ n: 2 })
    expect(db.prepare('SELECT order_id FROM order_references WHERE file_path = ?').all(filePath))
      .toEqual([{ order_id: otherOrder.id }])

    const refresh = await app.inject({
      method: 'POST', url: '/api/artist/refresh-signatures', headers: auth, payload: { paths: [filePath] }
    })
    expect(refresh.statusCode).toBe(400)

    const ownedUpload = await uploadReference(app, uploader)
    expect(ownedUpload.statusCode).toBe(200)
    const ownedPath = ownedUpload.json().filePath as string
    const allowed = await attach(ownedPath, uploader)
    expect(allowed.statusCode).toBe(200)
    expect(db.prepare('SELECT order_id FROM reference_uploads WHERE file_path = ?').get(ownedPath))
      .toEqual({ order_id: allowed.json().id })

    // Reuse works for this artist without the uploader token (including "Order again").
    const reuse = await app.inject({
      method: 'POST',
      url: '/api/artist/orders/manual',
      headers: auth,
      payload: { clientQq: '88444', references: [ownedPath] }
    })
    expect(reuse.statusCode).toBe(200)
    expect(db.prepare('SELECT order_id FROM reference_uploads WHERE file_path = ?').get(ownedPath))
      .toEqual({ order_id: allowed.json().id })
  })

  it('rolls back earlier reference bindings when a later manual attachment is rejected', async () => {
    const uploader = await issueAnonToken(app)
    const upload = await uploadReference(app, uploader)
    expect(upload.statusCode).toBe(200)
    const filePath = upload.json().filePath as string
    const legacyPath = 'references/unregistered-batch.png'
    createLegacyReferenceFile(legacyPath)

    const res = await app.inject({
      method: 'POST',
      url: '/api/artist/orders/manual',
      headers: {
        Authorization: `Bearer ${createSession(artist.id, artist.token_version)}`,
        'x-anon-token': uploader
      },
      payload: { clientQq: '88443', references: [filePath, legacyPath] }
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('ILLEGAL_PATH')
    expect(db.prepare('SELECT COUNT(*) AS n FROM orders').get()).toEqual({ n: 0 })
    expect(db.prepare('SELECT COUNT(*) AS n FROM order_references').get()).toEqual({ n: 0 })
    expect(db.prepare('SELECT order_id FROM reference_uploads WHERE file_path = ?').get(filePath))
      .toEqual({ order_id: null })
  })

  it('does not give a new token ownership of a surviving upload after token cleanup', async () => {
    const uploader = await issueAnonToken(app)
    const upload = await uploadReference(app, uploader)
    expect(upload.statusCode).toBe(200)
    db.prepare('DELETE FROM anon_tokens WHERE token = ?').run(uploader)
    const replacement = await issueAnonToken(app)

    const res = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { 'x-anon-token': replacement },
      payload: orderPayload(upload.json().filePath)
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('ILLEGAL_PATH')
  })
})
