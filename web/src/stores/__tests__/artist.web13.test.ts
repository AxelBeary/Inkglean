import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  SAVED_LINKS_KEY, type SavedLink, loadStoredTrackLinks, persistStoredTrackLinks,
  markStoredTrackLinkInvalid, removeStoredTrackLink
} from '../../utils/trackLinkHelper'

describe('WEB-13 客户查单令牌 TTL 过滤', () => {
  beforeEach(() => { window.localStorage.clear() })
  afterEach(() => { window.localStorage.clear() })

  it('30 天内使用的条目保留', () => {
    const now = Date.now()
    const links: SavedLink[] = [
      { orderNo: 'ORD001', token: 'tok1', savedAt: now - 10 * 24 * 3600_000, lastUsedAt: now - 5 * 24 * 3600_000, invalid: false }
    ]
    window.localStorage.setItem(SAVED_LINKS_KEY, JSON.stringify(links))
    const result = loadStoredTrackLinks()
    expect(result).toHaveLength(1)
    expect(result[0].orderNo).toBe('ORD001')
  })

  it('超过 30 天未使用的条目自动清除（lastUsedAt 判定）', () => {
    const now = Date.now()
    const links: SavedLink[] = [
      { orderNo: 'ORD001', token: 'tok1', savedAt: now - 40 * 24 * 3600_000, lastUsedAt: now - 35 * 24 * 3600_000, invalid: false },
      { orderNo: 'ORD002', token: 'tok2', savedAt: now - 10 * 24 * 3600_000, lastUsedAt: now - 2 * 24 * 3600_000, invalid: false }
    ]
    window.localStorage.setItem(SAVED_LINKS_KEY, JSON.stringify(links))
    const result = loadStoredTrackLinks()
    expect(result).toHaveLength(1)
    expect(result[0].orderNo).toBe('ORD002')
  })

  it('旧数据无 lastUsedAt 时回退到 savedAt 判定 TTL', () => {
    const now = Date.now()
    const links: SavedLink[] = [
      { orderNo: 'ORD001', token: 'tok1', savedAt: now - 35 * 24 * 3600_000, invalid: false },
      { orderNo: 'ORD002', token: 'tok2', savedAt: now - 5 * 24 * 3600_000, invalid: false }
    ]
    window.localStorage.setItem(SAVED_LINKS_KEY, JSON.stringify(links))
    const result = loadStoredTrackLinks()
    expect(result).toHaveLength(1)
    expect(result[0].orderNo).toBe('ORD002')
  })

  it('手动删除单条：removeSavedLink 过滤后持久化', () => {
    const now = Date.now()
    const links: SavedLink[] = [
      { orderNo: 'ORD001', token: 'tok1', savedAt: now, lastUsedAt: now, invalid: false },
      { orderNo: 'ORD002', token: 'tok2', savedAt: now, lastUsedAt: now, invalid: false }
    ]
    removeStoredTrackLink(links, 'ORD001')
    const afterRemove = loadStoredTrackLinks()
    expect(afterRemove).toHaveLength(1)
    expect(afterRemove[0].orderNo).toBe('ORD002')
  })

  it('清空全部：clearAllSavedLinks 置空数组并持久化', () => {
    const now = Date.now()
    const links: SavedLink[] = [
      { orderNo: 'ORD001', token: 'tok1', savedAt: now, lastUsedAt: now, invalid: false }
    ]
    expect(links).toHaveLength(1)

    persistStoredTrackLinks(links)
    persistStoredTrackLinks([])
    const afterClear = loadStoredTrackLinks()
    expect(afterClear).toHaveLength(0)
  })

  it('过期链接不影响新链接，失效记录保留单号并清除旧凭据', () => {
    const now = Date.now()
    const links: SavedLink[] = [
      { orderNo: 'ORD001', token: 'tok1', savedAt: now, lastUsedAt: now, invalid: false },
      { orderNo: 'ORD002', token: 'tok2', savedAt: now, lastUsedAt: now, invalid: false }
    ]
    expect(markStoredTrackLinkInvalid(links, 'ORD001', 'obsolete')).toEqual(links)
    markStoredTrackLinkInvalid(links, 'ORD001', links[0].token)
    const afterFail = loadStoredTrackLinks()
    expect(afterFail).toHaveLength(2)
    expect(afterFail[0]).toMatchObject({ orderNo: 'ORD001', invalid: true, token: '' })
    expect(afterFail[1]).toEqual(links[1])
  })
})

describe('画师退出与买家查单历史隔离', () => {
  beforeEach(() => { window.localStorage.clear() })
  afterEach(() => { window.localStorage.clear() })

  it('logout 时保留买家查单记录', async () => {
    // 预置 track_links
    const now = Date.now()
    window.localStorage.setItem(SAVED_LINKS_KEY, JSON.stringify([
      { orderNo: 'ORD001', token: 'secret-token', savedAt: now, lastUsedAt: now, invalid: false }
    ]))
    expect(window.localStorage.getItem(SAVED_LINKS_KEY)).not.toBeNull()

    // 动态 import store（避免 module-level sessionSeq 跨测试污染）
    const { setActivePinia, createPinia } = await import('pinia')
    setActivePinia(createPinia())

    vi.doMock('../../api/index.js', () => ({
      authApi: { verify: vi.fn(), logout: vi.fn().mockResolvedValue(undefined) },
      artistApi: { getProfile: vi.fn(), getStats: vi.fn() }
    }))
    const { useArtistStore } = await import('../artist')
    const store = useArtistStore()

    // 模拟已登录状态
    store.loggedIn = true
    window.localStorage.setItem('artist_logged_in', '1')

    await store.logout()

    expect(store.loggedIn).toBe(false)
    expect(loadStoredTrackLinks().map(item => item.orderNo)).toEqual(['ORD001'])
  })
})
