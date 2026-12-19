import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useArtistStore } from '../../../stores/artist'
import { TOTP_BIND_REQUIRED_NOTICE_KEY } from '../../../constants/auth'
import { artistApi } from '../artist'
import { pauseArtistRequests } from '../session-ownership'
import { calendarFeedApi } from '../calendar-feed'

const push = vi.hoisted(() => vi.fn())
vi.mock('../../../router/index', () => ({
  default: { currentRoute: { value: { name: 'ArtistOrders' } }, push }
}))
vi.mock('../../../i18n/index', () => ({ i18n: { global: { t: (key: string) => key } } }))

const alice = { id: 1, name: 'Alice', subdomain: 'alice', qqNumber: '' }
const bob = { id: 2, name: 'Bob', subdomain: 'bob', qqNumber: '' }
const unauthorized = () => new Response(JSON.stringify({ code: 'TOTP_BIND_REQUIRED' }), { status: 401 })

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  push.mockClear()
  setActivePinia(createPinia())
  useArtistStore().applySession(alice, false)
})
afterEach(() => vi.unstubAllGlobals())

it.each([
  ['stats', () => artistApi.getStats()],
  ['messages', () => artistApi.getMessages()],
  ['orders', () => artistApi.getOrders(undefined)],
  ['announcement', () => artistApi.getAnnouncement()],
  ['prefs', () => artistApi.getDashboardPrefs()],
  ['write', () => artistApi.updateRules('draft')],
  ['calendar', () => calendarFeedApi.rotate()]
] as const)('换号前的 %s 迟到 401 保留原错误，不清新会话', async (_, send) => {
  let release!: (value: Response) => void
  const fetch = vi.fn().mockReturnValueOnce(new Promise(resolve => { release = resolve }))
  vi.stubGlobal('fetch', fetch)
  const pending = send()
  expect(fetch).toHaveBeenCalledTimes(1)
  const store = useArtistStore()
  store.applySession(bob, true, false)
  release(unauthorized())
  await expect(pending).rejects.toMatchObject({ status: 401, code: 'TOTP_BIND_REQUIRED' })
  expect(store.profile).toEqual(bob)
  expect(store.sessionVerified).toBe(true)
  expect(localStorage.getItem('artist_logged_in')).toBe('1')
  expect(localStorage.getItem('artist_is_admin')).toBe('1')
  expect(sessionStorage.getItem(TOTP_BIND_REQUIRED_NOTICE_KEY)).toBeNull()
  expect(push).not.toHaveBeenCalled()
})

it('同号复核前发出的旧 401 失效，复核后的当前 stats 401 仍登出', async () => {
  const store = useArtistStore()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(unauthorized()).mockResolvedValueOnce(unauthorized()))
  const old = artistApi.getStats()
  store.beginSessionVerification()
  store.finishSessionVerification()
  await expect(old).rejects.toMatchObject({ status: 401 })
  expect(store.loggedIn).toBe(true)
  expect(push).not.toHaveBeenCalled()
  await expect(artistApi.getStats()).rejects.toMatchObject({ status: 401 })
  expect(store.loggedIn).toBe(false)
  expect(push).toHaveBeenCalledExactlyOnceWith({ name: 'ArtistLogin' })
})

it('跨标签登录信号已写入，storage 事件尚未派发时旧 401 不清共享标记', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(unauthorized()))
  const pending = artistApi.getStats()
  localStorage.setItem('artist_session_change', 'next')
  await expect(pending).rejects.toMatchObject({ status: 401 })
  expect(localStorage.getItem('artist_logged_in')).toBe('1')
  expect(push).not.toHaveBeenCalled()
})

it('正常登录即使登录布尔值未变也更新跨标签信号，旧请求不能清理新账号', async () => {
  const store = useArtistStore()
  const before = localStorage.getItem('artist_session_change')
  let release!: (value: Response) => void
  const fetch = vi.fn().mockReturnValueOnce(new Promise(resolve => { release = resolve }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ artist: bob, isAdmin: false })))
  vi.stubGlobal('fetch', fetch)
  const old = artistApi.getStats()
  await store.login('', '')
  expect(fetch.mock.calls.map(args => args[0])).toEqual(['/api/artist/stats', '/api/auth/verify'])
  expect(localStorage.getItem('artist_session_change')).not.toBe(before)
  release(unauthorized())
  await expect(old).rejects.toMatchObject({ status: 401 })
  expect(store.profile).toEqual(bob)
  expect(push).not.toHaveBeenCalled()
})

it('暂存期间所有写方法等待同号核验，换号或离开取消', async () => {
  const fetch = vi.fn().mockImplementation(() => Promise.resolve(new Response('{}')))
  vi.stubGlobal('fetch', fetch)
  const resume = pauseArtistRequests()
  const writes = [
    artistApi.updateProfile({}), artistApi.refreshSignatures([]), artistApi.deleteArtwork(1),
    artistApi.updateOrderPreviewSettings(1, {}), calendarFeedApi.rotate()
  ]
  try {
    expect(fetch).not.toHaveBeenCalled()
  } finally {
    resume(true)
  }
  await Promise.all(writes)
  expect(fetch.mock.calls.map(args => args[1].method)).toEqual(['PUT', 'POST', 'DELETE', 'PATCH', 'POST'])
  const leave = pauseArtistRequests()
  const stale = artistApi.updateRules('draft')
  leave(false)
  await expect(stale).rejects.toMatchObject({ name: 'AbortError' })
  expect(fetch).toHaveBeenCalledTimes(5)
})

it('换号后不交付可能触发后续写入的旧资料成功响应', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(alice))))
  const pending = artistApi.getProfile()
  useArtistStore().applySession(bob, false, false)
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
})

it('复核期间离开页面，旧资料随后返回也不能继续触发写入', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(alice))))
  const pending = artistApi.getProfile()
  const leave = pauseArtistRequests()
  leave(false)
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
})

it('同一搜索的跨号全量请求不能复用旧分页任务', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(new Response('{"items":[],"total":201}'))
    .mockResolvedValueOnce(new Response('{"items":[{"id":2}],"total":1}'))
  vi.stubGlobal('fetch', fetch)
  const old = artistApi.getAllOrders()
  useArtistStore().applySession(bob, false, false)
  const fresh = artistApi.getAllOrders()
  await expect(old).rejects.toMatchObject({ name: 'AbortError' })
  await expect(fresh).resolves.toEqual([{ id: 2 }])
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('公开页在 storage 通知派发前收到旧核验 401 不得清新标记', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(unauthorized()))
  const store = useArtistStore()
  const pending = store.probePublicSession(() => true)
  localStorage.setItem('artist_session_change', 'next')
  await pending
  expect(store.loggedIn).toBe(true)
  expect(localStorage.getItem('artist_logged_in')).toBe('1')
})

it('暂存页面的重连读取等待复核，核验用资料可直达，换号后丢弃旧读取', async () => {
  const fetch = vi.fn().mockImplementation(() => Promise.resolve(new Response('{}')))
  vi.stubGlobal('fetch', fetch)
  const resume = pauseArtistRequests()
  const oldRead = artistApi.getStats()
  try {
    await artistApi.getProfile(false)
    expect(fetch.mock.calls.map(args => args[0])).toEqual(['/api/artist/profile'])
  } finally {
    resume(false)
  }
  await expect(oldRead).rejects.toMatchObject({ name: 'AbortError' })
  expect(fetch).toHaveBeenCalledTimes(1)
  const same = pauseArtistRequests()
  const currentRead = artistApi.getStats()
  same(true)
  await currentRead
  expect(fetch.mock.calls[1][0]).toBe('/api/artist/stats')
})

it('旧资料迟到 401 经真实 HTTP 核后不得登出 B、写绑定提示或跳登录', async () => {
  const store = useArtistStore()
  let release!: (value: Response) => void
  const fetch = vi.fn().mockReturnValueOnce(new Promise(resolve => { release = resolve }))
    .mockResolvedValueOnce(new Response(JSON.stringify(bob)))
  vi.stubGlobal('fetch', fetch)
  const pending = store.fetchProfile()
  expect(fetch.mock.calls[0][0]).toBe('/api/artist/profile')
  store.applySession(bob, false)
  await store.fetchProfile()
  release(unauthorized())
  await expect(pending).rejects.toMatchObject({ status: 401 })
  expect(store.profile).toEqual(bob)
  expect(store.loggedIn).toBe(true)
  expect(localStorage.getItem('artist_logged_in')).toBe('1')
  expect(sessionStorage.getItem(TOTP_BIND_REQUIRED_NOTICE_KEY)).toBeNull()
  expect(push).not.toHaveBeenCalled()
})

it('当前资料 401 仍清理登录态、保留绑定提示并跳登录', async () => {
  const store = useArtistStore()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(unauthorized()))
  await expect(store.fetchProfile()).rejects.toMatchObject({ status: 401 })
  expect(store.loggedIn).toBe(false)
  expect(localStorage.getItem('artist_logged_in')).toBeNull()
  expect(sessionStorage.getItem(TOTP_BIND_REQUIRED_NOTICE_KEY)).toBe('1')
  expect(push).toHaveBeenCalledExactlyOnceWith({ name: 'ArtistLogin' })
})

it('冷启动补全资料时发现换号，旧核验不能直接放行新资料', async () => {
  const store = useArtistStore()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(bob))))
  await store.fetchProfile()
  expect(store.sessionVerified).toBe(false)
  expect(store.profile).toEqual(alice)
  expect(store.loggedIn).toBe(true)
})

it('主动登录即使登录标记不变也通知其他标签页，核验回填不重复广播', () => {
  const store = useArtistStore()
  const key = 'artist_session_change'
  localStorage.removeItem(key)
  store.applySession(bob, false)
  expect(localStorage.getItem(key)).toBeTruthy()
  localStorage.removeItem(key)
  store.applySession(alice, false, false)
  expect(localStorage.getItem(key)).toBeNull()
})
