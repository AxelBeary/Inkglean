// B5 路由：/artists 归属客户端公开区（不挂守卫），三层路由到此为止
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

vi.mock('../../stores/artist.js', () => ({
  useArtistStore: () => ({ loggedIn: false, isAdmin: false })
}))
vi.mock('../../stores/theme.js', () => ({
  useThemeStore: () => ({ enterArtistScope: vi.fn(), leaveArtistScope: vi.fn() })
}))
vi.mock('../../i18n/index.js', () => ({
  default: { global: { t: (key: string) => key } }
}))

import router from '../index'

const setupOk = (): Promise<{ ok: boolean; json: () => Promise<{ initialized: boolean; tokenRequired: boolean }> }> =>
  Promise.resolve({ ok: true, json: () => Promise.resolve({ initialized: true, tokenRequired: false }) })

describe('/artists（全部画师）', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.stubGlobal('fetch', vi.fn(setupOk))
    window.localStorage.setItem('setup_initialized', '1')
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    window.localStorage.removeItem('setup_initialized')
  })

  it('解析为 ArtistDirectory，且不是嵌套后台路由（matched 只有一层）', async () => {
    await router.push('/artists')
    await router.isReady()
    expect(router.currentRoute.value.name).toBe('ArtistDirectory')
    expect(router.currentRoute.value.matched.length).toBe(1)
  }, 20000)

  it('不需要登录/管理员权限（公开页）', async () => {
    await router.push('/artists')
    const meta = router.currentRoute.value.meta
    expect(meta.requiresAuth).toBeFalsy()
    expect(meta.requiresAdmin).toBeFalsy()
  })

  it('?q= 与 ?status= 原样进 route.query（可刷新、可分享）', async () => {
    await router.push('/artists?q=%E5%A2%A8&status=open')
    const q = router.currentRoute.value.query
    expect(q.q).toBe('墨')
    expect(q.status).toBe('open')
  })

  it('画师主页仍解析为 ClientHome（三级路由到此为止，不存在 /artist/:sub/x 之外的更深层目录）', async () => {
    await router.push('/artist/mobai')
    expect(router.currentRoute.value.name).toBe('ClientHome')
  })
})
