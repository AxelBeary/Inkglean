import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Component } from 'vue'
import { createPinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { flushPromises, mount, enableAutoUnmount } from '@vue/test-utils'
import ElementPlus from 'element-plus'
import zhCN from '../../../locales/zh-CN'
import { bindWorkbenchSession, rememberWorkbenchRoute } from '../../../utils/workbenchContext'
import { useArtistStore } from '../../../stores/artist'
import ArtistHome from '../ArtistHome.vue'
import NotFound from '../NotFound.vue'
import LandingPage from '../LandingPage.vue'
import TplLightbox from '../../../components/templates/gallery/TplLightbox.vue'

const api = vi.hoisted(() => ({
  me: vi.fn(), profile: vi.fn(), gallery: vi.fn(), capability: vi.fn(), list: vi.fn(), featured: vi.fn()
}))
vi.mock('../../../api/modules/site-capabilities', () => ({ siteCapabilitiesApi: { public: api.capability } }))
vi.mock('../../../composables/useArtistPublicProfile', () => ({ fetchArtistPublicProfile: api.profile }))
vi.mock('../../../api/index', () => ({
  authApi: { me: api.me },
  artistPublicApi: {
    getAll: api.list,
    getPublicGallery: api.gallery,
    getWorkflow: async () => ({ stages: [] }),
    getPlatforms: async () => [],
    getPublicStyles: async () => []
  },
  portalApi: { getShowcase: api.featured, getGithubVersion: async () => null }
}))
enableAutoUnmount(afterEach)
const alice = { id: 7, subdomain: 'alice', name: 'Alice', isAdmin: false }
const profile = { ...alice, status: 'open', tiers: [], artworks: [], rules: '', templateId: 'classic' }
const works = [
  { id: 93, image_path: 'cover.png', is_cover: 1, title: 'Cover' },
  { id: 28, image_path: 'one.png', is_cover: 0, title: 'One' },
  { id: 55, image_path: 'two.png', is_cover: 0, title: 'Two' }
]

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  vi.clearAllMocks()
  api.capability.mockResolvedValue({ directoryEnabled: true })
  api.me.mockResolvedValue(alice)
  api.profile.mockResolvedValue(profile)
  api.gallery.mockResolvedValue({ artworks: works, filterSizes: [] })
  api.featured.mockResolvedValue({ items: [] })
  api.list.mockResolvedValue([profile])
})
afterEach(() => { vi.restoreAllMocks() })

async function page(path = '/artist/alice', component: Component = ArtistHome, pinia = createPinia()) {
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/artist/:subdomain', component: ArtistHome }, { path: '/:rest(.*)*', component: NotFound }
  ] })
  await router.push(path)
  const i18n = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': zhCN } })
  const w = mount(component, { global: {
    plugins: [pinia, router, i18n, ElementPlus],
    stubs: {
      ClientFloatingActions: true, ComplianceFooterLinks: true, Disclaimer: true,
      TplHero: true, TplFooter: true, TplAnnouncement: true, TplStickyCTA: true,
      ArtworkLikeButton: true,
      ElDialog: { props: ['modelValue'], template: '<div v-if="modelValue"><slot /></div>' }
    }
  } })
  await vi.dynamicImportSettled()
  await flushPromises()
  return { w, router, store: useArtistStore(pinia) }
}

describe('公开页本人核验', () => {
  it('没有本地标记也核验，复制干净链接，访客视角关闭编辑且可以退出', async () => {
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    const { w, store } = await page('/artist/alice?_pal=paper&work=missing#more')
    expect(api.me).toHaveBeenCalledWith(false)
    expect(store.loggedIn).toBe(true)
    expect(w.get('.owner-actions a').attributes('href')).toBe('/settings?tab=showcase')
    expect(w.get('a[href="/dashboard"]').text()).toBe(zhCN.showcaseNav.workbench)
    await w.get('.owner-actions button:last-child').trigger('click')
    expect(write).toHaveBeenCalledWith(location.origin + '/artist/alice')
    await w.get('.owner-actions button').trigger('click')
    await flushPromises()
    expect(w.find('.owner-actions').exists()).toBe(false)
    expect(w.get('nav button').text()).toBe(zhCN.showcaseNav.exitBuyer)
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    expect(w.find('.owner-actions').exists()).toBe(false)
    await w.get('nav button').trigger('click')
    expect(w.find('.owner-actions').exists()).toBe(true)
  })

  it.each([{ id: 9, subdomain: 'alice' }, { id: 7, subdomain: 'other' }])('管理员也要同时匹配 id 和 slug %o', async viewer => {
    api.me.mockResolvedValue({ ...viewer, isAdmin: true })
    const { w } = await page()
    expect(w.find('.owner-actions').exists()).toBe(false)
    expect(w.find('a[href="/dashboard"]').exists()).toBe(true)
  })

  it('隐藏页只说明隐藏并提供装修，关闭目录仍能进本人页', async () => {
    api.profile.mockResolvedValue({ ...alice, status: 'hidden' })
    api.capability.mockResolvedValue({ directoryEnabled: false })
    const { w } = await page()
    expect(w.get('.owner-actions').text()).toContain(zhCN.showcaseNav.hidden)
    expect(w.get('.owner-actions a').attributes('href')).toBe('/settings?tab=showcase')
    expect(w.find('.owner-actions button').exists()).toBe(false)
    expect(w.find('.back-fab').exists()).toBe(false)
    expect(w.find('a[href="/artist/alice"]').exists()).toBe(true)
    expect(api.gallery).not.toHaveBeenCalled()
  })

  it('可见性复核失效降为访客，失败页仍有出口，地址不跳登录', async () => {
    api.profile.mockRejectedValueOnce(new Error('missing'))
    const { w, router, store } = await page()
    expect(w.find('.empty-state').exists()).toBe(true)
    expect(w.get('.back-fab').attributes('href')).toBe('/artists')
    api.me.mockRejectedValueOnce({ status: 401 })
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    expect(store.loggedIn).toBe(false)
    expect(router.currentRoute.value.path).toBe('/artist/alice')
    expect(w.get('nav a').attributes('href')).toBe('/')
  })

  it('换号后旧核验结果既不恢复本人入口也不回写权限', async () => {
    let done!: (viewer: typeof alice) => void
    api.me.mockReturnValueOnce(new Promise(resolve => { done = resolve }))
    const { w, store } = await page()
    store.applySession(null, true)
    done(alice)
    await flushPromises()
    expect(store.isAdmin).toBe(true)
    expect(w.find('.owner-actions').exists()).toBe(false)
    expect(store.publicViewer).toBeNull()
  })
})

describe('作品深链接入真实模板与灯箱', () => {
  it.each(['classic', 'atelier', 'folio', 'gallery'])('%s 过滤封面后按 ID 定位，直达封面与失效作品均有出口', async templateId => {
    api.profile.mockResolvedValue({ ...profile, templateId })
    const { w, router } = await page('/artist/alice?work=55')
    expect(w.get('.tpl-lb-title').text()).toBe('Two')
    await router.replace('/artist/alice?work=93')
    await flushPromises()
    expect(w.get('.tpl-lb-title').text()).toBe('Cover')
    w.getComponent(TplLightbox).vm.$emit('update:visible', false)
    await flushPromises()
    expect(router.currentRoute.value.query.work).toBeUndefined()
    await router.replace('/artist/alice?work=404')
    await flushPromises()
    expect(w.find('.tpl-lb-title').exists()).toBe(false)
    expect(w.get('header [role="status"]').text()).toContain(zhCN.showcaseNav.unavailable)
    expect(w.get('header [role="status"] a').attributes('href')).toBe('/artist/alice')
  })
})

it('门户和 404 不请求已关闭的精选和推荐，能力恢复后重新加载', async () => {
  api.capability.mockResolvedValue({ directoryEnabled: false })
  const home = await page('/', LandingPage)
  const missing = await page('/missing', NotFound)
  expect(home.w.find('a[href="/artists"]').exists()).toBe(false)
  expect(home.w.find('a[href="#showcase"]').exists()).toBe(false)
  expect(home.w.find('#showcase').exists()).toBe(false)
  expect(missing.w.find('.not-found-artists').exists()).toBe(false)
  expect(api.list).not.toHaveBeenCalled()
  expect(api.featured).not.toHaveBeenCalled()
  api.capability.mockResolvedValue({ directoryEnabled: true })
  document.dispatchEvent(new Event('visibilitychange'))
  await flushPromises()
  expect(home.w.find('a[href="/artists"]').exists()).toBe(true)
  expect(api.featured).toHaveBeenCalledTimes(1)
  expect(missing.w.get('.not-found-artists').text()).toContain('Alice')
})

it('同一画师核验通过后工作台链接保留原订单与来源，跨账号回默认页', async () => {
  const pinia = createPinia()
  const store = useArtistStore(pinia)
  store.applySession({ ...alice, qqNumber: '' }, false)
  bindWorkbenchSession(store)
  rememberWorkbenchRoute('/orders/17?from=queue', alice.id)
  const { w } = await page('/artist/alice', ArtistHome, pinia)
  expect(w.get('nav a').attributes('href')).toBe('/orders/17?from=queue')
  api.me.mockResolvedValue({ ...alice, id: 10, subdomain: 'other' })
  document.dispatchEvent(new Event('visibilitychange'))
  await flushPromises()
  expect(w.get('nav a').attributes('href')).toBe('/dashboard')
  expect(w.find('.owner-actions').exists()).toBe(false)
})

it('404 推荐请求在途时关闭目录，旧响应不得重新出现', async () => {
  let finish!: (items: typeof profile[]) => void
  api.list.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const { w } = await page('/missing', NotFound)
  expect(api.list).toHaveBeenCalledOnce()
  api.capability.mockResolvedValue({ directoryEnabled: false })
  document.dispatchEvent(new Event('visibilitychange'))
  await flushPromises()
  finish([profile])
  await flushPromises()
  expect(w.find('.not-found-artists').exists()).toBe(false)
  expect(w.find('.not-found-home-btn').exists()).toBe(true)
})
