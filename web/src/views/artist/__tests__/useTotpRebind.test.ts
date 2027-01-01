import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { computed, defineComponent, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { useTotpRebind } from '../useTotpRebind'
import { REBIND_COOLDOWN_DEFAULT_MS } from '../../../constants/account'
import type { PublicArtistDTO, WebAuthnCredential } from '../../../api/types'

const { rebindInit, verifyCurrent, rebindConfirm, msgError } = vi.hoisted(() => ({
  rebindInit: vi.fn(),
  verifyCurrent: vi.fn(),
  rebindConfirm: vi.fn(),
  msgError: vi.fn()
}))

vi.mock('../../../api/index', () => ({
  webauthnApi: { loginOptions: vi.fn() },
  totpRebindApi: { rebindInit, verifyCurrent, rebindConfirm }
}))

vi.mock('element-plus', () => ({
  ElMessage: { error: msgError }
}))

function mountComposable(opts: { isAdmin?: boolean; id?: number } = {}) {
  let state!: ReturnType<typeof useTotpRebind>
  const profile = computed<PublicArtistDTO | null>(() => ({
    id: opts.id ?? 7,
    qq_number: '123456',
    subdomain: 'a7',
    name: '画师7',
    totp_verified: 1
  } as PublicArtistDTO))
  const isAdmin = computed(() => Boolean(opts.isAdmin))
  const credentials = ref<WebAuthnCredential[]>([])
  const credentialsLoading = ref(false)

  const Host = defineComponent({
    setup() {
      state = useTotpRebind({
        t: (k) => k,
        profile,
        isAdmin,
        credentials,
        credentialsLoading,
        loadCredentials: vi.fn(async () => true),
        rejectIfRpIdProblem: vi.fn(() => false),
        passkeyCreateFlow: vi.fn(async (fn) => { await fn() }) as never
      })
      return () => null
    }
  })

  const wrapper = mount(Host)
  return { state, wrapper }
}

describe('useTotpRebind', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
  })

  afterEach(() => {
    localStorage.clear()
  })

  it('口令换绑主流程：startRebind → verifyWithCode → confirmRebind 并写入 24h 冷却', async () => {
    rebindInit.mockResolvedValue({ verifyMethod: 'code', qrDataUrl: 'data:image/png;base64,xx', tempKey: 'tk-1' })
    verifyCurrent.mockResolvedValue({})
    rebindConfirm.mockResolvedValue({})

    const { state, wrapper } = mountComposable({ id: 7, isAdmin: false })
    await state.startRebind()
    expect(state.rebindStep.value).toBe('verify')
    expect(state.rebindMethod.value).toBe('code')

    state.currentCode.value = '123456'
    await state.verifyWithCode()
    expect(verifyCurrent).toHaveBeenCalledWith('123456', 'tk-1')
    expect(state.rebindStep.value).toBe('scan')

    state.newCode.value = '654321'
    await state.confirmRebind()
    expect(rebindConfirm).toHaveBeenCalledWith({ newCode: '654321', tempKey: 'tk-1', code: '123456' })
    expect(state.rebindStep.value).toBe('done')
    expect(state.cooldownActive.value).toBe(true)
    expect(state.rebindCooldownMs.value).toBe(REBIND_COOLDOWN_DEFAULT_MS)
    expect(localStorage.getItem('huiyue_totp_rebound_at_7')).not.toBeNull()
    wrapper.unmount()
  })

  it('服务端 429 REBIND_COOLDOWN 用 remainingMs 校准冷却；管理员豁免 cooldownActive', async () => {
    const err = Object.assign(new Error('cooldown'), {
      isBackendError: true,
      status: 429,
      code: 'REBIND_COOLDOWN',
      detail: { remainingMs: 60_000 }
    })
    rebindInit.mockRejectedValueOnce(err)

    const { state, wrapper } = mountComposable({ id: 8, isAdmin: false })
    await state.startRebind()
    expect(state.rebindStep.value).toBe('idle')
    expect(state.rebindCooldownMs.value).toBe(60_000)
    expect(state.cooldownActive.value).toBe(true)
    wrapper.unmount()

    const admin = mountComposable({ id: 8, isAdmin: true })
    expect(admin.state.rebindCooldownMs.value).toBeGreaterThan(0)
    expect(admin.state.cooldownActive.value).toBe(false)
    admin.wrapper.unmount()
  })

  it('localStorage 脏值自动清理并视为无冷却', () => {
    localStorage.setItem('huiyue_totp_rebound_at_9', 'not-a-timestamp')
    const { state, wrapper } = mountComposable({ id: 9, isAdmin: false })
    expect(state.rebindCooldownMs.value).toBe(0)
    expect(localStorage.getItem('huiyue_totp_rebound_at_9')).toBeNull()
    wrapper.unmount()
  })
})
