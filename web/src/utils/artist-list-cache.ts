/**
 * 画师目录的内存级短缓存（B5 /artists 批）。
 *
 * 为什么需要：从列表点进画师主页再返回，ArtistDirectory 会重挂（路由切走即卸载），
 * 没有缓存就会再打一次 GET /api/artists——验收要求「返回 = 回列表且滚动位置还原且不重复请求」。
 *
 * 为什么放模块作用域而不是 sessionStorage：模块在 SPA 生命周期内只求值一次，
 * 组件重挂不会清空；而落盘到 sessionStorage 会让刷新也吃旧数据（刷新必须拿最新状态）。
 *
 * 为什么带 TTL：画师状态（接稿中/已排满/休息）是会被画师自己改的，
 * 60 秒内复用可以接受，超过就重新拉。TTL 内点「再试一次」不走缓存（force）。
 */
import type { ArtistListItem } from '../api/types'

/** 缓存有效期（毫秒）：够覆盖「进详情再返回」这一来一回，又不至于长期陈旧 */
export const ARTIST_LIST_TTL_MS = 60_000

interface CacheEntry {
  at: number
  items: ArtistListItem[]
}

let entry: CacheEntry | null = null

/** 取缓存；过期/不存在返回 null（调用方据此决定是否发请求） */
export function readArtistListCache(now: number = Date.now()): ArtistListItem[] | null {
  if (!entry) return null
  if (now - entry.at > ARTIST_LIST_TTL_MS) {
    entry = null
    return null
  }
  return entry.items
}

/** 写缓存（成功后调用） */
export function writeArtistListCache(items: ArtistListItem[], now: number = Date.now()): void {
  entry = { at: now, items }
}

/** 清缓存（失败后调用，避免下次直接吃空列表；也为单测提供重置口） */
export function clearArtistListCache(): void {
  entry = null
}
