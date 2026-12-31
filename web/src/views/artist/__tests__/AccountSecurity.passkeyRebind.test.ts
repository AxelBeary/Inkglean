// 通过页面按钮触发真实 WebAuthn 选项转换，浏览器边界使用模拟验证器。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const h = vi.hoisted(() => ({
  rebindInit: vi.fn(),
  prompt: vi.fn(),
  remove: vi.fn(),
  verifyCurrent: vi.fn(),
  rebindConfirm: vi.fn(),
  loginOptions: vi.fn(async () => ({ challenge: 'YWJj' })),
  registerOptions: vi.fn(async () => ({
    challenge: 'YWJj', rp: { id: 'localhost', name: 'test' },
    user: { id: 'YWJj', name: 'test', displayName: 'Test' }, pubKeyCredParams: [],
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' }
  })),
  getCredentials: vi.fn(async () => ({ credentials: [{ id: 1, credential_id: 'Zm9v' }] })),
  registerVerify: vi.fn(),
  available: vi.fn(async () => true),
  create: vi.fn(),
  get: vi.fn(),
  info: vi.fn(),
  msgError: vi.fn(),
  profile: { id: 7, qq_number: '10001', totp_verified: 1 }
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

vi.mock('../../../api/index.js', () => ({
  webauthnApi: {
    getCredentials: h.getCredentials,
    loginOptions: h.loginOptions,
    registerOptions: h.registerOptions, registerVerify: h.registerVerify, loginVerify: vi.fn(),
    updateCredential: vi.fn(), deleteCredential: h.remove
  },
  totpRebindApi: { verifyCurrent: h.verifyCurrent, rebindInit: h.rebindInit, rebindConfirm: h.rebindConfirm },
  calendarFeedApi: { get: vi.fn(() => Promise.resolve({ enabled: false, url: null })), setEnabled: vi.fn(), rotate: vi.fn() },
  artistApi: { getMyDevices: vi.fn(() => Promise.resolve({ devices: [] })), revokeMyDevice: vi.fn() }
}))

vi.mock('../../../stores/artist.js', () => ({
  useArtistStore: () => ({ profile: h.profile, isAdmin: false, fetchProfile: vi.fn(() => Promise.resolve()) })
}))

vi.mock('../../../utils/webauthn.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../utils/webauthn')>(),
  publicKeyCredentialToJSON: vi.fn(() => ({ id: 'cred-1' })),
  checkRpId: () => null
}))

vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), error: h.msgError, warning: vi.fn(), info: h.info },
  ElMessageBox: { confirm: vi.fn(), prompt: h.prompt }
}))

import AccountSecurity from '../AccountSecurity.vue'

function mountPage() {
  const wrapper = mount(AccountSecurity, {
    global: {
      stubs: {
        RouterLink: true, ElTable: true,
        ElButton: { props: ['disabled'], template: '<button :disabled="disabled"><slot /></button>' },
        ElInput: { props: ['modelValue'], template: '<input :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />' }
      }
    }
  })
  const button = (name: string) => wrapper.findAll('button').find(b => b.text() === 'account.' + name)!
  return { wrapper, button }
}

describe('AccountSecurity Passkey', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('isSecureContext', true)
    vi.stubGlobal('PublicKeyCredential', { isUserVerifyingPlatformAuthenticatorAvailable: h.available })
    Object.defineProperty(navigator, 'credentials', { configurable: true, value: { get: h.get, create: h.create } })
    h.get.mockResolvedValue({ id: 'cred-1' })
    h.rebindInit.mockResolvedValue({ verifyMethod: 'passkey', qrDataUrl: 'data:image/png;base64,xx', tempKey: 'rebind:1' })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    Reflect.deleteProperty(navigator, 'credentials')
  })

  it('删除 Passkey 需在确认框输入当前码，取消不发送删除请求', async () => {
    const { wrapper } = mountPage()
    await flushPromises()
    const vm = wrapper.vm as unknown as { deleteCredential: (id: number) => Promise<void> }
    h.prompt.mockRejectedValueOnce('cancel')
    await vm.deleteCredential(1)
    expect(h.remove).not.toHaveBeenCalled()
    expect(h.msgError).not.toHaveBeenCalled()
    h.prompt.mockResolvedValueOnce({ value: '123456' })
    await vm.deleteCredential(1)
    expect(h.remove).toHaveBeenCalledExactlyOnceWith(1, '123456')
    expect(h.getCredentials).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('重绑使用已有凭据 ID，复用一次 init 进入扫码步骤', async () => {
    const { wrapper, button } = mountPage()
    await button('totpRebind').trigger('click')
    await flushPromises()
    await button('passkeyVerifyExisting').trigger('click')
    await flushPromises()
    expect(h.get).toHaveBeenCalledOnce()
    const { allowCredentials } = h.get.mock.calls[0][0].publicKey
    expect(new TextDecoder().decode(allowCredentials[0].id)).toBe('foo')
    expect(h.create).not.toHaveBeenCalled()
    expect(h.rebindInit).toHaveBeenCalledOnce()
    expect(wrapper.text()).toContain('account.totpRebindStep2')
    wrapper.unmount()
  })

  it('凭据未加载好时禁止验证，加载失败后点击可重试', async () => {
    let rejectList!: (reason: Error) => void
    h.getCredentials.mockImplementationOnce(() => new Promise((_, reject) => { rejectList = reject }))
    const { wrapper, button } = mountPage()
    await button('totpRebind').trigger('click')
    await flushPromises()
    expect(button('passkeyVerifyExisting').element.disabled).toBe(true)
    rejectList(new Error('offline'))
    await flushPromises()
    expect(h.msgError).toHaveBeenCalledWith('account.passkeyLoadFailed')
    h.getCredentials.mockResolvedValueOnce({ credentials: [] })
    await button('passkeyVerifyExisting').trigger('click')
    await flushPromises()
    expect(h.loginOptions).not.toHaveBeenCalled()
    expect(h.get).not.toHaveBeenCalled()
    await button('passkeyVerifyExisting').trigger('click')
    await flushPromises()
    expect(h.get.mock.calls[0][0].publicKey.allowCredentials).toHaveLength(1)
    wrapper.unmount()
  })

  it('服务端确认重复注册时提示并刷新设备列表', async () => {
    h.create.mockResolvedValueOnce({ authenticatorAttachment: 'cross-platform' })
    h.registerVerify.mockRejectedValueOnce({ code: 'WEBAUTHN_CREDENTIAL_EXISTS' })
    const { wrapper, button } = mountPage()
    await wrapper.get('input').setValue('123456')
    await button('passkeyExternal').trigger('click')
    await flushPromises()
    expect(h.info).toHaveBeenCalledWith('account.passkeyAlreadyRegistered')
    expect(h.msgError).not.toHaveBeenCalled()
    expect(h.getCredentials).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('本机检测未结束时保留口令，检测失败后仍可交给浏览器', async () => {
    let rejectProbe!: (reason: Error) => void
    h.available.mockImplementationOnce(() => new Promise((_, reject) => { rejectProbe = reject }))
    const { wrapper, button } = mountPage()
    const input = wrapper.get('input')
    await input.setValue('123456')
    await input.trigger('keyup.enter')
    expect(button('passkeyRegister').element.disabled).toBe(true)
    expect(button('passkeyExternal').element.disabled).toBe(false)
    expect(h.registerOptions).not.toHaveBeenCalled()
    expect(input.element.value).toBe('123456')
    rejectProbe(new Error('unknown'))
    await flushPromises()
    expect(button('passkeyRegister').element.disabled).toBe(false)
    wrapper.unmount()
  })

  it.each([['passkeyRegister', 'platform'], ['passkeyExternal', 'cross-platform']])('注册入口 %s 保留验证要求', async (label, attachment) => {
    const { wrapper, button } = mountPage()
    expect(button(label).element.disabled).toBe(true)
    await wrapper.get('input').setValue('123456')
    h.create.mockRejectedValueOnce(new DOMException('', 'InvalidStateError'))
    await button(label).trigger('click')
    await flushPromises()
    expect(h.registerOptions).toHaveBeenCalledWith('123456')
    expect(h.create.mock.calls[0][0].publicKey.authenticatorSelection).toEqual({
      authenticatorAttachment: attachment, residentKey: 'required', userVerification: 'required'
    })
    expect(h.get).not.toHaveBeenCalled()
    expect(h.info).toHaveBeenCalledWith('account.passkeyAlreadyRegistered')
    wrapper.unmount()
  })

  it('本机不可用时回车不消耗动态口令，外部入口仍可用', async () => {
    h.available.mockResolvedValueOnce(false)
    const { wrapper, button } = mountPage()
    await flushPromises()
    const input = wrapper.get('input')
    await input.setValue('123456')
    await input.trigger('keyup.enter')
    expect(h.registerOptions).not.toHaveBeenCalled()
    expect(button('passkeyRegister').element.disabled).toBe(true)
    expect(button('passkeyExternal').element.disabled).toBe(false)
    expect(wrapper.text()).toContain('account.passkeyLocalUnavailable')
    expect(input.element.value).toBe('123456')
    h.create.mockResolvedValueOnce({ authenticatorAttachment: 'cross-platform' })
    await button('passkeyExternal').trigger('click')
    await flushPromises()
    expect(h.registerOptions).toHaveBeenCalledWith('123456')
    expect(h.create.mock.calls[0][0].publicKey.authenticatorSelection.authenticatorAttachment).toBe('cross-platform')
    expect(h.registerVerify).toHaveBeenCalledWith({ id: 'cred-1', authenticatorAttachment: 'cross-platform' })
    wrapper.unmount()
  })
})
