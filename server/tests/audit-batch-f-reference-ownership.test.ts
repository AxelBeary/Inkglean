import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { db, cleanDb, seedArtist, seedOrder, type ArtistRow, CONSENT_FIELDS } from './setup.js'
import { createSession } from '../src/features/auth/auth.service.js'
import { buildApp } from '../src/app.js'
import { mkdirSync, writeFileSync } from 'fs'
import { join, resolve } from 'path'

// ============================================
// 审计批 F-10（P2-13 后端侧）: 参考图归属凭据
// 迁移 v55 reference_uploads 登记表 + 上传登记 + 下单归属校验/绑定
// A token 上传的文件 B token 挂不上；绑定后客户不可二次使用；仅允许画师复用自己订单的参考图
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

// 每次签发模拟独立访客，避免套件共用默认 loopback IP 的签发配额。
let visitor = 0
async function issueAnonToken(app: FastifyInstance): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/anon-token', remoteAddress: `192.0.2.${++visitor}` })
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

  it('TC-F10-08: 没有归属登记的文件不能用于自助下单', async () => {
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

  it.each(['manual', 'attachment'] as const)('画师 %s：只绑定本次凭证上传的未关联参考图', async (mode) => {
    const token = await issueAnonToken(app)
    const otherToken = await issueAnonToken(app)
    const upload = await uploadReference(app, token)
    expect(upload.statusCode).toBe(200)
    const filePath = upload.json().filePath as string
    const target = seedOrder(artist.id)
    const authorization = `Bearer ${createSession(artist.id, artist.token_version)}`
    const request = {
      method: 'POST' as const,
      url: mode === 'manual' ? '/api/artist/orders/manual' : `/api/artist/orders/${target.id}/references`,
      payload: mode === 'manual' ? { clientQq: '88443', references: [filePath] } : { filePath }
    }

    const denied = await app.inject({ ...request, headers: { authorization, 'x-anon-token': otherToken } })
    expect(denied.statusCode).toBe(400)
    expect(denied.json().code).toBe('ILLEGAL_PATH')
    expect(db.prepare('SELECT order_id FROM reference_uploads WHERE file_path = ?').get(filePath)).toEqual({ order_id: null })
    expect(db.prepare('SELECT id FROM order_references WHERE file_path = ?').get(filePath)).toBeUndefined()
    expect(db.prepare('SELECT COUNT(*) AS c FROM orders').get()).toEqual({ c: 1 })

    const allowed = await app.inject({ ...request, headers: { authorization, 'x-anon-token': token } })
    expect(allowed.statusCode).toBe(200)
    expect(db.prepare('SELECT order_id FROM reference_uploads WHERE file_path = ?').get(filePath)).toEqual({ order_id: allowed.json().id })
    expect(db.prepare('SELECT source FROM order_references WHERE file_path = ?').get(filePath))
      .toEqual({ source: mode === 'manual' ? 'client' : 'artist' })
  })

  it('手动复刻只复用本画师订单的客户参考图', async () => {
    const filePath = 'references/reorder-legacy.png'
    createLegacyReferenceFile(filePath)
    const sourceOrder = seedOrder(artist.id)
    const otherArtist = seedArtist({ qq_number: '88444', subdomain: 'reference-other' })
    const insertRef = db.prepare('INSERT INTO order_references (order_id, file_path, source) VALUES (?, ?, ?)')
    insertRef.run(sourceOrder.id, filePath, 'artist')

    const copyOrder = (owner: ArtistRow) => app.inject({
      method: 'POST',
      url: '/api/artist/orders/manual',
      headers: { authorization: `Bearer ${createSession(owner.id, owner.token_version)}` },
      payload: { clientQq: '88443', references: [filePath] }
    })
    expect((await copyOrder(artist)).statusCode).toBe(400)
    db.prepare("UPDATE order_references SET source = 'client' WHERE order_id = ?").run(sourceOrder.id)
    expect((await copyOrder(otherArtist)).statusCode).toBe(400)
    expect((await copyOrder(artist)).statusCode).toBe(200)
  })
})
