// 畸形 JSON body 的健壮性回归（本席 debug 批）：字面 null / 非字符串字段不得落成 500。
// 背景：这几个端点没有 body schema，旧实现直接 `request.body as {...}` 后解引用或调 .trim()，
// 空 body 时抛 TypeError 被全局错误处理器兜成 500。契约：畸形输入一律 400（VALIDATION）。
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { cleanDb, seedArtist } from './setup.js'
import { createSession } from '../src/features/auth/auth.service.js'
import { buildApp } from '../src/app.js'

describe('认证端点畸形 body → 400（绝不 500）', () => {
  let app: FastifyInstance
  let auth: Record<string, string>

  beforeEach(async () => {
    cleanDb()
    app = await buildApp({ logger: false })
    await app.ready()
    const artist = seedArtist({ qq_number: '77801', subdomain: 'malformed-body' })
    auth = { Authorization: `Bearer ${createSession(artist.id, artist.token_version)}` }
  })

  afterEach(() => app.close())

  it.each([
    ['POST', '/api/auth/totp/verify-current', null],
    ['POST', '/api/auth/totp/verify-current', { code: ['123456'] }],
    ['POST', '/api/auth/totp/verify-current', { code: 123456 }],
    ['POST', '/api/auth/totp/rebind-confirm', null],
    ['POST', '/api/auth/webauthn/register-verify', null],
    ['PATCH', '/api/auth/webauthn/credentials/1', null],
    ['PATCH', '/api/auth/webauthn/credentials/1', { deviceName: {} }],
    ['PATCH', '/api/auth/webauthn/credentials/1', { deviceName: '   ' }]
  ] as const)('%s %s body=%j → 400', async (method, url, payload) => {
    const res = await app.inject({ method, url, headers: auth, payload: payload as never })
    expect(res.statusCode).toBe(400)
    // 具体业务码可各不相同（如 WebAuthn 挑战缺失），但绝不能是未处理异常
    expect(res.json().code).not.toBe('INTERNAL')
  })
})
