// REQ-045 I06: 健康展示纯逻辑测试
// 覆盖：五态映射、快照过期判定、备份项 detail.state=stale 明确标过期、
//       未覆盖项恒 unknown 绝不为 ok、时间戳解析容错、五态计数
import { describe, it, expect } from 'vitest'
import {
  SNAPSHOT_STALE_MS,
  snapshotToMs,
  snapshotIsStale,
  normalizeCheckStatus,
  presentHealthChecks,
  uncoveredHealthChecks,
  countHealthStatuses
} from '../healthPresentation'
import type { HealthCheckItem } from '../../api/types'

const NOW = Date.parse('2026-12-09T12:00:00Z')

function item(overrides: Partial<HealthCheckItem> = {}): HealthCheckItem {
  return { id: 'db', name: '数据库连接', status: 'ok', summary: '读写正常', detail: {}, ...overrides }
}

// ─── normalizeCheckStatus ───

describe('normalizeCheckStatus（原始状态归一化）', () => {
  it('ok/warn/fail 原样透传', () => {
    expect(normalizeCheckStatus('ok')).toBe('ok')
    expect(normalizeCheckStatus('warn')).toBe('warn')
    expect(normalizeCheckStatus('fail')).toBe('fail')
  })

  it('未知/异常值一律归 unknown，绝不猜 ok', () => {
    expect(normalizeCheckStatus('unknown')).toBe('unknown')
    expect(normalizeCheckStatus('')).toBe('unknown')
    expect(normalizeCheckStatus('OK')).toBe('unknown')
    expect(normalizeCheckStatus('健康的')).toBe('unknown')
  })
})

// ─── snapshotToMs / snapshotIsStale ───

describe('snapshotIsStale（快照过期判定）', () => {
  it('超过 5 分钟阈值 → 过期', () => {
    expect(snapshotIsStale(new Date(NOW - SNAPSHOT_STALE_MS - 1).toISOString(), NOW)).toBe(true)
    expect(snapshotIsStale(new Date(NOW - SNAPSHOT_STALE_MS).toISOString(), NOW)).toBe(true)
  })

  it('阈值内 → 不过期', () => {
    expect(snapshotIsStale(new Date(NOW - SNAPSHOT_STALE_MS + 1).toISOString(), NOW)).toBe(false)
    expect(snapshotIsStale(new Date(NOW).toISOString(), NOW)).toBe(false)
  })

  it('无快照/无法解析 → false（没有快照谈不上过期，由展示层标注未检查）', () => {
    expect(snapshotIsStale(null, NOW)).toBe(false)
    expect(snapshotIsStale(undefined, NOW)).toBe(false)
    expect(snapshotIsStale('not-a-date', NOW)).toBe(false)
    expect(snapshotToMs(null)).toBeNull()
    expect(snapshotToMs('not-a-date')).toBeNull()
    expect(snapshotToMs(NaN)).toBeNull()
    expect(snapshotToMs(NOW)).toBe(NOW)
  })
})

// ─── presentHealthChecks ───

describe('presentHealthChecks（分项 → 展示态）', () => {
  it('8 个已知 id 各自带影响范围与建议动作键', () => {
    const ids = ['db', 'migration', 'uploads', 'disk', 'integrity', 'backup', 'secret', 'node']
    const presented = presentHealthChecks(ids.map(id => item({ id })), { snapshotAt: NOW, now: NOW })
    expect(presented.map(p => p.id)).toEqual(ids)
    for (const p of presented) {
      expect(p.impactKey).toBe(`admin.health.impact.${p.id}`)
      expect(p.actionKey).toBe(`admin.health.action.${p.id}`)
      expect(p.source).toBe('internal')
      expect(p.sourceKey).toBe('admin.health.sourceInternal')
    }
  })

  it('warn/fail 保留原态；未知状态归 unknown', () => {
    const presented = presentHealthChecks(
      [item({ id: 'integrity', status: 'warn' }), item({ id: 'secret', status: 'fail' }), item({ id: 'node', status: 'weird' })],
      { snapshotAt: NOW, now: NOW }
    )
    expect(presented.map(p => p.status)).toEqual(['warn', 'fail', 'unknown'])
  })

  it('未知 id → 说明走兜底键（状态本身仍如实呈现）', () => {
    const [p] = presentHealthChecks([item({ id: 'mystery', status: 'ok' })], { snapshotAt: NOW, now: NOW })
    expect(p.status).toBe('ok') // 已知状态 ok 且快照新鲜 → 保留，但说明走兜底键
    expect(p.impactKey).toBe('admin.health.impact.fallback')
    expect(p.actionKey).toBe('admin.health.action.fallback')
  })

  it('快照过期：ok 降为 stale，warn/fail 保留原态', () => {
    const staleAt = NOW - SNAPSHOT_STALE_MS - 1
    const presented = presentHealthChecks(
      [item({ id: 'db', status: 'ok' }), item({ id: 'integrity', status: 'warn' }), item({ id: 'secret', status: 'fail' })],
      { snapshotAt: staleAt, now: NOW }
    )
    expect(presented.map(p => p.status)).toEqual(['stale', 'warn', 'fail'])
  })

  it('快照新鲜：ok 保持 ok', () => {
    const presented = presentHealthChecks([item({ id: 'db' })], { snapshotAt: NOW, now: NOW })
    expect(presented[0].status).toBe('ok')
  })

  it('备份项 detail.state=stale → 明确标 stale（即便快照本身新鲜）', () => {
    const presented = presentHealthChecks(
      [item({ id: 'backup', status: 'warn', detail: { state: 'stale' } })],
      { snapshotAt: NOW, now: NOW }
    )
    expect(presented[0].status).toBe('stale')
  })

  it('备份项 state 正常 → 不误标 stale', () => {
    const presented = presentHealthChecks(
      [item({ id: 'backup', status: 'ok', detail: { state: 'ok' } })],
      { snapshotAt: NOW, now: NOW }
    )
    expect(presented[0].status).toBe('ok')
  })

  it('备份项缺 detail（容错）→ 按原状态呈现', () => {
    const raw = item({ id: 'backup', status: 'ok' })
    delete (raw as Partial<HealthCheckItem>).detail
    const [p] = presentHealthChecks([raw], { snapshotAt: NOW, now: NOW })
    expect(p.status).toBe('ok')
    expect(p.detail).toEqual({})
  })

  it('未传快照时间 → 不做过期判定，ok 保持 ok', () => {
    const [p] = presentHealthChecks([item({ id: 'db' })], { now: NOW })
    expect(p.status).toBe('ok')
  })

  it('checks 缺省（未拉取）→ 空数组', () => {
    expect(presentHealthChecks([])).toEqual([])
    expect(presentHealthChecks(undefined as unknown as HealthCheckItem[], { now: NOW })).toEqual([])
  })
})

// ─── uncoveredHealthChecks ───

describe('uncoveredHealthChecks（未覆盖能力诚实占位）', () => {
  it('推送通道与站外探针都在列', () => {
    const items = uncoveredHealthChecks()
    expect(items.map(u => u.id)).toEqual(['notify', 'external-probe'])
  })

  it('恒 unknown，绝不 ok/warn/fail/stale；来源恒 uncovered', () => {
    for (const u of uncoveredHealthChecks()) {
      expect(u.status).toBe('unknown')
      expect(u.source).toBe('uncovered')
      expect(u.sourceKey).toBe('admin.health.sourceUncovered')
      expect(['ok', 'warn', 'fail', 'stale']).not.toContain(u.status)
    }
  })

  it('名称与描述走 i18n 键（name/summary 本体为空，不夹带硬编码文案）', () => {
    const [notify, probe] = uncoveredHealthChecks()
    expect(notify.name).toBe('')
    expect(notify.summary).toBe('')
    expect(notify.nameKey).toBe('admin.health.uncovered.notify.name')
    expect(notify.summaryKey).toBe('admin.health.uncovered.notify.desc')
    expect(probe.nameKey).toBe('admin.health.uncovered.externalProbe.name')
  })

  it('未覆盖项也带影响范围与建议动作键', () => {
    for (const u of uncoveredHealthChecks()) {
      expect(u.impactKey.startsWith('admin.health.uncovered.')).toBe(true)
      expect(u.actionKey.startsWith('admin.health.uncovered.')).toBe(true)
    }
  })
})

// ─── countHealthStatuses ───

describe('countHealthStatuses（五态计数）', () => {
  it('各态分列，不互相冒充', () => {
    const items = presentHealthChecks(
      [item({ id: 'db', status: 'ok' }), item({ id: 'integrity', status: 'warn' }), item({ id: 'secret', status: 'fail' })],
      { snapshotAt: NOW, now: NOW }
    )
    items.push(...uncoveredHealthChecks())
    expect(countHealthStatuses(items)).toEqual({ ok: 1, warn: 1, fail: 1, unknown: 2, stale: 0 })
  })
})
