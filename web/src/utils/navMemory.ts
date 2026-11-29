/**
 * 「回退」的两条路都要通（B5 /artists 批；四个函数的语义照
 * AGENTS/homepage-20261128/ref2/v3/src/lib/nav-memory.ts）：
 *  1) 浏览器后退 —— 列表的搜索词/筛选都在 URL 里（?q=&status=），原生后退即可原样还原；
 *  2) 页面里的「返回」—— 记住用户是从哪个列表 URL 点进画师页的，
 *     能 back() 就 back()（由浏览器/列表自己还原滚动位置），否则回到最近一次的列表 URL。
 *
 * 在 v3 四个函数之外多两件事（都是为了让「返回后滚动位置还原」变成确定行为，而不是靠运气）：
 *  · rememberListScroll / consumeListScroll：存「离开列表时的像素位置 + 当时的列表 URL」，
 *    列表页自己按 URL 命中后恢复。SPA 下路由组件是异步 chunk，浏览器原生滚动还原常常发生在
 *    内容还没渲染出来之前（会被夹回 0），所以列表自己恢复才可测。
 *  · lastList() 只认站内绝对路径：该值会被传给 router.push，放行 '//evil.com' 等于开一个
 *    开放重定向（router/index.ts 的 isSafeInternalRedirect 是同一口径）。
 *
 * 存储一律走 utils/storage 的 safeSession*（隐私模式/存储禁用时静默降级，不抛错）。
 */
import { safeSessionGetItem, safeSessionRemoveItem, safeSessionSetItem } from './storage'

const LIST_KEY = 'ig:list'
const LEAVE_KEY = 'ig:leave'
const SCROLL_KEY = 'ig:list-scroll'

/** 全部画师页路径（本批唯一列表页；路由见 router/index.ts） */
export const ARTIST_DIRECTORY_PATH = '/artists'

/** 记住最近一次的列表 URL（含 q/status；刷新恢复与「返回」兜底都用它） */
export function rememberList(url: string): void {
  if (typeof url === 'string' && url) safeSessionSetItem(LIST_KEY, url)
}

/**
 * 最近一次的列表 URL。只认站内绝对路径：凡不是单个 '/' 开头（含 '//host'、'javascript:'、
 * 协议相对）一律丢弃，调用方拿到 null 时退回 ARTIST_DIRECTORY_PATH。
 */
export function lastList(): string | null {
  const v = safeSessionGetItem(LIST_KEY)
  if (!v || !v.startsWith('/') || v.startsWith('//') || v.startsWith('/\\')) return null
  return v
}

/** 从列表点进画师主页时打标记（slug = 画师 subdomain） */
export function rememberLeave(slug: string): void {
  if (typeof slug === 'string' && slug) safeSessionSetItem(LEAVE_KEY, slug)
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
  if (typeof url !== 'string' || !url || !Number.isFinite(y)) return
  safeSessionSetItem(SCROLL_KEY, JSON.stringify({ url, y: Math.max(0, Math.round(y)) }))
}

/** 取走记住的滚动位置（一次性消费）：URL 不匹配或没有记录都返回 null */
export function consumeListScroll(url: string): number | null {
  const raw = safeSessionGetItem(SCROLL_KEY)
  safeSessionRemoveItem(SCROLL_KEY)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as { url?: unknown; y?: unknown }
    if (parsed.url !== url) return null
    const y = Number(parsed.y)
    return Number.isFinite(y) && y >= 0 ? y : null
  } catch {
    return null
  }
}
