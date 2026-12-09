// issue #145 条目 6：关闭邀请叠加层后回焦失效（a11y）
// 同步 focus 时入口按钮还没随 v-if 重渲染，ref 为 null；应在 nextTick 后聚焦
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const h = vi.hoisted(() => ({
  status: vi.fn(),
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
  useRoute: () => ({ query: {} }),
  useRouter: () => ({ push: (...args: unknown[]) => h.push(...args) })
}))
vi.mock('../../../api/index.js', () => ({
  inviteApi: { status: (...a: unknown[]) => h.status(...a) },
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

import Login from '../Login.vue'

const InviteOverlayStub = {
  name: 'InviteOverlay',
  emits: ['close'],
  template: '<div class="invite-overlay-stub"><button class="overlay-close" @click="$emit(\'close\')">x</button></div>'
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  sessionStorage.clear()
  h.status.mockResolvedValue({ enabled: true })
})

describe('Login 关闭邀请层回焦（#145 条目 6）', () => {
  it('关闭叠加层后焦点回到「邀请码入驻」入口按钮', async () => {
    const wrapper = mount(Login, {
      attachTo: document.body,
      global: { stubs: { InviteOverlay: InviteOverlayStub } }
    })
    await flushPromises()

    const entryBefore = wrapper.find('.invite-entry')
    expect(entryBefore.exists()).toBe(true)
    await entryBefore.trigger('click')
    await flushPromises()
    expect(wrapper.find('.invite-overlay-stub').exists()).toBe(true)

    await wrapper.find('.overlay-close').trigger('click')
    await flushPromises()

    const entryAfter = wrapper.find('.invite-entry')
    expect(entryAfter.exists()).toBe(true)
    expect(document.activeElement).toBe(entryAfter.element)
    wrapper.unmount()
  })
})
