import { ref } from 'vue'
import type { useArtistStore } from '../stores/artist'
import { safeGetItem, safeSetItem } from './storage'

const DEFAULT_ROUTE = '/dashboard'
const paths = new Set([
  DEFAULT_ROUTE, '/orders', '/queue', '/tiers', '/artworks', '/slots',
  '/guestbook', '/stats', '/account', '/settings', '/preferences', '/tools',
  '/tools/food', '/tools/watermark', '/tools/export', '/tools/income', '/tools/puzzle',
  '/tools/schedule', '/tools/clients', '/tools/returning', '/tools/price-calc', '/tools/reply',
  '/tools/note', '/tools/price-card', '/tools/receipt', '/tools/delivery-checklist',
  '/tools/deposit', '/tools/deadline', '/tools/quote', '/tools/image-resize',
  '/tools/demo-order', '/tools/showcase-lab'
])

// 先匹配未经 URL 规范化的路径，避免把外站、点段或未知工具转换成合法返回地址。
function safeRoute(fullPath: string): string {
  const [raw] = fullPath.split('#', 1)
  const index = raw.indexOf('?')
  const path = index < 0 ? raw : raw.slice(0, index)
  const detail = /^\/orders\/[1-9]\d*$/.test(path)
  if (!detail && !paths.has(path)) return DEFAULT_ROUTE
  const query = new URLSearchParams(index < 0 ? '' : raw.slice(index + 1))
  function withQuery(key: string, allowed: string[]) {
    const values = query.getAll(key)
    return values.length === 1 && allowed.includes(values[0]) ? path + '?' + key + '=' + values[0] : path
  }
  if (detail) return withQuery('from', ['orders', 'queue', 'dashboard'])
  if (path === '/settings') return withQuery('tab', ['profile', 'showcase', 'template', 'rules'])
  if (path === '/orders') return withQuery('status', [
    'pending', 'confirmed', 'wip', 'done', 'delivered', 'cancelled', 'active', 'completed'
  ])
  return path
}

export interface QueuePosition {
  view?: string
  tab?: string
  month?: number
  zoom?: '2w' | '1m' | '3m' | '6m' | '1y'
  activeOnly?: boolean
  left?: number
}

interface WorkbenchContext {
  artistId?: number
  route?: string
  resume?: string
  orders?: {
    search: string
    filter: string
    composite: string
    page: number
    size: number
    sort?: { prop: 'priority' | 'created_at'; order: 'ascending' | 'descending' }
  }
  queue?: QueuePosition
  scroll: Map<string, { main: number; windowY: number }>
}

type ArtistStore = ReturnType<typeof useArtistStore>
let store: ArtistStore | undefined
let context: WorkbenchContext = { scroll: new Map() }
const generation = ref(0)

function resetContext() {
  // 替换整个对象。旧组件的卸载钩子及在途请求再也拿不到新会话的写入目标。
  context = { scroll: new Map() }
  generation.value++
}

// 布局卸载后仍需监听公开页的退出及失效。刷新首载允许 profile 从空补齐。
export function bindWorkbenchSession(artist: ArtistStore) {
  if (store !== artist) {
    store = artist
    resetContext()
    context.artistId = artist.profile?.id
    artist.$onAction(({ name, after }) => {
      if (store !== artist || (name !== 'resetSession' && name !== 'applySession')) return
      resetContext()
      after(() => {
        if (store === artist) context.artistId = artist.profile?.id
      })
    }, true)
    artist.$subscribe((_, state) => {
      if (store !== artist) return
      const id = state.loggedIn ? state.profile?.id : undefined
      if (context.artistId !== undefined && id !== context.artistId) resetContext()
      context.artistId = id
    }, { detached: true, flush: 'sync' })
  }
  return generation
}

export function workbenchContext() {
  return context
}

// 只供原有枚举偏好使用。已挂载后台但身份未返回时，不读写无主的旧键。
export function workbenchPreference(name: 'orderlist_filter_memory' | 'queue_view_mode' | 'queue_tl_zoom') {
  const owner = context
  function key() {
    if (owner !== context) return
    if (owner.artistId) return name + ':' + owner.artistId
    if (!store) return name
  }
  return {
    read() {
      const id = key()
      return id ? safeGetItem(id) : null
    },
    write(value: string) {
      const id = key()
      if (id) safeSetItem(id, value)
    }
  }
}

function validArtist(artistId: number) {
  return Number.isSafeInteger(artistId) && artistId > 0 &&
    (!store || (store.loggedIn && store.profile?.id === artistId))
}

export function rememberWorkbenchRoute(fullPath: string, artistId: number): void {
  if (!validArtist(artistId)) return
  if (context.artistId !== undefined && context.artistId !== artistId) resetContext()
  context.artistId = artistId
  context.route = safeRoute(fullPath)
  context.resume = context.route.split('?')[0]
}

export function lastWorkbenchRoute(artistId: number): string {
  return validArtist(artistId) && context.artistId === artistId && context.route
    ? context.route : DEFAULT_ROUTE
}
