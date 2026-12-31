// #188-6：前端 QQ 校验与后端 schema 对齐（5-15 位数字）
// 缺陷形态：Login / InviteOverlay 只校验 /^\d+$/，4 位或 16 位 QQ 会被放行发请求，
//           后端 Fastify schema 才拒绝，用户只看到「提交的信息格式有误」且字段不标红；
//           InviteOverlay 文案承诺「5-15 位」但代码不校验位数，自相矛盾。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'

const h = vi.hoisted(() => ({
  redirect: '',
  status: vi.fn(),
  register: vi.fn(),
  totpConfirm: vi.fn(),
  loginOptions: vi.fn(),
  loginVerify: vi.fn(),
  login: vi.fn(),
  applySession: vi.fn(),
  push: vi.fn()
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, tm: () => [], locale: { value: 'zh-CN' } })
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ query: { redirect: h.redirect } }),
  useRouter: () => ({ push: (...args: unknown[]) => h.push(...args) })
}))

vi.mock('../../../api/index.js', () => ({
  inviteApi: {
    status: (...a: unknown[]) => h.status(...a),
    register: (...a: unknown[]) => h.register(...a),
    totpConfirm: (...a: unknown[]) => h.totpConfirm(...a)
  },
  legalApi: { getInfo: () => Promise.resolve(null), getVersion: () => Promise.resolve(null) },
  webauthnApi: {
    loginOptions: (...a: unknown[]) => h.loginOptions(...a),
    loginVerify: (...a: unknown[]) => h.loginVerify(...a)
  }
}))

vi.mock('../../../stores/artist.js', () => ({
  useArtistStore: () => ({
    applySession: (...a: unknown[]) => h.applySession(...a),
    login: (...a: unknown[]) => h.login(...a),
    $reset: vi.fn()
  })
}))

vi.mock('../../../components/artist/login/LoginBackdrop.vue', () => ({ default: { template: '<div />' } }))
vi.mock('../../../components/artist/login/PaperCard.vue', () => ({ default: { template: '<div><slot /></div>' } }))
vi.mock('../../../components/artist/login/LoginPrefs.vue', () => ({ default: { template: '<div />' } }))
vi.mock('../../../i18n/index.js', () => ({ setLocale: vi.fn() }))
vi.mock('../../../composables/useLegalInfo.js', () => ({ loadLegalInfo: () => Promise.resolve(null) }))
vi.mock('qrcode', () => ({
  default: { toDataURL: vi.fn(() => Promise.resolve('data:image/png;base64,mockqr')) }
}))

import Login from '../Login.vue'
import InviteOverlay from '../../../components/artist/login/InviteOverlay.vue'
import zhCN from '../../../locales/zh-CN'
import en from '../../../locales/en'

interface LoginVM {
  qqNumber: string
  code: string
  errQq: boolean
  noticeError: string
  login: () => Promise<void>
  passkeyLogin: () => Promise<void>
}

interface OverlayVM {
  invCode: string
  invQq: string
  invName: string
  invSubdomain: string
  inviteErrQq: boolean
  inviteError: string
  submitInvite: () => Promise<void>
  recoverQq: string
  recoverCode: string
  recoverErrQq: boolean
  submitRecover: () => Promise<void>
}

const wrappers: VueWrapper[] = []

function mountWith(component: typeof Login | typeof InviteOverlay): VueWrapper {
  const wrapper = mount(component)
  wrappers.push(wrapper)
  return wrapper
}

beforeEach(() => {
  vi.clearAllMocks()
  h.redirect = ''
  localStorage.clear()
  sessionStorage.clear()
  h.status.mockResolvedValue({ enabled: true })
  h.login.mockResolvedValue(undefined)
  ;(window as unknown as { PublicKeyCredential?: unknown }).PublicKeyCredential = class {}
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  vi.useRealTimers()
})

describe('登录跳转与路由守卫使用同一站内路径规则', () => {
  it.each([
    ['/orders?tab=recent#top', '/orders?tab=recent#top'],
    ['/%2Forders', '/dashboard'],
    ['/\\orders', '/dashboard']
  ])('校验目标 %s', async (redirect, target) => {
    vi.useFakeTimers()
    h.redirect = redirect
    const vm = mountWith(Login).vm as unknown as LoginVM
    vm.qqNumber = '12345'
    vm.code = '654321'
    await vm.login()
    await vi.advanceTimersByTimeAsync(600)
    expect(h.push).toHaveBeenCalledWith(target)
  })
})

describe('#188-6 QQ 位数校验（与后端 ^[0-9]{5,15}$ 对齐）', () => {
  it('login.qqInvalid 文案与 5-15 位校验一致（中英双语，复用既有 key 不改键）', () => {
    expect(zhCN.login.qqInvalid).toContain('5-15')
    expect(en.login.qqInvalid).toContain('5-15')
  })

  it('TOTP 登录：4 位 / 16 位 QQ 在前端拦下，不发请求且字段标红', async () => {
    const wrapper = mountWith(Login)
    await flushPromises()
    const vm = wrapper.vm as unknown as LoginVM

    for (const bad of ['1234', '1234567890123456']) {
      h.login.mockClear()
      vm.qqNumber = bad
      vm.code = '654321'
      await vm.login()
      expect(h.login, bad).not.toHaveBeenCalled()
      expect(vm.errQq, bad).toBe(true)
      expect(vm.noticeError, bad).toBe('login.qqInvalid')
    }

    // 边界正向：5 位合法 QQ 仍放行（防校验过严）
    vm.qqNumber = '12345'
    vm.code = '654321'
    await vm.login()
    expect(h.login).toHaveBeenCalledWith('12345', '654321')
  })

  it('Passkey 登录：4 位 QQ 在前端拦下，不请求 loginOptions', async () => {
    const wrapper = mountWith(Login)
    await flushPromises()
    const vm = wrapper.vm as unknown as LoginVM

    vm.qqNumber = '1234'
    await vm.passkeyLogin()
    expect(h.loginOptions).not.toHaveBeenCalled()
    expect(vm.errQq).toBe(true)
    expect(vm.noticeError).toBe('login.qqInvalid')
  })

  it('入驻注册：4 位 QQ 在前端拦下，不调 register 且字段标红', async () => {
    const wrapper = mountWith(InviteOverlay)
    await flushPromises()
    const vm = wrapper.vm as unknown as OverlayVM

    vm.invCode = 'ABCD1234'
    vm.invQq = '1234'
    vm.invName = '画师甲'
    vm.invSubdomain = 'myart'
    await vm.submitInvite()

    expect(h.register).not.toHaveBeenCalled()
    expect(vm.inviteErrQq).toBe(true)
    expect(vm.inviteError).toBe('invite.qqInvalid')
  })

  it('找回首绑：3 位 QQ 在前端拦下，不调 totpConfirm', async () => {
    const wrapper = mountWith(InviteOverlay)
    await flushPromises()
    const vm = wrapper.vm as unknown as OverlayVM

    vm.recoverQq = '123'
    vm.recoverCode = '654321'
    await vm.submitRecover()

    expect(h.totpConfirm).not.toHaveBeenCalled()
    expect(vm.recoverErrQq).toBe(true)
  })
})
