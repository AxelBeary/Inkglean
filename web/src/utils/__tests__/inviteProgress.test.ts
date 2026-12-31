// inviteProgress 存储逻辑测试（824：首绑防刷新 + 绑定失效旗标）
// 覆盖：进行中状态存取/坏数据降级/清除；旗标 set/take/clear 消费语义；存储禁用不抛错
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  saveInviteTotpProgress,
  loadInviteTotpProgress,
  clearInviteTotpProgress,
  takeTotpBindRequiredNotice,
  clearTotpBindRequiredNotice
} from '../inviteProgress'
import { INVITE_TOTP_PROGRESS_KEY, TOTP_BIND_REQUIRED_NOTICE_KEY } from '../../constants/auth'

/** 造旗标：生产唯一写入方是 http.ts 拦截器直接 safeSessionSetItem（401 跳登录页前），此处等价直写 */
function setNotice(): void {
  sessionStorage.setItem(TOTP_BIND_REQUIRED_NOTICE_KEY, '1')
}

const originalDescriptor = Object.getOwnPropertyDescriptor(window, 'sessionStorage') as PropertyDescriptor

beforeEach(() => {
  sessionStorage.clear()
})

afterEach(() => {
  vi.useRealTimers()
  Object.defineProperty(window, 'sessionStorage', originalDescriptor)
})

describe('inviteProgress 首绑进行中状态', () => {
  it('刷新读取不续期，页面一直打开时也按时清除', () => {
    vi.useFakeTimers()
    const progress = { qqNumber: '12345678', otpauthUri: 'fixture' }
    saveInviteTotpProgress(progress)
    vi.advanceTimersByTime(14 * 60_000)
    expect(loadInviteTotpProgress()).toEqual(progress)
    vi.advanceTimersByTime(60_000)
    expect(sessionStorage.getItem(INVITE_TOTP_PROGRESS_KEY)).toBeNull()
    expect(loadInviteTotpProgress()).toBeNull()
  })

  it('恢复时删除已过期的记录', () => {
    sessionStorage.setItem(INVITE_TOTP_PROGRESS_KEY, JSON.stringify({
      qqNumber: '12345678', otpauthUri: 'fixture', expiresAt: Date.now() - 1000
    }))
    expect(loadInviteTotpProgress()).toBeNull()
    expect(sessionStorage.getItem(INVITE_TOTP_PROGRESS_KEY)).toBeNull()
  })

  it('save/load 往返：原样读回', () => {
    saveInviteTotpProgress({ qqNumber: '12345678', otpauthUri: 'otpauth://totp/x?secret=AAA' })
    expect(loadInviteTotpProgress()).toEqual({ qqNumber: '12345678', otpauthUri: 'otpauth://totp/x?secret=AAA' })
  })

  it('无数据时返回 null', () => {
    expect(loadInviteTotpProgress()).toBeNull()
  })

  it('坏 JSON 返回 null 不抛错', () => {
    sessionStorage.setItem(INVITE_TOTP_PROGRESS_KEY, '{not-json')
    expect(loadInviteTotpProgress()).toBeNull()
    expect(sessionStorage.getItem(INVITE_TOTP_PROGRESS_KEY)).toBeNull()
  })

  it('非对象/字段缺失/空串一律返回 null（防陈旧坏数据卡死恢复流程）', () => {
    const cases = ['"str"', '123', '{}', '{"qqNumber":"123"}', '{"qqNumber":"","otpauthUri":"u"}', '{"qqNumber":1,"otpauthUri":"u"}']
    for (const raw of cases) {
      sessionStorage.setItem(INVITE_TOTP_PROGRESS_KEY, raw)
      expect(loadInviteTotpProgress()).toBeNull()
    }
  })

  it('clear 清除后读取为 null', () => {
    saveInviteTotpProgress({ qqNumber: '1', otpauthUri: 'u' })
    clearInviteTotpProgress()
    expect(sessionStorage.getItem(INVITE_TOTP_PROGRESS_KEY)).toBeNull()
    expect(loadInviteTotpProgress()).toBeNull()
  })

  it('sessionStorage 禁用时静默降级：写不抛错、读返回 null', () => {
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError: storage disabled')
      }
    })
    expect(() => saveInviteTotpProgress({ qqNumber: '1', otpauthUri: 'u' })).not.toThrow()
    expect(loadInviteTotpProgress()).toBeNull()
    expect(() => clearInviteTotpProgress()).not.toThrow()
  })
})

describe('inviteProgress 绑定失效提示旗标', () => {
  it('set → take 返回 true 且旗标被清除（展示后清除语义）', () => {
    setNotice()
    expect(sessionStorage.getItem(TOTP_BIND_REQUIRED_NOTICE_KEY)).toBe('1')
    expect(takeTotpBindRequiredNotice()).toBe(true)
    expect(sessionStorage.getItem(TOTP_BIND_REQUIRED_NOTICE_KEY)).toBeNull()
  })

  it('take 只消费一次：第二次返回 false', () => {
    setNotice()
    takeTotpBindRequiredNotice()
    expect(takeTotpBindRequiredNotice()).toBe(false)
  })

  it('无旗标时 take 返回 false', () => {
    expect(takeTotpBindRequiredNotice()).toBe(false)
  })

  it('clear 清除残留旗标', () => {
    setNotice()
    clearTotpBindRequiredNotice()
    expect(takeTotpBindRequiredNotice()).toBe(false)
  })

  it('sessionStorage 禁用时旗标链路静默降级不抛错', () => {
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError: storage disabled')
      }
    })
    expect(takeTotpBindRequiredNotice()).toBe(false)
    expect(() => clearTotpBindRequiredNotice()).not.toThrow()
  })
})
