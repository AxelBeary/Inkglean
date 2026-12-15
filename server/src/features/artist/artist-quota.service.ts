import { ACTIVE_ORDER_SQL } from '../../utils/order-status.js'
import db from '../../db/connection.js'
import { localMonthStartSqlite } from '../../utils/date.js'
import { isArtistHomeHidden } from './artist-visibility.service.js'
import type { Artist } from '../../types/entities.js'

// ============================================
// 画师服务 - SPEC-004 名额与缓冲系统、S5 月度额度池
// （从 artist.service.ts 拆出，F-09 巨型文件清偿；纯搬移，逻辑零变更）
// ============================================

/** 单区在途数供名额校验与候补递补共用。 */
export function countActiveZoneOrders(artistId: number, zone: 'formal' | 'buffer'): number {
  return (db.prepare(`
    SELECT COUNT(*) AS c FROM orders WHERE artist_id = ? AND queue_zone = ? AND ${ACTIVE_ORDER_SQL}
  `).get(artistId, zone) as { c: number }).c
}

export function getZoneCounts(artistId: number): { formal: number; buffer: number } {
  return { formal: countActiveZoneOrders(artistId, 'formal'), buffer: countActiveZoneOrders(artistId, 'buffer') }
}

interface SlotCounts {
  formal: number
  buffer: number
  used: number
}

const EMPTY_COUNTS: SlotCounts = { formal: 0, buffer: 0, used: 0 }

/** 在途订单占用席位。本月创建的未取消订单即使已交付，仍计入月额度。 */
function getSlotCounts(ids: number[]): Map<number, SlotCounts> {
  if (ids.length === 0) return new Map()
  const rows = db.prepare(`
    SELECT artist_id,
           COUNT(*) FILTER (WHERE queue_zone = 'formal' AND ${ACTIVE_ORDER_SQL}) AS formal,
           COUNT(*) FILTER (WHERE queue_zone = 'buffer' AND ${ACTIVE_ORDER_SQL}) AS buffer,
           COUNT(*) FILTER (WHERE status != 'cancelled' AND created_at >= ?) AS used
    FROM orders WHERE artist_id IN (SELECT value FROM json_each(?))
    GROUP BY artist_id
  `).all(localMonthStartSqlite(), JSON.stringify(ids)) as Array<SlotCounts & { artist_id: number }>
  return new Map(rows.map(row => [row.artist_id, row]))
}

function monthlyUsage(quota: number, used: number) {
  return { used, quota, remaining: Math.max(0, quota - used) }
}

export function getMonthlyUsage(artistId: number, monthlyQuota: number | null) {
  if (monthlyQuota == null) return { used: 0, quota: null, remaining: null }
  return monthlyUsage(monthlyQuota, getSlotCounts([artistId]).get(artistId)?.used ?? 0)
}

/** 目录、精选、主页按同一份统计推导展示态。保留画师手动状态，月额度优先于当前席位。 */
function describeSlots(artist: Artist, { formal, buffer, used }: SlotCounts) {
  const { status, batch_limit, buffer_limit, monthly_quota } = artist
  const quotaInfo = monthly_quota == null ? null : monthlyUsage(monthly_quota, used)
  function result(slotDisplay: string | null, effectiveStatus = status) {
    return { slotDisplay, effectiveStatus, quotaInfo, formalCount: formal, bufferCount: buffer }
  }

  if ((batch_limit == null && !quotaInfo) || isArtistHomeHidden(artist)) return result(null)
  if (status === 'break') return result('休息中')
  if (status === 'full') return result(formal > 0 ? '已接满' : '暂停接单')
  if (quotaInfo?.remaining === 0) return result('本月已约满', 'full')
  if (batch_limit != null) {
    if (formal < batch_limit) return result(`开放中 · 剩 ${batch_limit - formal} 席`)
    if (buffer < buffer_limit) return result('可候补')
    return result('已接满', 'full')
  }
  return result(quotaInfo ? `开放中 · 本月剩 ${quotaInfo.remaining} 单` : null)
}

export function getArtistSlots(artist: Artist) {
  return describeSlots(artist, getSlotCounts([artist.id]).get(artist.id) ?? EMPTY_COUNTS)
}

export function computeSlotDisplay(artist: Artist): string | null {
  return getArtistSlots(artist).slotDisplay
}

/** 仅为设置过限额的开放画师批量查订单。无订单时也需处理月额度为零的情况。 */
export function getFullArtistIds(artists: Artist[]): Set<number> {
  const limited = artists.filter(a => a.status === 'open' && (a.batch_limit != null || a.monthly_quota != null))
  const counts = getSlotCounts(limited.map(a => a.id))
  const full = new Set<number>()
  for (const artist of limited) {
    const slots = describeSlots(artist, counts.get(artist.id) ?? EMPTY_COUNTS)
    if (slots.effectiveStatus === 'full') full.add(artist.id)
  }
  return full
}
