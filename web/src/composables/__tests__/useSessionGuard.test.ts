// useSessionGuard 服务端会话校验回归（REQ-037 批2 A4 + B6）
// F0247: 服务端下修 isAdmin 后必须把用户踢出管理页——只改 store 不重定向时，
//        陈旧管理员标志可停留后台直到下一次手动导航。
// F0248: 非鉴权错误（网络/5xx）不再被无痕吞掉——不登出，但必须留痕。
// 路由/请求/store 全部 mock，直接调 composable，不依赖真实 vue-router 上下文。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const h = vi.hoisted(() => ({
  getMe: vi.fn(),
  resetSession: vi.fn(),
  setAdminFlag: vi.fn(),
  push: vi.fn(),
  warn: vi.fn(),
  // currentRoute 形状由各用例覆写（meta.requiresAdmin / name 两个字段足够）
  currentRoute: { value: { name: 'AdminDashboard', meta: { requiresAdmin: true } } as { name?: string; meta: { requiresAdmin?: boolean } } },
  store: {} as {
    isAdmin: boolean
    loggedIn: boolean
    profile: { id: number; subdomain: string } | null
    sessionRevision: number
    sessionVerified: boolean
    setAdminFlag: ReturnType<typeof vi.fn>
    resetSession: ReturnType<typeof vi.fn>
    applySession: ReturnType<typeof vi.fn>
    finishSessionVerification: ReturnType<typeof vi.fn>
  }
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: h.push, currentRoute: h.currentRoute })
}))

vi.mock('../../stores/artist.js', () => ({
  useArtistStore: () => h.store
}))

vi.mock('../../api/index.js', () => ({
  authApi: { me: h.getMe }
}))

vi.mock('element-plus', () => ({
  ElMessage: { warning: vi.fn() }
}))

// composable 经默认导出读 i18n.global.t（与 router/index.ts 同款）；api 拦截器也会动态 import 该模块
vi.mock('../../i18n/index.js', () => ({
  default: { global: { t: (key: string) => key } },
  i18n: { global: { t: (key: string) => key } },
  setLocale: vi.fn()
}))

import { ElMessage } from 'element-plus'
import { TOTP_BIND_REQUIRED_NOTICE_KEY } from '../../constants/auth'
import { useSessionGuard } from '../useSessionGuard'

const guard = useSessionGuard

beforeEach(() => {
  sessionStorage.removeItem(TOTP_BIND_REQUIRED_NOTICE_KEY)
  h.store.isAdmin = true
  h.store.loggedIn = true
  h.store.profile = { id: 1, subdomain: 'alice' }
  h.store.sessionVerified = false
  h.store.setAdminFlag = h.setAdminFlag
  h.store.resetSession = h.resetSession
  h.store.applySession = vi.fn((profile: { id: number; subdomain: string } | null, isAdmin: boolean) => {
    h.store.profile = profile
    h.store.isAdmin = isAdmin
    h.store.loggedIn = true
    h.store.sessionVerified = true
    h.store.sessionRevision++
  })
  h.store.finishSessionVerification = vi.fn(() => { h.store.sessionVerified = true })
  h.getMe.mockReset()
  h.resetSession.mockReset()
  h.setAdminFlag.mockReset().mockImplementation((value: boolean) => { h.store.isAdmin = value })
  h.push.mockReset()
  h.warn.mockReset()
  vi.mocked(ElMessage.warning).mockReset()
  h.currentRoute.value = { name: 'AdminDashboard', meta: { requiresAdmin: true } }
  h.store.sessionRevision = 0
  h.warn = vi.spyOn(console, 'warn').mockImplementation(() => {}) as unknown as typeof h.warn
})

afterEach(() => {
  sessionStorage.removeItem(TOTP_BIND_REQUIRED_NOTICE_KEY)
  vi.restoreAllMocks()
})

it('跨标签登录已发生但事件仍在排队时旧核验 401 不得登出', async () => {
  h.getMe.mockRejectedValue({ status: 401 })
  const pending = guard().validateSession()
  try {
    localStorage.setItem('artist_session_change', 'next')
    expect(await pending).toBe(false)
    expect(h.resetSession).not.toHaveBeenCalled()
    expect(h.push).not.toHaveBeenCalled()
  } finally {
    localStorage.removeItem('artist_session_change')
  }
})

describe('validateSession 成功路径（isAdmin 对账）', () => {
  it('服务端与 store 一致 → 不动 store 不重定向', async () => {
    h.getMe.mockResolvedValue({ id: 1, name: 'Alice', subdomain: 'alice', qq_number: '', isAdmin: true })
    const { validateSession } = guard()
    await validateSession()
    expect(h.setAdminFlag).not.toHaveBeenCalled()
    expect(h.push).not.toHaveBeenCalled()
  })

  it('上修（false→true）→ 只修标记，不重定向不打扰', async () => {
    h.getMe.mockResolvedValue({ id: 1, name: 'Alice', subdomain: 'alice', qq_number: '', isAdmin: true })
    h.currentRoute.value = { name: 'ArtistDashboard', meta: {} }
    const { validateSession } = guard()
    h.store.isAdmin = false
    await validateSession()
    expect(h.setAdminFlag).toHaveBeenCalledWith(true)
    expect(h.push).not.toHaveBeenCalled()
    expect(ElMessage.warning).not.toHaveBeenCalled()
  })

  it('F0247: 下修且停留在管理页 → 修正标记 + 提示 + 踢回画师首页', async () => {
    h.getMe.mockResolvedValue({ id: 1, name: 'Alice', subdomain: 'alice', qq_number: '', isAdmin: false })
    h.currentRoute.value = { name: 'AdminDashboard', meta: { requiresAdmin: true } }
    const { validateSession } = guard()
    await validateSession()
    expect(h.setAdminFlag).toHaveBeenCalledWith(false)
    expect(h.store.isAdmin).toBe(false)
    expect(ElMessage.warning).toHaveBeenCalledWith('router.insufficientPermission')
    expect(h.push).toHaveBeenCalledWith({ name: 'ArtistDashboard' })
  })

  it('F0247: 下修但在画师页 → 只修标记不重定向（画师页本就有权停留）', async () => {
    h.getMe.mockResolvedValue({ id: 1, name: 'Alice', subdomain: 'alice', qq_number: '', isAdmin: false })
    h.currentRoute.value = { name: 'ArtistDashboard', meta: {} }
    const { validateSession } = guard()
    await validateSession()
    expect(h.setAdminFlag).toHaveBeenCalledWith(false)
    expect(h.push).not.toHaveBeenCalled()
    expect(ElMessage.warning).not.toHaveBeenCalled()
  })
})

describe('validateSession 失败路径', () => {
  it('当前会话的绑定失效 401 仍将提示带到登录页', async () => {
    h.getMe.mockRejectedValue({ status: 401, code: 'TOTP_BIND_REQUIRED' })
    await guard().validateSession()
    expect(h.getMe).toHaveBeenCalledWith(false)
    expect(sessionStorage.getItem(TOTP_BIND_REQUIRED_NOTICE_KEY)).toBe('1')
    expect(h.resetSession).toHaveBeenCalledTimes(1)
    expect(h.push).toHaveBeenCalledWith({ name: 'ArtistLogin' })
  })

  it.each([401, 403])('切换账号后旧 guard 的 %i 不清会话、不提示或跳转', async status => {
    let reject!: (error: unknown) => void
    h.getMe.mockReturnValueOnce(new Promise((_, fail) => { reject = fail }))
    const pending = guard().validateSession()
    ;(h.store.applySession as (profile: { id: number; subdomain: string }, isAdmin: boolean) => void)(
      { id: 2, subdomain: 'bob' }, false
    )
    reject({ status, code: 'TOTP_BIND_REQUIRED' })
    await pending
    expect(h.getMe).toHaveBeenCalledWith(false)
    expect(h.resetSession).not.toHaveBeenCalled()
    expect(h.push).not.toHaveBeenCalled()
    expect(sessionStorage.getItem(TOTP_BIND_REQUIRED_NOTICE_KEY)).toBeNull()
    expect(h.store.profile?.id).toBe(2)
  })

  it('401 → 登出并跳登录页', async () => {
    h.getMe.mockRejectedValue({ status: 401 })
    h.currentRoute.value = { name: 'AdminDashboard', meta: { requiresAdmin: true } }
    const { validateSession } = guard()
    await validateSession()
    expect(h.resetSession).toHaveBeenCalledTimes(1)
    expect(h.push).toHaveBeenCalledWith({ name: 'ArtistLogin' })
  })

  it('403 → 登出并跳登录页', async () => {
    h.getMe.mockRejectedValue({ status: 403 })
    const { validateSession } = guard()
    await validateSession()
    expect(h.resetSession).toHaveBeenCalledTimes(1)
    expect(h.push).toHaveBeenCalledWith({ name: 'ArtistLogin' })
  })

  it('已在登录页的 401 → 登出但不重复 push', async () => {
    h.getMe.mockRejectedValue({ status: 401 })
    h.currentRoute.value = { name: 'ArtistLogin', meta: {} }
    const { validateSession } = guard()
    await validateSession()
    expect(h.resetSession).toHaveBeenCalledTimes(1)
    expect(h.push).not.toHaveBeenCalled()
  })

  it('F0248: 非鉴权错误（网络/5xx）→ 不登出不重定向，但留痕不再静默', async () => {
    h.getMe.mockRejectedValue(new Error('network down'))
    const { validateSession } = guard()
    await validateSession()
    expect(h.resetSession).not.toHaveBeenCalled()
    expect(h.push).not.toHaveBeenCalled()
    expect(h.warn).toHaveBeenCalled()
    const msg = String(h.warn.mock.calls[0]?.[0] ?? '')
    expect(msg).toContain('[useSessionGuard]')
  })

  it('服务端身份改变时先替换画像并清除旧会话上下文，再完成校验', async () => {
    h.getMe.mockResolvedValue({ id: 2, name: 'Bob', subdomain: 'bob', qq_number: '2', isAdmin: false })
    const { validateSession } = guard()
    await validateSession()

    expect(h.store.applySession).toHaveBeenCalledWith(
      { id: 2, name: 'Bob', subdomain: 'bob', qqNumber: '2' }, false, false
    )
    expect(h.store.profile).toEqual({ id: 2, name: 'Bob', subdomain: 'bob', qqNumber: '2' })
    expect(h.store.finishSessionVerification).toHaveBeenCalledTimes(1)
  })

})

describe('validateSession 跨账号核验', () => {
  it('管理员换成普通画师且仍在管理页 → 保留降权提示、标记为普通并回工作台', async () => {
    h.store.isAdmin = true
    h.store.profile = { id: 1, subdomain: 'alice' }
    h.currentRoute.value = { name: 'AdminDashboard', meta: { requiresAdmin: true } }
    h.getMe.mockResolvedValue({ id: 2, name: 'Bob', subdomain: 'bob', qq_number: '2', isAdmin: false })

    const { validateSession } = guard()
    await validateSession()

    expect(h.store.applySession).toHaveBeenCalledWith(
      { id: 2, name: 'Bob', subdomain: 'bob', qqNumber: '2' }, false, false
    )
    expect(h.store.isAdmin).toBe(false)
    expect(ElMessage.warning).toHaveBeenCalledWith('router.insufficientPermission')
    expect(h.push).toHaveBeenCalledWith({ name: 'ArtistDashboard' })
  })

  it('管理员换成管理员账号 → 切换画像但不误踢出管理页', async () => {
    h.store.isAdmin = true
    h.store.profile = { id: 1, subdomain: 'alice' }
    h.currentRoute.value = { name: 'AdminDashboard', meta: { requiresAdmin: true } }
    h.getMe.mockResolvedValue({ id: 2, name: 'Bob', subdomain: 'bob', qq_number: '2', isAdmin: true })

    const { validateSession } = guard()
    await validateSession()

    expect(h.store.profile).toEqual({ id: 2, name: 'Bob', subdomain: 'bob', qqNumber: '2' })
    expect(h.store.isAdmin).toBe(true)
    expect(ElMessage.warning).not.toHaveBeenCalled()
    expect(h.push).not.toHaveBeenCalled()
  })

  it('普通画师换账号并停留画师页 → 更新画像且不跳转', async () => {
    h.store.isAdmin = false
    h.store.profile = { id: 1, subdomain: 'alice' }
    h.currentRoute.value = { name: 'ArtistDashboard', meta: {} }
    h.getMe.mockResolvedValue({ id: 2, name: 'Bob', subdomain: 'bob', qq_number: '2', isAdmin: false })

    const { validateSession } = guard()
    await validateSession()

    expect(h.store.profile).toEqual({ id: 2, name: 'Bob', subdomain: 'bob', qqNumber: '2' })
    expect(h.push).not.toHaveBeenCalled()
    expect(ElMessage.warning).not.toHaveBeenCalled()
  })

  it('旧 guard 晚到时丢弃响应，不覆盖刚登录的新账号', async () => {
    let finish!: (value: unknown) => void
    h.getMe.mockReturnValue(new Promise(resolve => { finish = resolve }))
    const { validateSession } = guard()
    const pending = validateSession()
    ;(h.store.applySession as (profile: { id: number; subdomain: string }, isAdmin: boolean) => void)(
      { id: 2, subdomain: 'bob' }, false
    )
    h.store.applySession.mockClear()
    finish({ id: 1, name: 'Alice', subdomain: 'alice', qq_number: '1', isAdmin: true })
    await pending

    expect(h.store.profile).toEqual({ id: 2, subdomain: 'bob' })
    expect(h.store.applySession).not.toHaveBeenCalled()
    expect(h.store.finishSessionVerification).not.toHaveBeenCalled()
  })
})
