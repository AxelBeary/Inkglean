/**
 * REQ-045 I06: 管理端分项健康展示纯逻辑
 *
 * 服务端契约（server health.service，8 项实时检查）：GET /api/admin/health →
 * { checks: [{ id, name, status: ok|warn|fail, summary, detail }], timestamp }
 * 本模块不改契约，只做「原始结果 → 标准展示态」映射：
 * - 五态：ok（正常）/ warn（预警/降级）/ fail（异常）/ unknown（未知/未拉取）/ stale（数据过期）
 * - 每项附检查来源、影响范围说明键、建议动作键（i18n 键由调用方 $t 渲染）
 * - 未覆盖能力（推送通道开发中、站外探针未接入）诚实占位：恒 unknown，绝不为 ok
 *
 * 铁律：未知只能显示为 unknown——严禁把「没测过」美化成「正常」。
 */

import type { HealthCheckItem } from '../api/types'

/** 标准展示态（五态） */
export type HealthPresentStatus = 'ok' | 'warn' | 'fail' | 'unknown' | 'stale'

/** 检查来源：站内实时自检 / 未覆盖（诚实占位） */
export type HealthSource = 'internal' | 'uncovered'

/** 展示项：服务端原始项 + 展示元数据（nameKey/summaryKey 为 null 时取 name/summary 原文） */
export interface PresentedHealthCheck {
  id: string
  /** 服务端返回的名称（未覆盖项为空串，渲染走 nameKey） */
  name: string
  nameKey: string | null
  status: HealthPresentStatus
  summary: string
  summaryKey: string | null
  detail: Record<string, unknown>
  source: HealthSource
  /** 检查来源展示键（admin.health.sourceInternal / sourceUncovered） */
  sourceKey: string
  /** 影响范围说明键（admin.health.impact.<id>） */
  impactKey: string
  /** 建议下一步动作键（admin.health.action.<id>） */
  actionKey: string
}

/**
 * 快照过期阈值（5 分钟）：检查结果是时点快照，超过视为「已过期需重新检测」，
 * 此前的 ok 读数不再冒充当前状态（warn/fail 是已记录的问题，保留原态）。
 */
export const SNAPSHOT_STALE_MS = 5 * 60 * 1000

/** 时间戳 → ms；无法解析返回 null（调用方不得据此猜 ok） */
export function snapshotToMs(timestamp: string | number | null | undefined): number | null {
  if (timestamp === null || timestamp === undefined) return null
  if (typeof timestamp === 'number') return Number.isFinite(timestamp) ? timestamp : null
  const ms = Date.parse(timestamp)
  return Number.isFinite(ms) ? ms : null
}

/** 快照是否已过期（无快照/无法解析 → false：没有快照谈不上过期，由展示层另行标注未检查） */
export function snapshotIsStale(snapshotAt: string | number | null | undefined, now: number = Date.now()): boolean {
  const ms = snapshotToMs(snapshotAt)
  if (ms === null) return false
  return now - ms >= SNAPSHOT_STALE_MS
}

/** 服务端原始状态归一化：非 ok/warn/fail 一律 unknown（严禁把异常值美化成 ok） */
export function normalizeCheckStatus(raw: string): HealthPresentStatus {
  return raw === 'ok' || raw === 'warn' || raw === 'fail' ? raw : 'unknown'
}

/** 已知站内检查项 → 影响范围/建议动作 i18n 键（8 项与服务端 health.service 一一对应） */
const KNOWN_META: Record<string, { impactKey: string; actionKey: string }> = {
  db: { impactKey: 'admin.health.impact.db', actionKey: 'admin.health.action.db' },
  migration: { impactKey: 'admin.health.impact.migration', actionKey: 'admin.health.action.migration' },
  uploads: { impactKey: 'admin.health.impact.uploads', actionKey: 'admin.health.action.uploads' },
  disk: { impactKey: 'admin.health.impact.disk', actionKey: 'admin.health.action.disk' },
  integrity: { impactKey: 'admin.health.impact.integrity', actionKey: 'admin.health.action.integrity' },
  backup: { impactKey: 'admin.health.impact.backup', actionKey: 'admin.health.action.backup' },
  secret: { impactKey: 'admin.health.impact.secret', actionKey: 'admin.health.action.secret' },
  node: { impactKey: 'admin.health.impact.node', actionKey: 'admin.health.action.node' }
}

const FALLBACK_IMPACT_KEY = 'admin.health.impact.fallback'
const FALLBACK_ACTION_KEY = 'admin.health.action.fallback'

/** 原始检查项 → 展示项
 *  - 快照过期（> 5 分钟）：ok 降为 stale（旧读数不再冒充当前正常）；warn/fail 保留原态
 *  - 备份项 detail.state === 'stale'（> 7 天）：明确标过期（比笼统 warn 更诚实）
 *  - 未知 id/未知状态：unknown + 通用兜底说明键，绝不猜 ok
 */
export function presentHealthChecks(
  checks: readonly HealthCheckItem[],
  options: { snapshotAt?: string | number | null; now?: number } = {}
): PresentedHealthCheck[] {
  const now = options.now ?? Date.now()
  const staleSnapshot = snapshotIsStale(options.snapshotAt ?? null, now)
  const list: readonly HealthCheckItem[] = Array.isArray(checks) ? checks : []
  return list.map((c) => {
    const meta = KNOWN_META[c.id] ?? null
    const base = normalizeCheckStatus(c.status)
    let status: HealthPresentStatus = base === 'ok' && staleSnapshot ? 'stale' : base
    // 运行时容错：detail 可能缺省/非对象（测试桩与旧响应），不假设契约之外一定在
    const rawDetail: Record<string, unknown> | undefined = c.detail ?? undefined
    if (c.id === 'backup' && rawDetail?.state === 'stale') status = 'stale'
    return {
      id: c.id,
      name: c.name ?? c.id,
      nameKey: null,
      status,
      summary: c.summary ?? '',
      summaryKey: null,
      detail: rawDetail ?? {},
      source: 'internal',
      sourceKey: 'admin.health.sourceInternal',
      impactKey: meta ? meta.impactKey : FALLBACK_IMPACT_KEY,
      actionKey: meta ? meta.actionKey : FALLBACK_ACTION_KEY
    }
  })
}

/** 未覆盖能力定义（服务端未实现/未接入的检查面——如实占位，不伪造健康） */
const UNCOVERED_DEFS: ReadonlyArray<{
  id: string
  nameKey: string
  descKey: string
  impactKey: string
  actionKey: string
}> = [
  {
    // 通知推送通道：服务端仅有 notify_enabled/client_notify 字段，通道本身未实现
    id: 'notify',
    nameKey: 'admin.health.uncovered.notify.name',
    descKey: 'admin.health.uncovered.notify.desc',
    impactKey: 'admin.health.uncovered.notify.impact',
    actionKey: 'admin.health.uncovered.notify.action'
  },
  {
    // 站外站点探活：未接入外部探针，对外可达性无法在站内自检
    id: 'external-probe',
    nameKey: 'admin.health.uncovered.externalProbe.name',
    descKey: 'admin.health.uncovered.externalProbe.desc',
    impactKey: 'admin.health.uncovered.externalProbe.impact',
    actionKey: 'admin.health.uncovered.externalProbe.action'
  }
]

/**
 * 未覆盖能力展示项：状态恒 unknown（未启用/未覆盖 ≠ 正常），检查来源恒 uncovered。
 * 无论调用多少次、传入什么参数，绝不返回 ok/warn/fail——未测过的东西没有健康结论。
 */
export function uncoveredHealthChecks(): PresentedHealthCheck[] {
  return UNCOVERED_DEFS.map((d) => ({
    id: d.id,
    name: '',
    nameKey: d.nameKey,
    status: 'unknown',
    summary: '',
    summaryKey: d.descKey,
    detail: {},
    source: 'uncovered',
    sourceKey: 'admin.health.sourceUncovered',
    impactKey: d.impactKey,
    actionKey: d.actionKey
  }))
}

/** 五态计数（总览摘要用：ok/warn/fail 计数 + unknown/stale 分列，不互相冒充） */
export function countHealthStatuses(items: readonly PresentedHealthCheck[]): Record<HealthPresentStatus, number> {
  const counts: Record<HealthPresentStatus, number> = { ok: 0, warn: 0, fail: 0, unknown: 0, stale: 0 }
  for (const item of items) counts[item.status] += 1
  return counts
}
