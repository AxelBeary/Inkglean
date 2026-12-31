// WEB-09 回归：开箱向导 onMounted 调用 checkStatus 回写 tokenRequired
// 覆盖：① tokenRequired=true 时安装口令输入框可见；
//       ② tokenRequired=false 时输入框隐藏；
//       ③ 状态无法确认时只允许重试，确认后才能继续设置
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

const h = vi.hoisted(() => ({
  query: {} as Record<string, string | string[]>,
  replace: vi.fn(),
  setOnboardingMode: vi.fn(),
  applySession: vi.fn(),
  enterArtistScope: vi.fn()
}))

vi.mock('../../../api/index.js', () => ({
  setupApi: { setOnboardingMode: (...a: unknown[]) => h.setOnboardingMode(...a) }
}))
vi.mock('../../../stores/artist.js', () => ({
  useArtistStore: () => ({ applySession: (...a: unknown[]) => h.applySession(...a) })
}))
vi.mock('../../../stores/theme.js', () => ({
  useThemeStore: () => ({ enterArtistScope: (...a: unknown[]) => h.enterArtistScope(...a) })
}))
vi.mock('vue-router', () => ({
  useRoute: () => ({ query: h.query, hash: '#setup' }),
  useRouter: () => ({ replace: h.replace })
}))
vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: { value: 'zh-CN' } }),
  createI18n: () => ({ global: { t: (key: string) => key } })
}))
vi.mock('../../../i18n/index.js', () => ({
  default: { global: { t: (key: string) => key } },
  i18n: { global: { t: (key: string) => key } }
}))
vi.mock('qrcode', () => ({
  default: { toDataURL: vi.fn(() => Promise.resolve('data:image/png;base64,mockqr')) }
}))
vi.mock('../../../composables/useLocaleSwitch.js', () => ({
  useLocaleSwitch: () => ({ switchLang: vi.fn() })
}))

import { useSetupStore } from '../../../stores/setup'
import SetupWizard from '../SetupWizard.vue'

function mountWizard() {
  return mount(SetupWizard, {
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        'router-link': { template: '<a><slot /></a>' }
      }
    }
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  h.query = {}
  setActivePinia(createPinia())
})

afterEach(() => {
  vi.unstubAllGlobals()
  window.sessionStorage.removeItem('inkglean-setup-pending-totp')
})

describe('WEB-09: 安装口令输入框渲染', () => {
  it('不恢复损坏的首绑数据', async () => {
    const key = 'inkglean-setup-pending-totp'
    window.sessionStorage.setItem(key, JSON.stringify({
      otpauthUri: 'fixture', adminQq: '12345678'
    }))
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ initialized: false, tokenRequired: true })))
    const wrapper = mountWizard()
    await flushPromises()
    expect(window.sessionStorage.getItem(key)).toBeNull()
    expect(useSetupStore().totpSecret).toBe('')
    expect(useSetupStore().currentStep).toBe(1)
    wrapper.unmount()
  })

  it('探测前移除直达口令，断网重试后仍能预填', async () => {
    h.query = { token: 'fixture', lang: 'zh' }
    const request = vi.fn().mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(Response.json({ initialized: false, tokenRequired: true }))
    vi.stubGlobal('fetch', request)
    const wrapper = mountWizard()
    await flushPromises()
    expect(h.replace).toHaveBeenCalledWith({ query: { lang: 'zh' }, hash: '#setup' })
    expect(h.replace.mock.invocationCallOrder[0]).toBeLessThan(request.mock.invocationCallOrder[0]!)
    delete h.query.token
    await wrapper.get('button.btn-primary').trigger('click')
    await flushPromises()
    expect(useSetupStore().setupToken).toBe('fixture')
    expect(useSetupStore().currentStep).toBe(2)
    wrapper.unmount()
    expect(useSetupStore().setupToken).toBe('')
  })

  it('直达已安装站点时先等状态，再清理过期进度并替换为登录页', async () => {
    const key = 'inkglean-setup-pending-totp'
    window.sessionStorage.setItem(key, '{}')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ initialized: true, tokenRequired: false })))
    const wrapper = mountWizard()
    expect(wrapper.find('.step-panel').exists()).toBe(false)
    await flushPromises()
    expect(h.replace).toHaveBeenCalledWith({ name: 'ArtistLogin' })
    expect(window.sessionStorage.getItem(key)).toBeNull()
    expect(wrapper.find('.step-panel').exists()).toBe(false)
    wrapper.unmount()
  })

  it('离开向导后迟到的状态响应不能劫持当前页面', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ initialized: true, tokenRequired: false })))
    const wrapper = mountWizard()
    wrapper.unmount()
    await flushPromises()
    expect(h.replace).not.toHaveBeenCalled()
  })

  it('checkStatus 返回 tokenRequired=true → 口令输入框渲染', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({
      ok: true,
      json: () => Promise.resolve({ initialized: false, tokenRequired: true })
    })))

    const wrapper = mountWizard()
    await flushPromises()

    const store = useSetupStore()
    expect(store.tokenRequired).toBe(true)
    // 口令输入框应渲染（v-if="setupStore.tokenRequired"）
    const tokenInput = wrapper.find('input[placeholder="setup.step1TokenPlaceholder"]')
    expect(tokenInput.exists()).toBe(true)
    wrapper.unmount()
  })

  it('checkStatus 返回 tokenRequired=false → 口令输入框不渲染', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({
      ok: true,
      json: () => Promise.resolve({ initialized: false, tokenRequired: false })
    })))

    const wrapper = mountWizard()
    await flushPromises()

    const store = useSetupStore()
    expect(store.tokenRequired).toBe(false)
    const tokenInput = wrapper.find('input[placeholder="setup.step1TokenPlaceholder"]')
    expect(tokenInput.exists()).toBe(false)
    wrapper.unmount()
  })

  it('断网时保留进度，重试确认已安装后清理进度并跳转登录', async () => {
    const key = 'inkglean-setup-pending-totp'
    window.sessionStorage.setItem(key, '{}')
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(Response.json({ initialized: true, tokenRequired: false }))
    vi.stubGlobal('fetch', fetchMock)
    const wrapper = mountWizard()
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain('setup.statusUnavailable')
    expect(wrapper.find('.setup-steps').exists()).toBe(false)
    expect(window.sessionStorage.getItem(key)).toBe('{}')
    expect(h.replace).not.toHaveBeenCalled()

    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(h.replace).toHaveBeenCalledWith({ name: 'ArtistLogin' })
    expect(window.sessionStorage.getItem(key)).toBeNull()
    expect(wrapper.find('.step-panel').exists()).toBe(false)
    wrapper.unmount()
  })

  it.each([
    ['HTTP 错误', Response.json({ initialized: false, tokenRequired: false }, { status: 503 })],
    ['非 JSON 响应', new Response('<html>offline</html>')],
    ['初始化标志无效', Response.json({ initialized: 'false', tokenRequired: false })],
    ['口令标志缺失', Response.json({ initialized: false })]
  ])('%s 时隐藏安装步骤，重试成功才显示口令输入框', async (_, response) => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(response)
      .mockResolvedValueOnce(Response.json({ initialized: false, tokenRequired: true })))
    const wrapper = mountWizard()
    await flushPromises()

    expect(wrapper.find('.setup-steps').exists()).toBe(false)
    expect(wrapper.find('input').exists()).toBe(false)
    expect(wrapper.get('button').text()).toBe('common.loadRetry')
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(wrapper.get('.panel-title').text()).toBe('setup.step1Title')
    expect(wrapper.find('#setup-token').exists()).toBe(true)
    expect(h.replace).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('checkStatus 被调用（onMounted 里主动查询）', async () => {
    const fetchMock = vi.fn(() => Promise.resolve({
      ok: true,
      json: () => Promise.resolve({ initialized: false, tokenRequired: true })
    }))
    vi.stubGlobal('fetch', fetchMock)

    const wrapper = mountWizard()
    await flushPromises()

    // checkStatus 内部调用 fetch('/api/setup/status')（F0259: 带超时 signal 的第二参）
    expect(fetchMock).toHaveBeenCalledWith('/api/setup/status', expect.objectContaining({ signal: expect.any(AbortSignal) }))
    wrapper.unmount()
  })

  // F0322/F0319: 管理员已建、TOTP 未确认的进度续填路径——刷新后直达扫码步
  it('pending TOTP 进度存在 → 刷新后恢复到扫码步、不回欢迎步', async () => {
    window.sessionStorage.setItem('inkglean-setup-pending-totp', JSON.stringify({
      totpSecret: 'JBSWY3DPEHPK3PXP',
      otpauthUri: 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP',
      adminQq: '10001'
    }))
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({
      ok: true,
      json: () => Promise.resolve({ initialized: false, tokenRequired: false })
    })))

    const wrapper = mountWizard()
    await flushPromises()

    const store = useSetupStore()
    expect(store.totpSecret).toBe('JBSWY3DPEHPK3PXP')
    expect(wrapper.find('.panel-title').text()).toBe('setup.step3Title')
    window.sessionStorage.removeItem('inkglean-setup-pending-totp')
    wrapper.unmount()
  })
})
