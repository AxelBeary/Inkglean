import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia } from 'pinia'
import ArtistHome from '../ArtistHome.vue'

const mocks = vi.hoisted(() => ({ profile: vi.fn(), owner: false }))
vi.mock('../templates/ArtistHomeClassic.vue', () => ({ __esModule: true, default: { template: '<div class="legacy-template" />' } }))
vi.mock('../../../components/client/OwnerShowcaseDrawer.vue', () => ({ __esModule: true, default: { name: 'OwnerShowcaseDrawer', emits: ['preview-change', 'close'], template: '<div class="drawer" />' } }))
vi.mock('../../../composables/useArtistPublicProfile', () => ({ fetchArtistPublicProfile: mocks.profile }))
vi.mock('../../../composables/usePublicViewer', async () => {
  const { ref } = await import('vue')
  return { usePublicViewer: () => ({ viewer: ref(mocks.owner ? { id: 1, subdomain: 'alice' } : null), workbench: ref('/dashboard') }) }
})
vi.mock('../../../composables/useDirectoryCapability', () => ({ useDirectoryCapability: () => ({ enabled: false, state: 'ready', refresh: vi.fn() }) }))
vi.mock('../../../composables/usePalette', () => ({ usePalette: vi.fn() }))
vi.mock('../../../composables/useArtistAccent', () => ({ useArtistAccent: vi.fn() }))
vi.mock('vue-router', () => ({ useRoute: () => ({ params: { subdomain: 'alice' }, query: {} }), useRouter: () => ({ replace: vi.fn() }) }))
vi.mock('../../../api/index', () => ({ artistPublicApi: {
  getWorkflow: vi.fn().mockResolvedValue({ stages: [] }), getPublicStyles: vi.fn().mockResolvedValue([]),
  getPublicGallery: vi.fn().mockResolvedValue({ artworks: [], filterSizes: [] }), getPlatforms: vi.fn().mockResolvedValue([])
} }))

const published = { v: 1, skeleton: 'brand', blocks: [] }
const draft = { v: 1, skeleton: 'shop', blocks: [] }
const profile = { id: 1, name: 'Alice', subdomain: 'alice', status: 'open', templateId: 'classic', tiers: [], artworks: [], rules: '' }
const render = () => mount(ArtistHome, { global: {
  plugins: [createPinia(), createI18n({ legacy: false, locale: 'en', messages: { en: {} }, missingWarn: false, fallbackWarn: false })],
  directives: { loading: () => {} },
  stubs: {
    RouterLink: true, ClientFloatingActions: true,
    ShowcaseConfigRenderer: { props: ['config'], template: '<div class="renderer" :data-skeleton="config.skeleton" />' },
  }
} })

beforeEach(() => { mocks.owner = false; mocks.profile.mockResolvedValue(profile) })

describe('ArtistHome showcase configuration', () => {
  it('keeps legacy templates for profiles without published showcase configuration', async () => {
    const wrapper = render()
    await flushPromises()
    expect(wrapper.find('.renderer').exists()).toBe(false)
    expect(wrapper.find('.legacy-template').exists()).toBe(true)
  })

  it('renders published configuration for visitors', async () => {
    mocks.profile.mockResolvedValue({ ...profile, showcaseConfig: published })
    const wrapper = render()
    await flushPromises()
    expect(wrapper.find('.renderer').attributes('data-skeleton')).toBe('brand')
  })

  it('previews the owner draft and clears it when closing the inline editor', async () => {
    mocks.owner = true
    mocks.profile.mockResolvedValue({ ...profile, showcaseConfig: published })
    const wrapper = render()
    await flushPromises()
    await wrapper.find('.owner-inline-toggle').trigger('click')
    await flushPromises()
    wrapper.findComponent({ name: 'OwnerShowcaseDrawer' }).vm.$emit('preview-change', draft)
    await flushPromises()
    expect(wrapper.find('.renderer').attributes('data-skeleton')).toBe('shop')
    await wrapper.find('.owner-inline-toggle').trigger('click')
    expect(wrapper.find('.renderer').attributes('data-skeleton')).toBe('brand')
  })
})
