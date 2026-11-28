import { describe, it, expect } from 'vitest'
import { Writable } from 'stream'
import { buildApp } from '../src/app.js'

/**
 * 合规整改（legal-audit-20261128 · 裁决书 §4.5）：访问日志不再落普通请求的 IP
 *
 * 口径：serializer 只保留 method/url/version/host；IP 仍由需要它的动作各存一列
 * （deliverables.download_ip / reports.report_ip / guestbook.ip / artists.last_login_ip /
 * admin_actions.admin_ip），取证不依赖访问日志。request.ip 本身不受影响（限流/落库照旧）。
 */

function createLogCapture(): { stream: Writable; lines: string[] } {
  const lines: string[] = []
  const stream = new Writable({
    write(chunk: Buffer, _enc, cb) {
      lines.push(chunk.toString())
      cb()
    }
  })
  return { stream, lines }
}

interface LogRecord {
  msg?: string
  req?: Record<string, unknown>
}

function requestRecords(lines: string[]): LogRecord[] {
  const out: LogRecord[] = []
  for (const raw of lines) {
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue
      try {
        const rec = JSON.parse(line) as LogRecord
        if (rec.req) out.push(rec)
      } catch {
        /* 非 JSON 行（子进程噪音）跳过 */
      }
    }
  }
  return out
}

describe('访问日志隐私（v85 机制批）', () => {
  it('TC-LOG-01: 普通请求日志不含 remoteAddress / remotePort，保留 method / url', async () => {
    const capture = createLogCapture()
    const app = await buildApp({ logger: capture.stream })
    await app.ready()
    try {
      const res = await app.inject({ method: 'GET', url: '/api/health', remoteAddress: '203.0.113.55' })
      expect(res.statusCode).toBe(200)

      const records = requestRecords(capture.lines)
      expect(records.length, '应有请求日志').toBeGreaterThan(0)
      for (const rec of records) {
        expect(rec.req).not.toHaveProperty('remoteAddress')
        expect(rec.req).not.toHaveProperty('remotePort')
        expect(rec.req!.method).toBe('GET')
        expect(String(rec.req!.url)).toBe('/api/health')
      }
      // 原始日志文本里也不该出现该 IP（序列化器之外的兜底断言）
      const joined = capture.lines.join('\n')
      expect(joined).not.toContain('203.0.113.55')
    } finally {
      await app.close()
    }
  })

  it('TC-LOG-02: 带 query 的敏感路径仍走 URL 脱敏（既有口径未被本次改动破坏）', async () => {
    const capture = createLogCapture()
    const app = await buildApp({ logger: capture.stream })
    await app.ready()
    try {
      await app.inject({ method: 'GET', url: '/api/orders/track/NO-1?token=supersecrettoken', remoteAddress: '198.51.100.7' })
      const joined = capture.lines.join('\n')
      expect(joined).not.toContain('supersecrettoken')
      expect(joined).not.toContain('198.51.100.7')
    } finally {
      await app.close()
    }
  })
})
