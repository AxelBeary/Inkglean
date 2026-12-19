/** 只保存本站画师目录、筛选与预览。公开导航不接受任意站内地址。 */
import { safeSessionGetItem, safeSessionRemoveItem, safeSessionSetItem } from './storage'

const LIST_KEY = 'ig:list'
const LEAVE_KEY = 'ig:leave'
const SCROLL_KEY = 'ig:list-scroll'

/** 全部画师页路径（本批唯一列表页；路由见 router/index.ts） */
export const ARTIST_DIRECTORY_PATH = '/artists'

export function clearDirectoryMemory(): void {
  for (const key of [LIST_KEY, LEAVE_KEY, SCROLL_KEY]) safeSessionRemoveItem(key)
}

function validDirectoryUrl(url: string): boolean {
  if (!/^\/artists(?:\?[^#]*)?(?:#peek=[a-zA-Z0-9]{2,20})?$/.test(url)) return false
  const params = new URLSearchParams(url.split('#')[0].slice(ARTIST_DIRECTORY_PATH.length))
  for (const key of params.keys()) {
    if ((key !== 'q' && key !== 'status') || params.getAll(key).length !== 1) return false
  }
  const status = params.get('status')
  return status === null || ['open', 'full', 'break'].includes(status)
}

export function rememberList(url: string): void {
  if (!url) return
  if (validDirectoryUrl(url)) safeSessionSetItem(LIST_KEY, url)
  else safeSessionRemoveItem(LIST_KEY)
}

export function lastList(): string | null {
  const url = safeSessionGetItem(LIST_KEY)
  return url && validDirectoryUrl(url) ? url : null
}

/** 从列表点进画师主页时打标记（slug = 画师 subdomain） */
export function rememberLeave(slug: string): void {
  if (/^[a-z0-9]{2,20}$/i.test(slug)) safeSessionSetItem(LEAVE_KEY, slug)
}

/** 如果刚刚是从列表点进这位画师的，返回 true 并清除标记（先取即清，一问只答一次） */
export function consumeLeave(slug: string): boolean {
  const hit = safeSessionGetItem(LEAVE_KEY) === slug
  safeSessionRemoveItem(LEAVE_KEY)
  return hit
}

/**
 * 离开列表时记下滚动位置（像素）+ 当时的列表 URL。
 * 带 URL 的原因：只有回到「同一条列表」（同样的 q/status）才恢复位置；
 * 换了一套筛选词进来还跳到中部，用户会以为页面出错了。
 */
export function rememberListScroll(url: string, y: number): void {
  if (!validDirectoryUrl(url) || !Number.isFinite(y)) return
  safeSessionSetItem(SCROLL_KEY, JSON.stringify({ url, y: Math.max(0, Math.round(y)) }))
}

/** 取走记住的滚动位置（一次性消费）：URL 不匹配或没有记录都返回 null */
export function consumeListScroll(url: string): number | null {
  const raw = safeSessionGetItem(SCROLL_KEY)
  safeSessionRemoveItem(SCROLL_KEY)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as { url?: unknown; y?: unknown }
    if (!validDirectoryUrl(url) || parsed.url !== url) return null
    const y = Number(parsed.y)
    return Number.isFinite(y) && y >= 0 ? y : null
  } catch {
    return null
  }
}
