/** 买家本地查单记录。失效后只保留单号和时间，供买家核对和移除。 */
export const SAVED_LINKS_KEY = 'huiyue_track_links'
/** WEB-13: 30 天未使用自动清除（TTL），防止明文令牌永久驻留 localStorage */
export const TRACK_LINK_TTL_MS = 30 * 24 * 60 * 60 * 1000
const MAX_SAVED_LINKS = 20

export interface SavedLink {
  orderNo: string
  token: string
  savedAt: number
  /** WEB-13: 最后使用时间（TTL 判定基准；兼容旧数据回退到 savedAt） */
  lastUsedAt?: number
  invalid: boolean
}

/** 从粘贴文本解析出 { orderNo, token }（支持完整链接或纯 URL 片段） */
export function parseTrackLink(text: string, origin = window.location.origin): { orderNo: string; token: string } | null {
  const raw = (text || '').trim()
  if (!raw) return null
  let url: URL
  try {
    url = new URL(raw, origin)
  } catch {
    return null
  }
  const no = url.searchParams.get('no')
  const tok = url.searchParams.get('token')
  if (!no || !tok) return null
  return { orderNo: no, token: tok }
}

export function persistStoredTrackLinks(links: SavedLink[]): void {
  try {
    localStorage.setItem(SAVED_LINKS_KEY, JSON.stringify(links.slice(0, MAX_SAVED_LINKS)))
  } catch {
    // localStorage 不可用时静默降级（本次会话仍可查询）
  }
}

export function loadStoredTrackLinks(now = Date.now()): SavedLink[] {
  try {
    const raw = localStorage.getItem(SAVED_LINKS_KEY)
    const all: SavedLink[] = raw ? JSON.parse(raw) : []
    const fresh = all.filter(item => now - (item.lastUsedAt ?? item.savedAt) < TRACK_LINK_TTL_MS)
    if (fresh.length !== all.length) persistStoredTrackLinks(fresh)
    return fresh
  } catch {
    return []
  }
}

export function upsertStoredTrackLink(links: SavedLink[], orderNo: string, token: string, now = Date.now()): SavedLink[] {
  const next = links.filter(item => item.orderNo !== orderNo)
  next.unshift({ orderNo, token, savedAt: now, lastUsedAt: now, invalid: false })
  const recent = next.slice(0, MAX_SAVED_LINKS)
  persistStoredTrackLinks(recent)
  return recent
}

export function markStoredTrackLinkInvalid(links: SavedLink[], orderNo: string, token: string): SavedLink[] {
  // 同一单可能已重新签发链接。粘贴旧链接失败不能作废已保存的新链接。
  const current = links.find(item => item.orderNo === orderNo && item.token === token)
  if (!current) return links
  const next = links.map(item => item === current ? { ...item, token: '', invalid: true } : item)
  persistStoredTrackLinks(next)
  return next
}

export function removeStoredTrackLink(links: SavedLink[], orderNo: string): SavedLink[] {
  const next = links.filter(item => item.orderNo !== orderNo)
  persistStoredTrackLinks(next)
  return next
}

/** F0313: 对象型引用取 url，字符串型取自身；url 为空返回空串 */
export function resolveTrackRefSrc(r: string | { url?: string }): string {
  return typeof r === 'string' ? r : (r?.url || '')
}

/** 北京时间格式化（后端存 UTC，需显式指定 timeZone=Asia/Shanghai） */
export function formatBeijingTime(str: string): string {
  if (!str) return ''
  const raw = str.trim()
  const hasExplicitTz = /(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(raw)
  const normalized = hasExplicitTz
    ? (raw.includes('T') ? raw : raw.replace(' ', 'T'))
    : (raw.includes('T') ? raw + 'Z' : raw.replace(' ', 'T') + 'Z')
  const date = new Date(normalized)
  if (isNaN(date.getTime())) return str
  return date.toLocaleString(undefined, {
    timeZone: 'Asia/Shanghai',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit'
  })
}
