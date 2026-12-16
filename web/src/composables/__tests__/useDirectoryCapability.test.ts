import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, reactive } from 'vue'
import { createI18n } from 'vue-i18n'
import { createPinia } from 'pinia'
import { useDirectoryCapability } from '../useDirectoryCapability'
import { siteCapabilitiesApi } from '../../api/modules/site-capabilities'
import { readArtistListCache, writeArtistListCache, clearArtistListCache } from '../../utils/artist-list-cache'
import ArtistDirectory from '../../views/client/ArtistDirectory.vue'
import zhCN from '../../locales/zh-CN'

const mock = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), list: vi.fn(), gallery: vi.fn() }))
vi.mock('../../api/modules/http', () => ({ getJson: mock.get, putJson: mock.put }))
vi.mock('../../api/index', () => ({
  authApi: { me: vi.fn().mockResolvedValue({ loggedIn: false }) },
  artistPublicApi: { getAll: mock.list, getPublicGallery: mock.gallery }
}))
vi.mock('vue-router', () => ({
  useRoute: () => reactive({ path: '/artists', fullPath: '/artists', query: {}, hash: '' }),
  useRouter: () => ({ push: vi.fn().mockResolvedValue(undefined), replace: vi.fn().mockResolvedValue(undefined), back: vi.fn().mockResolvedValue(undefined) })
}))

enableAutoUnmount(afterEach)
const pause = () => new Promise(resolve => setTimeout(resolve, 5))
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
function harness(path?: () => string) {
  return mount(defineComponent({
    setup() {
      const capability = useDirectoryCapability(path)
      return () => h('button', { onClick: capability.refresh }, capability.state.value)
    }
  }))
}
function persisted() {
  const event = new Event('pageshow')
  Object.defineProperty(event, 'persisted', { value: true })
  window.dispatchEvent(event)
}
async function settled() { await flushPromises(); await pause() }

beforeEach(async () => {
  await pause()
  mock.get.mockReset().mockResolvedValue({ directoryEnabled: true })
  mock.put.mockReset()
  mock.list.mockReset().mockResolvedValue([])
  mock.gallery.mockReset().mockResolvedValue({ artworks: [], filterSizes: [] })
  sessionStorage.clear()
  clearArtistListCache()
})
afterEach(() => vi.restoreAllMocks())

describe('目录能力真实请求与组件生命周期', () => {
  it('两个目的地共用在途请求，旧页卸载后新页仍收到响应', async () => {
    const request = deferred<{ directoryEnabled: boolean }>()
    mock.get.mockReturnValueOnce(request.promise)
    const first = harness()
    const second = harness()
    first.unmount()
    expect(mock.get).toHaveBeenCalledTimes(1)
    request.resolve({ directoryEnabled: true })
    await settled()
    expect(second.text()).toBe('enabled')
    second.unmount()
    const third = harness()
    await settled()
    expect(mock.get).toHaveBeenCalledTimes(2)
    expect(third.text()).toBe('enabled')
  })

  it.each([false, true])('pageshow 与 visibilitychange 合并一次，立即完成=%s', async immediate => {
    const page = harness()
    await settled()
    const request = deferred<{ directoryEnabled: boolean }>()
    if (!immediate) mock.get.mockReturnValueOnce(request.promise)
    persisted()
    await flushPromises()
    document.dispatchEvent(new Event('visibilitychange'))
    expect(mock.get).toHaveBeenCalledTimes(2)
    request.resolve({ directoryEnabled: false })
    await settled()
    expect(page.text()).toBe(immediate ? 'enabled' : 'disabled')
    document.dispatchEvent(new Event('visibilitychange'))
    await settled()
    expect(mock.get).toHaveBeenCalledTimes(3)
  })

  it('同一常驻工作台内切页和离场不重复核验，重新进入仍核验', async () => {
    const route = reactive({ path: '/dashboard' })
    const page = harness(() => route.path)
    await settled()
    route.path = '/orders'
    await settled()
    route.path = '/queue'
    await settled()
    route.path = '/artist/alice'
    await settled()
    expect(mock.get).toHaveBeenCalledTimes(1)
    page.unmount()
    harness(() => route.path)
    await settled()
    expect(mock.get).toHaveBeenCalledTimes(2)
  })

  it.each(['late true', 'late error'])('管理员关闭立即清理全部缓存，%s 不重新放开', async completion => {
    const old = deferred<{ directoryEnabled: boolean }>()
    const page = harness()
    await settled()
    for (const key of ['ig:list', 'ig:leave', 'ig:list-scroll']) sessionStorage.setItem(key, 'fixture')
    writeArtistListCache([])
    mock.get.mockReturnValueOnce(old.promise)
    await page.trigger('click')
    expect(page.text()).toBe('checking')
    mock.put.mockResolvedValueOnce({ directoryEnabled: false })
    await siteCapabilitiesApi.update(false)
    await flushPromises()
    expect(page.text()).toBe('disabled')
    expect(readArtistListCache()).toBeNull()
    for (const key of ['ig:list', 'ig:leave', 'ig:list-scroll']) expect(sessionStorage.getItem(key)).toBeNull()
    if (completion === 'late true') old.resolve({ directoryEnabled: true })
    else old.reject(new Error('old failure'))
    await settled()
    expect(page.text()).toBe('disabled')
    mock.get.mockResolvedValueOnce({ directoryEnabled: false })
    const next = harness()
    await settled()
    expect(next.text()).toBe('disabled')
    expect(mock.get).toHaveBeenCalledTimes(3)
  })

  it('隐藏及非持久化 pageshow 不核验，错误关闭入口且可以重试', async () => {
    const page = harness()
    await settled()
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('pageshow'))
    await settled()
    expect(mock.get).toHaveBeenCalledTimes(1)
    mock.get.mockRejectedValueOnce(new Error('rate limited'))
    await page.trigger('click')
    await settled()
    expect(page.text()).toBe('error')
    await page.trigger('click')
    await settled()
    expect(page.text()).toBe('enabled')
    expect(mock.get).toHaveBeenCalledTimes(3)
  })

  it('真实目录入口在管理员关闭后清列表及预览，重开后重新取列表', async () => {
    mock.list.mockResolvedValue([{ id: 1, subdomain: 'alice', name: 'Alice', status: 'open', customLinks: [] }])
    const page = mount(ArtistDirectory, { global: {
      plugins: [createPinia(), createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': zhCN } })],
      stubs: { ClientFloatingActions: true, RouterLink: { template: '<a><slot /></a>' } }
    } })
    await settled()
    expect(page.findAll('.card')).toHaveLength(1)
    await page.get('.card-actions button').trigger('click')
    await flushPromises()
    expect(page.find('.peek-panel').exists()).toBe(true)
    mock.put.mockResolvedValueOnce({ directoryEnabled: false })
    await siteCapabilitiesApi.update(false)
    await settled()
    expect(page.findAll('.card')).toHaveLength(0)
    expect(page.find('.peek-panel').exists()).toBe(false)
    expect(page.text()).toContain(zhCN.showcaseNav.disabled)
    mock.put.mockResolvedValueOnce({ directoryEnabled: true })
    await siteCapabilitiesApi.update(true)
    await settled()
    expect(mock.list).toHaveBeenCalledTimes(2)
    expect(page.findAll('.card')).toHaveLength(1)
  })
})
