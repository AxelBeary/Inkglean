// B6: /for-artists 路由登记契约
// 锁三条：路径→组件名解析正确；meta.titleKey 存在（浏览器标签页不是裸 key）；不挂 requiresAuth
// （这是公开的产品介绍页，画师登录前就该看得到）。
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

const setupStatusMock = (): Promise<{ ok: boolean; json: () => Promise<{ initialized: boolean; tokenRequired: boolean }> }> => Promise.resolve({
  ok: true,
  json: () => Promise.resolve({ initialized: true, tokenRequired: false })
})

describe('/for-artists 路由（B6）', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.stubGlobal('fetch', vi.fn(setupStatusMock))
    window.localStorage.setItem('setup_initialized', '1')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    window.localStorage.removeItem('setup_initialized')
  })

  it('解析为 ForArtists，且是单层（不挂任何布局父路由）', async () => {
    await router.push('/for-artists')
    await router.isReady()
    expect(router.currentRoute.value.name).toBe('ForArtists')
    expect(router.currentRoute.value.matched.length).toBe(1)
  })

  it('带 titleKey（标签页标题走 i18n，不在组件里写死）', async () => {
    await router.push('/for-artists')
    expect(router.currentRoute.value.meta.titleKey).toBe('pageTitle.forArtists')
  })

  it('公开页：不要求登录，未登录也能停在原地（不被踢去 /login）', async () => {
    await router.push('/for-artists')
    expect(router.currentRoute.value.name).toBe('ForArtists')
    expect(router.currentRoute.value.meta.requiresAuth).toBeUndefined()
    expect(router.currentRoute.value.meta.requiresAdmin).toBeUndefined()
  })
})
