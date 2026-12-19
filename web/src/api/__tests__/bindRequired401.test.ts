// api 请求核 401 分流测试（824：TOTP_BIND_REQUIRED 登出 + 旗标带到登录页）
// 覆盖：绑定失效码触发登出并写旗标；已在登录页不写旗标；白名单码不登出；普通 401 登出不写旗标
// 2026-10-12 拆 axios 批：驱动方式由「axios adapter 直接 reject AxiosError」改为「stub 全局 fetch 返回 401 + JSON 错误体」，
// 四条断言语义与覆盖面原样保留（本文件只换驱动管道，不放松任何断言）
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { TOTP_BIND_REQUIRED_NOTICE_KEY } from '../../constants/auth'

const h = vi.hoisted(() => ({
  push: vi.fn(),
  reset: vi.fn(),
  fetch: vi.fn(),
  routeName: 'ArtistDashboard'
}))

// 拦截器内动态 import 的三个模块全部 mock，避免拉起真实 i18n/store/router 依赖链
vi.mock('../../i18n/index.js', () => ({
  i18n: { global: { t: (key: string) => key } }
}))

vi.mock('../../stores/artist.js', () => ({
  // #52-2: 401 通路的清理入口是 resetSession（清态 + 递增 sessionSeq 的桩），不再是 $reset
  useArtistStore: () => ({ resetSession: h.reset })
}))

vi.mock('../../router/index.js', () => ({
  default: {
    currentRoute: {
      get value() {
        return { name: h.routeName }
      }
    },
    push: (...args: unknown[]) => h.push(...args)
  },
  SETUP_ROUTE: { path: '/setup', name: 'SetupWizard' }
}))

import { siteCapabilitiesApi } from '../modules/site-capabilities'
import api, { authApi } from '../index'

/** 构造带业务错误码的 401 响应（与后端 AppError 形状 { code, error } 对齐） */
function make401(code?: string): Response {
  return new Response(code ? JSON.stringify({ code, error: 'raw-server-message' }) : '', {
    status: 401,
    statusText: 'Unauthorized',
    headers: { 'Content-Type': 'application/json' }
  })
}

/** 用 stub 的 fetch 直发 401，驱动请求核的错误分支 */
function fire401(code?: string): Promise<unknown> {
  h.fetch.mockResolvedValue(make401(code))
  return api.get('/probe').catch((err: unknown) => err)
}

beforeEach(() => {
  h.push.mockClear()
  h.reset.mockClear()
  h.fetch.mockReset()
  h.routeName = 'ArtistDashboard'
  localStorage.clear()
  sessionStorage.clear()
  localStorage.setItem('artist_logged_in', '1')
  vi.stubGlobal('fetch', h.fetch)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('api 请求核 401 分流（824）', () => {
  it('TOTP_BIND_REQUIRED（非登录页）：触发登出 + 写旗标 + 跳登录页，错误对象带 code', async () => {
    const err = (await fire401('TOTP_BIND_REQUIRED')) as { code?: string }

    expect(err.code).toBe('TOTP_BIND_REQUIRED')
    expect(h.reset).toHaveBeenCalledTimes(1)
    expect(h.push).toHaveBeenCalledWith({ name: 'ArtistLogin' })
    // #52-2: 本地态清理统一由 store.resetSession 负责（含两个持久标记），请求核只负责委托调用
    expect(sessionStorage.getItem(TOTP_BIND_REQUIRED_NOTICE_KEY)).toBe('1')
  })

  it('TOTP_BIND_REQUIRED（已在登录页）：清理但不写旗标不跳转（调用方就地展示）', async () => {
    h.routeName = 'ArtistLogin'

    await fire401('TOTP_BIND_REQUIRED')

    expect(h.push).not.toHaveBeenCalled()
    expect(sessionStorage.getItem(TOTP_BIND_REQUIRED_NOTICE_KEY)).toBeNull()
    expect(h.reset).toHaveBeenCalledTimes(1)
  })

  it('白名单码（TOTP_NOT_BOUND）：只抛错不登出、不写旗标', async () => {
    const err = (await fire401('TOTP_NOT_BOUND')) as { code?: string }

    expect(err.code).toBe('TOTP_NOT_BOUND')
    expect(h.push).not.toHaveBeenCalled()
    expect(h.reset).not.toHaveBeenCalled()
    expect(sessionStorage.getItem(TOTP_BIND_REQUIRED_NOTICE_KEY)).toBeNull()
    expect(localStorage.getItem('artist_logged_in')).toBe('1')
  })

  it('普通 401（SESSION_EXPIRED）：登出 + 跳登录页，但不写绑定失效旗标', async () => {
    const err = (await fire401('SESSION_EXPIRED')) as { code?: string }

    expect(err.code).toBe('SESSION_EXPIRED')
    expect(h.push).toHaveBeenCalledWith({ name: 'ArtistLogin' })
    expect(h.reset).toHaveBeenCalledTimes(1)
    expect(sessionStorage.getItem(TOTP_BIND_REQUIRED_NOTICE_KEY)).toBeNull()
  })
})

describe('logout confirmation', () => {
  it('accepts a revoked session on retry without triggering the global 401 redirect', async () => {
    h.fetch.mockResolvedValue(make401('TOKEN_REVOKED'))
    await expect(authApi.logout()).resolves.toBeUndefined()
    expect(h.push).not.toHaveBeenCalled()
    expect(h.reset).not.toHaveBeenCalled()
  })

  it('treats a banned/disabled account as confirmed logout', async () => {
    // 封禁/停用/删号/待绑 TOTP 的 401 下会话已不可用于任何受保护接口；
    // 继续抛错只会把用户永久锁在「无法确认退出」屏，按已登出处理不损失安全性。
    h.fetch.mockResolvedValue(make401('ARTIST_BANNED'))
    await expect(authApi.logout()).resolves.toBeUndefined()
    expect(h.push).not.toHaveBeenCalled()
    expect(h.reset).not.toHaveBeenCalled()
  })

  it('rejects an unexpected successful response such as a proxy HTML page', async () => {
    h.fetch.mockResolvedValue(new Response('<html>Unavailable</html>'))
    await expect(authApi.logout()).rejects.toThrow('Unexpected logout response')
  })
})

it('公开页本人探测带 cookie，401 交给发起方处理，默认后台核验仍按原规则跳转', async () => {
  h.fetch.mockResolvedValueOnce(make401('SESSION_EXPIRED')).mockResolvedValueOnce(make401('SESSION_EXPIRED'))
  await expect(authApi.me(false)).rejects.toMatchObject({ status: 401 })
  expect(h.fetch).toHaveBeenCalledWith('/api/auth/me', expect.objectContaining({ method: 'GET', credentials: 'include' }))
  expect(h.reset).not.toHaveBeenCalled()
  expect(h.push).not.toHaveBeenCalled()
  await expect(authApi.me()).rejects.toMatchObject({ status: 401 })
  expect(h.push).toHaveBeenCalledWith({ name: 'ArtistLogin' })
})

it('能力读写请求使用各自的公开与管理接口，PUT 只含布尔开关', async () => {
  h.fetch.mockImplementation(async () => new Response(JSON.stringify({ directoryEnabled: false }), {
    headers: { 'Content-Type': 'application/json' }
  }))
  await expect(siteCapabilitiesApi.public()).resolves.toEqual({ directoryEnabled: false })
  await siteCapabilitiesApi.get()
  await siteCapabilitiesApi.update(false)
  expect(h.fetch).toHaveBeenNthCalledWith(1, '/api/public/capabilities', expect.objectContaining({ method: 'GET' }))
  expect(h.fetch).toHaveBeenNthCalledWith(2, '/api/admin/site-capabilities', expect.objectContaining({ method: 'GET' }))
  expect(h.fetch).toHaveBeenNthCalledWith(3, '/api/admin/site-capabilities', expect.objectContaining({
    method: 'PUT', body: JSON.stringify({ directoryEnabled: false })
  }))
})
