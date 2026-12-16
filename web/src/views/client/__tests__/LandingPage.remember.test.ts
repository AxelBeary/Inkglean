// LandingPage #145-21：从主 CTA（SplitPane 内部控件）进入某侧时也要写「上次选择」记忆。
// 回归口径：撤掉 onEnter 里的 safeSetItem 后，两个 enter 用例转红（localStorage 里没有 choice）。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia } from 'pinia'
import zhCN from '../../../locales/zh-CN'
import en from '../../../locales/en'
import { PORTAL_MEMORY_KEY } from '../../../components/portal/types'

const nav = vi.hoisted(() => ({ push: vi.fn<(t: unknown) => Promise<void>>(() => Promise.resolve()) }))
vi.mock('../../../api/modules/site-capabilities', () => ({
  siteCapabilitiesApi: { public: vi.fn().mockResolvedValue({ directoryEnabled: true }) }
}))
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: nav.push })
}))

const showcaseState = {
  items: { value: [] },
  loading: { value: false },
  error: { value: false },
  load: vi.fn()
}
const versionState = {
  result: { value: null },
  loading: { value: false },
  load: vi.fn()
}
vi.mock('../../../composables/usePortalShowcase', () => ({
  usePortalShowcase: () => showcaseState,
  useGithubVersion: () => versionState
}))
vi.mock('../../../api/index', () => ({
  portalApi: { getShowcase: vi.fn(), getGithubVersion: vi.fn() },
  artistPublicApi: { getAll: vi.fn().mockResolvedValue([]) }
}))
vi.mock('element-plus', async (importOriginal) => {
  const actual = await importOriginal<typeof import('element-plus')>()
  return {
    ...actual,
    ElMessage: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() })
  }
})

import LandingPage from '../LandingPage.vue'

function realI18n(locale: 'zh-CN' | 'en' = 'zh-CN') {
  return createI18n({ legacy: false, locale, fallbackLocale: 'zh-CN', messages: { en, 'zh-CN': zhCN } })
}

function mountPage() {
  return mount(LandingPage, {
    global: {
      plugins: [createPinia(), realI18n()],
      stubs: {
        ClientFloatingActions: true,
        PortalFloatingNav: true,
        Disclaimer: true,
        ComplianceFooterLinks: true,
        RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' }
      }
    }
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
})

describe('LandingPage 主 CTA 记住上次选择（#145-21）', () => {
  it('客户侧主 CTA → push /artists 且记忆写 client', async () => {
    const w = mountPage()
    await flushPromises()
    await w.get('.pane-right .btn-glow').trigger('click')
    await flushPromises()

    expect(nav.push).toHaveBeenCalledWith('/artists')
    expect(localStorage.getItem(PORTAL_MEMORY_KEY)).toBe('client')
  })

  it('画师侧 CTA「它是什么？」→ push /for-artists 且记忆写 artist', async () => {
    const w = mountPage()
    await flushPromises()
    await w.get('.pane-left .btn-ghost').trigger('click')
    await flushPromises()

    expect(nav.push).toHaveBeenCalledWith('/for-artists')
    expect(localStorage.getItem(PORTAL_MEMORY_KEY)).toBe('artist')
  })

  it('登录入口不算「选某侧」：不写记忆', async () => {
    const w = mountPage()
    await flushPromises()
    await w.get('.pane-left .btn-ink').trigger('click')
    await flushPromises()

    expect(nav.push).toHaveBeenCalledWith('/login')
    expect(localStorage.getItem(PORTAL_MEMORY_KEY)).toBeNull()
  })
})
