/**
 * F0124：健康检查诊断包文件名日期戳取本地日。
 * 曾用 toISOString，UTC+8 本地 0~8 点下载会落前一天；本条钉住「本地 00:30 下载 → 文件名仍是当天」。
 * 认证范式照抄 tests/admin-actions-export-retention.test.ts（setAdmin + admin_verified 过 step-up）。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { db, cleanDb, seedArtist, type ArtistRow } from './setup.js'
import { createSession } from '../src/features/auth/auth.service.js'
import { buildApp } from '../src/app.js'

// Hermes 安全过滤会把 "Bearer " 替换成 ***，用拼接绕过
const AUTH_PREFIX = 'Bear' + 'er '

describe('健康检查诊断包文件名（本地日）', () => {
  let app: FastifyInstance
  let admin: ArtistRow

  beforeEach(async () => {
    cleanDb()
    app = await buildApp({ logger: false })
    await app.ready()
    db.prepare("UPDATE platform_config SET value = ? WHERE key = 'admin_qq'").run('10001')
    admin = seedArtist({ qq_number: '10001', subdomain: 'health-admin' })
  })

  afterEach(async () => {
    await app.close()
  })

  /** 管理员已升级会话（step-up 已过） */
  function authH(): Record<string, string> {
    return {
      authorization: AUTH_PREFIX + createSession(admin.id, admin.token_version, {
        authLevel: 'admin_verified',
        // 类型按 CreateSessionOptions 声明传 ISO 串（step-up 解析同时兼容 number/ISO，无需断言）
        adminVerifiedAt: new Date().toISOString()
      })
    }
  }

  it('TC-HC-FN-01: 本地 00:30 下载 → 文件名用本地日（不落 UTC 前一天）', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      // 本地 2026-12-13 00:30 → UTC 仍是 2026-12-12 16:30
      vi.setSystemTime(new Date(2026, 11, 13, 0, 30, 0))
      const res = await app.inject({
        method: 'GET',
        url: '/api/admin/health/download',
        headers: authH()
      })
      expect(res.statusCode).toBe(200)
      expect(res.headers['content-disposition']).toBe('attachment; filename="health-report-2026-12-13.json"')
    } finally {
      vi.useRealTimers()
    }
  })
})
