// 主页（根域名 Landing）· 加载态与失败态 —— **B4 迁移版**
//
// 2026-11-29 一号裁决 A：旧「画师目录」区 #artist-directory 已撤除（冻结视觉稿无此区）。
// 本文件原 8 例测的是目录区的三态，现**整体迁移到承接同一职能的作品墙**（#showcase）：
// 作品墙同样在「列可约画师」，所以「加载态是骨架 / 失败态与空态可分 / 空态不给重试 /
// 重试能重新请求 / toast 只是补充」这五条契约原样成立，只是宿主从目录换成墙。
//
// 迁移对照（原用例 → 现用例）：
//   ① 请求未落地时渲染 6 张骨架卡        → 9 块骨架（.tile-skeleton），播报 portal.showcase.loading
//   ② 加载完成后骨架卡全部消失            → 原样保留（语义未变）
//   ③ 请求失败：独立失败区块 + 重试        → 作品墙断网面板（portal.showcase.loadFailed）+「再试一次」
//   ④ 请求成功但列表为空：空态、不给重试    → 作品墙空态（portal.showcase.empty）+ 去 /artists 的按钮
//   ⑤ 失败态与空态在文案/图标/重试三处不同  → 迁移（两态的 title 与重试按钮存在性必须不同）
//   ⑥ 点「再试一次」重新请求              → 迁移（重试 → portalApi.getShowcase 再调一次）
//   ⑦ 失败时仍保留 toast                  → **删除**：作品墙不走 ElMessage，改由页内常驻面板表达
//                                          （原 toast 属目录区实现细节，作品墙有意不用 toast 兜状态）
//   ⑧ en 下失败态取英文词条               → 迁移（en.portal.showcase.loadFailed）
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia } from 'pinia'
import zhCN from '../../../locales/zh-CN'
import en from '../../../locales/en'

// ⚠ 状态必须是**真 ref**（import 自 vue）：模板读的是 `showcase.items.value`，
//   用普通对象字面量 `{ value: [] }` 不会被 Vue 追踪，界面永远不重渲染 → 测出来是假绿/假红。
import { ref } from 'vue'
const showcaseState = {
  items: ref<Array<Record<string, unknown>>>([]),
  loading: ref(true),
  error: ref(false),
  load: vi.fn()
}
const versionState = {
  result: ref<Record<string, unknown> | null>({ live: true, tag: 'v1.2.0', publishedAt: null, url: null }),
  loading: ref(false),
  load: vi.fn()
}
vi.mock('../../../composables/usePortalShowcase', () => ({
  usePortalShowcase: () => showcaseState,
  useGithubVersion: () => versionState
}))
vi.mock('../../../api/index', () => ({
  portalApi: { getShowcase: vi.fn(), getGithubVersion: vi.fn() },
  // 目录区撤除后本页不再调 /artists；保留桩以防将来回灌时静默真请求
  artistPublicApi: { getAll: vi.fn().mockResolvedValue([]) }
}))
vi.mock('../../../api/modules/site-capabilities', () => ({
  siteCapabilitiesApi: { public: vi.fn().mockResolvedValue({ directoryEnabled: true }) }
}))
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn() })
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

const SHOWCASE = Array.from({ length: 9 }, (_, i) => ({
  id: i + 1,
  subdomain: 'artist' + (i + 1),
  name: '画师' + (i + 1),
  avatar: null,
  bio: '风格' + (i + 1),
  status: 'open',
  customLinks: [],
  rank: i
}))

function mountPage(locale: 'zh-CN' | 'en' = 'zh-CN') {
  return mount(LandingPage, {
    global: {
      plugins: [createPinia(), realI18n(locale)],
      stubs: {
        ClientFloatingActions: true,
        ThemePicker: true,
        ComplianceFooterLinks: true,
        Disclaimer: true,
        RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
        'el-tag': { props: ['type'], template: '<span class="el-tag"><slot /></span>' },
        'el-card': { template: '<article class="el-card"><slot /></article>' },
        'el-icon': { template: '<span class="el-icon"><slot /></span>' }
      }
    }
  })
}

/** 每例前复位到「加载中」初始态，再由用例显式驱动到目标态 */
function resetState() {
  showcaseState.items.value = []
  showcaseState.loading.value = true
  showcaseState.error.value = false
  showcaseState.load.mockReset()
  versionState.result.value = { live: true, tag: 'v1.2.0', publishedAt: null, url: null }
  versionState.loading.value = false
  versionState.load.mockReset()
}

beforeEach(() => {
  vi.clearAllMocks()
  resetState()
})

describe('加载态 = 骨架（迁移自旧目录区，宿主改为作品墙）', () => {
  it('请求未落地时渲染 9 块骨架，并播报「正在加载展示位」', async () => {
    // resetState 已置 loading=true，即「请求未落地」
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.findAll('.tile-skeleton')).toHaveLength(9)
    expect(wrapper.find('[role="status"]').text()).toBe(zhCN.portal.showcase.loading)
    // 加载态不得同时出现空态/断网态
    expect(wrapper.find('.state-panel').exists()).toBe(false)
    expect(wrapper.find('.showcase-empty').exists()).toBe(false)
  })

  it('加载完成后骨架块全部消失', async () => {
    showcaseState.loading.value = false
    showcaseState.items.value = SHOWCASE
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.findAll('.tile-skeleton')).toHaveLength(0)
  })
})

describe('B5：主页有「查看全部画师」入口（裁决 A 后宿主由目录区迁到作品墙页脚）', () => {
  it('渲染指向 /artists 的链接（视觉稿 .wall-foot 的入口）', async () => {
    showcaseState.loading.value = false
    showcaseState.items.value = SHOWCASE
    const wrapper = mountPage()
    await flushPromises()
    const link = wrapper.find('.wall-foot .btn-dark')
    expect(link.exists()).toBe(true)
    expect(link.attributes('href')).toBe('/artists')
    expect(link.text()).toBe(zhCN.portal.showcase.viewAll)
  })

  it('en 下取英文词条', async () => {
    showcaseState.loading.value = false
    showcaseState.items.value = SHOWCASE
    const wrapper = mountPage('en')
    await flushPromises()
    expect(wrapper.find('.wall-foot .btn-dark').text()).toBe(en.portal.showcase.viewAll)
  })
})

describe('P0-1 断网态与空态必须可分（迁移自旧目录区）', () => {
  it('请求失败：渲染独立断网面板（失败文案 + 重试），且不出现「暂时还没有展示位」', async () => {
    showcaseState.loading.value = false
    showcaseState.error.value = true
    const wrapper = mountPage()
    await flushPromises()

    const panel = wrapper.find('.state-panel')
    expect(panel.exists()).toBe(true)
    expect(panel.classes()).toContain('state-panel--error')
    expect(panel.find('.state-title').text()).toBe(zhCN.portal.showcase.loadFailed)
    expect(panel.find('.state-retry').exists()).toBe(true)
    // 与空态同屏出现 = 回归
    expect(wrapper.text()).not.toContain(zhCN.portal.showcase.empty)
  })

  it('请求成功但列表为空：渲染空态，且**不给**重试（空不是错）', async () => {
    showcaseState.loading.value = false
    showcaseState.items.value = []
    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.find('.showcase-empty').exists()).toBe(true)
    expect(wrapper.find('.empty-title').text()).toBe(zhCN.portal.showcase.empty)
    expect(wrapper.find('.state-retry').exists()).toBe(false)
    expect(wrapper.text()).not.toContain(zhCN.portal.showcase.loadFailed)
  })

  it('断网态与空态在文案与重试两处都不同（同屏同形反模式）', async () => {
    showcaseState.loading.value = false
    showcaseState.error.value = true
    const failWrapper = mountPage()
    await flushPromises()

    // ⚠ 两个 wrapper 共享同一组 ref，改状态会让两边一起重渲染 ——
    // 故先把断网态的三项事实**取下来存成快照**，再切到空态。
    const failTitle = failWrapper.find('.state-title').text()
    const failHasRetry = failWrapper.find('.state-retry').exists()
    failWrapper.unmount()

    resetState()
    showcaseState.loading.value = false
    showcaseState.items.value = []
    const emptyWrapper = mountPage()
    await flushPromises()

    const emptyTitle = emptyWrapper.find('.empty-title').text()
    expect(failTitle).not.toBe(emptyTitle)
    expect(failHasRetry).toBe(true)
    expect(emptyWrapper.find('.state-retry').exists()).toBe(false)
  })

  it('点「再试一次」会重新请求，成功后断网面板消失并渲染 9 块', async () => {
    showcaseState.loading.value = false
    showcaseState.error.value = true
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.find('.state-retry').exists()).toBe(true)

    // 让 load 像真 composable 一样「重置为加载中 → 成功后出数」，
    // 否则点完只是计数 +1、界面不动，测不出「重试真的救回来」
    showcaseState.load.mockImplementation(async () => {
      showcaseState.loading.value = false
      showcaseState.error.value = false
      showcaseState.items.value = SHOWCASE
    })
    const callsAfterMount = showcaseState.load.mock.calls.length

    await wrapper.find('.state-retry').trigger('click')
    await flushPromises()

    // 重试按钮必须真的把加载动作抛给数据层，而不是只改本地 UI。
    // 口径：与挂载时相比**多调了一次**（不改总数，避免把 onMounted 那次也算进来）
    expect(showcaseState.load.mock.calls.length).toBe(callsAfterMount + 1)
    expect(wrapper.find('.state-panel').exists()).toBe(false)
    expect(wrapper.findAll('.tile')).toHaveLength(9)
  })

  it('两路数据互不影响：版本号接口挂了，作品墙照常出 9 块', async () => {
    showcaseState.loading.value = false
    showcaseState.items.value = SHOWCASE
    versionState.result.value = null // 版本号失败 = composable 置 null
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.findAll('.tile')).toHaveLength(9)
    // 版本号降级为「—」，而不是让整页垮掉
    expect(wrapper.find('.oss-ver').text()).toBe('—')
  })

  it('en 下断网态取英文词条', async () => {
    showcaseState.loading.value = false
    showcaseState.error.value = true
    const wrapper = mountPage('en')
    await flushPromises()
    expect(wrapper.find('.state-title').text()).toBe(en.portal.showcase.loadFailed)
  })
})