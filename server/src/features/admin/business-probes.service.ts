import { constants, existsSync } from 'fs'
import { access } from 'fs/promises'
import { join, resolve } from 'path'
import db, { REPO_ROOT } from '../../db/connection.js'
import { getDiskHeadroom } from './health.service.js'
import { getSiteCapabilities } from '../portal/site-capabilities.service.js'

// ============================================
// REQ-045 §7 / T12 & T22：五条无副作用业务探针 + 公开服务状态聚合
//
// 铁律：
// - 主页/下单/查单/上传/交付五条链路独立判定，全部只读探测，绝不写库、不落盘、不发通知、不产生业务副作用；
// - 公开状态响应严格剥离 detail、路径、计数、环境变量与错误堆栈，绝不泄露个人订单或内部细节；
// - 明确标注 source: 'in-app-probe'，区分站内自检与独立站外监测。
// ============================================

export type BusinessProbeId = 'showcase' | 'order' | 'track' | 'upload' | 'delivery'
export type BusinessProbeStatus = 'operational' | 'degraded' | 'outage' | 'disabled'
export type OverallServiceStatus = 'operational' | 'degraded' | 'outage'

export interface BusinessProbeResult {
  id: BusinessProbeId
  status: BusinessProbeStatus
  latencyMs: number
  checkedAt: string
  source: 'in-app-probe'
  detail: Record<string, unknown>
}

export interface PublicServiceItem {
  id: BusinessProbeId
  status: BusinessProbeStatus
  latencyMs: number
}

export interface PublicStatusSnapshot {
  status: OverallServiceStatus
  checkedAt: string
  source: 'in-app-probe'
  services: PublicServiceItem[]
}

/** 动态解析上传目录：优先 env UPLOAD_DIR，其次对齐 app.ts 的 cwd ./uploads（存在时），兜底仓库根 uploads */
function resolveProbeUploadDir(): string {
  if (process.env.UPLOAD_DIR) return resolve(process.env.UPLOAD_DIR)
  const cwdUploads = resolve('./uploads')
  if (existsSync(cwdUploads)) return cwdUploads
  return resolve(join(REPO_ROOT, 'uploads'))
}

const PUBLIC_STATUS_CACHE_TTL_MS = 5_000
let publicStatusCache: { snapshot: PublicStatusSnapshot; expiresAt: number } | null = null
let publicStatusInFlight: Promise<PublicStatusSnapshot> | null = null

/** 仅测试用：清空公开状态页短缓存 */
export function resetPublicStatusCache(): void {
  publicStatusCache = null
  publicStatusInFlight = null
}

function elapsedMs(startNs: bigint): number {
  return Math.max(0, Math.round(Number(process.hrtime.bigint() - startNs) / 1e6))
}

function probeReadTables(tables: readonly string[]): { ok: boolean; failedTable?: string } {
  for (const table of tables) {
    try {
      db.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get()
    } catch {
      return { ok: false, failedTable: table }
    }
  }
  return { ok: true }
}

function probeShowcase(checkedAt: string): BusinessProbeResult {
  const t0 = process.hrtime.bigint()
  const dbRes = probeReadTables(['artists', 'artworks'])
  let directoryEnabled = true
  try {
    directoryEnabled = getSiteCapabilities().directoryEnabled
  } catch {
    return {
      id: 'showcase',
      status: 'outage',
      latencyMs: elapsedMs(t0),
      checkedAt,
      source: 'in-app-probe',
      detail: { reason: 'capabilities_unreadable' }
    }
  }
  return {
    id: 'showcase',
    status: dbRes.ok ? 'operational' : 'outage',
    latencyMs: elapsedMs(t0),
    checkedAt,
    source: 'in-app-probe',
    detail: { directoryEnabled, ...(dbRes.failedTable ? { failedTable: dbRes.failedTable } : {}) }
  }
}

function probeOrder(checkedAt: string): BusinessProbeResult {
  const t0 = process.hrtime.bigint()
  const dbRes = probeReadTables(['art_styles', 'style_sizes', 'orders', 'idempotency_keys'])
  return {
    id: 'order',
    status: dbRes.ok ? 'operational' : 'outage',
    latencyMs: elapsedMs(t0),
    checkedAt,
    source: 'in-app-probe',
    detail: dbRes.failedTable ? { failedTable: dbRes.failedTable } : { readOnlyVerified: true }
  }
}

function probeTrack(checkedAt: string): BusinessProbeResult {
  const t0 = process.hrtime.bigint()
  const dbRes = probeReadTables(['orders', 'order_date_events'])
  return {
    id: 'track',
    status: dbRes.ok ? 'operational' : 'outage',
    latencyMs: elapsedMs(t0),
    checkedAt,
    source: 'in-app-probe',
    detail: dbRes.failedTable ? { failedTable: dbRes.failedTable } : { readOnlyVerified: true }
  }
}

async function probeUpload(checkedAt: string): Promise<BusinessProbeResult> {
  const t0 = process.hrtime.bigint()
  const uploadDir = resolveProbeUploadDir()
  try {
    await access(uploadDir, constants.R_OK | constants.W_OK)
  } catch {
    return {
      id: 'upload',
      status: 'outage',
      latencyMs: elapsedMs(t0),
      checkedAt,
      source: 'in-app-probe',
      detail: { writable: false }
    }
  }
  const headroom = await getDiskHeadroom(uploadDir)
  return {
    id: 'upload',
    status: headroom.ok ? 'operational' : 'degraded',
    latencyMs: elapsedMs(t0),
    checkedAt,
    source: 'in-app-probe',
    detail: { writable: true, headroomOk: headroom.ok }
  }
}

async function probeDelivery(checkedAt: string): Promise<BusinessProbeResult> {
  const t0 = process.hrtime.bigint()
  const dbRes = probeReadTables(['deliverables'])
  if (!dbRes.ok) {
    return {
      id: 'delivery',
      status: 'outage',
      latencyMs: elapsedMs(t0),
      checkedAt,
      source: 'in-app-probe',
      detail: { failedTable: dbRes.failedTable }
    }
  }
  const uploadDir = resolveProbeUploadDir()
  try {
    await access(uploadDir, constants.R_OK)
  } catch {
    return {
      id: 'delivery',
      status: 'outage',
      latencyMs: elapsedMs(t0),
      checkedAt,
      source: 'in-app-probe',
      detail: { readable: false }
    }
  }
  return {
    id: 'delivery',
    status: 'operational',
    latencyMs: elapsedMs(t0),
    checkedAt,
    source: 'in-app-probe',
    detail: { readable: true }
  }
}

/** 管理端完整 5 项只读业务探针 */
export async function runBusinessProbes(): Promise<BusinessProbeResult[]> {
  const checkedAt = new Date().toISOString()
  const [upload, delivery] = await Promise.all([probeUpload(checkedAt), probeDelivery(checkedAt)])
  return [
    probeShowcase(checkedAt),
    probeOrder(checkedAt),
    probeTrack(checkedAt),
    upload,
    delivery
  ]
}

async function computePublicStatusSnapshot(): Promise<PublicStatusSnapshot> {
  const probes = await runBusinessProbes()
  const checkedAt = probes[0]?.checkedAt ?? new Date().toISOString()
  let status: OverallServiceStatus = 'operational'
  if (probes.some(p => p.status === 'outage')) status = 'outage'
  else if (probes.some(p => p.status === 'degraded')) status = 'degraded'
  return {
    status,
    checkedAt,
    source: 'in-app-probe',
    services: probes.map(p => ({ id: p.id, status: p.status, latencyMs: p.latencyMs }))
  }
}

/** 公开状态页安全投影：只含功能级状态与探测耗时，带 5 秒短缓存与并发合流保护，绝不含内部路径、订单或任何隐私数据 */
export async function getPublicStatusSnapshot(): Promise<PublicStatusSnapshot> {
  const now = Date.now()
  if (publicStatusCache && publicStatusCache.expiresAt > now) {
    return publicStatusCache.snapshot
  }
  if (!publicStatusInFlight) {
    publicStatusInFlight = computePublicStatusSnapshot()
      .then(snapshot => {
        publicStatusCache = { snapshot, expiresAt: Date.now() + PUBLIC_STATUS_CACHE_TTL_MS }
        return snapshot
      })
      .finally(() => {
        publicStatusInFlight = null
      })
  }
  return publicStatusInFlight
}
