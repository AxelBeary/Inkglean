import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia } from 'pinia'
import ArtistHome from '../ArtistHome.vue'

const mocks = vi.hoisted(() => ({
  profile: vi.fn(), accent: vi.fn(), owner: false, query: {} as Record<string, string | string[]>,
  setViewer: null as ((value: { id: number; subdomain: string } | null) => void) | null
}))
vi.mock('../templates/ArtistHomeClassic.vue', () => ({ __esModule: true, default: { template: '<div class="legacy-template" />' } }))
vi.mock('../../../components/client/OwnerShowcaseDrawer.vue', () => ({ __esModule: true, default: { name: 'OwnerShowcaseDrawer', emits: ['preview-change', 'viewport-change', 'status-updated', 'published', 'close'], template: '<div class="drawer" />' } }))
vi.mock('../../../composables/useArtistPublicProfile', () => ({ fetchArtistPublicProfile: mocks.profile }))
vi.mock('../../../composables/usePublicViewer', async () => {
  const { ref } = await import('vue')
  return { usePublicViewer: () => {
    const viewer = ref(mocks.owner ? { id: 1, subdomain: 'alice' } : null)
    mocks.setViewer = value => { viewer.value = value }
    return { viewer, workbench: ref('/dashboard') }
  } }
})
vi.mock('../../../composables/useDirectoryCapability', () => ({ useDirectoryCapability: () => ({ enabled: false, state: 'ready', refresh: vi.fn() }) }))
vi.mock('../../../composables/usePalette', () => ({ usePalette: vi.fn() }))
vi.mock('../../../composables/useArtistAccent', () => ({ useArtistAccent: mocks.accent }))
vi.mock('vue-router', () => ({ useRoute: () => ({ params: { subdomain: 'alice' }, query: mocks.query }), useRouter: () => ({ replace: vi.fn() }) }))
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
    ShowcaseConfigRenderer: { name: 'ShowcaseConfigRenderer', props: ['config', 'artist'], template: '<div class="renderer" :data-skeleton="config.skeleton" :data-template="config.templateId" :data-status="artist.status" />' },
  }
} })

beforeEach(() => { mocks.owner = false; mocks.query = {}; mocks.setViewer = null; mocks.accent.mockReset(); mocks.profile.mockReset().mockResolvedValue(profile) })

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

  it('clears an unsaved draft preview when viewer verification temporarily disappears', async () => {
    mocks.owner = true
    mocks.profile.mockResolvedValue({ ...profile, showcaseConfig: published })
    const wrapper = render()
    await flushPromises()
    await wrapper.find('.owner-inline-toggle').trigger('click')
    await flushPromises()
    wrapper.findComponent({ name: 'OwnerShowcaseDrawer' }).vm.$emit('preview-change', draft)
    await flushPromises()
    expect(wrapper.find('.renderer').attributes('data-skeleton')).toBe('shop')

    mocks.setViewer?.(null)
    await flushPromises()
    expect(wrapper.find('.drawer').exists()).toBe(false)
    expect(wrapper.find('.renderer').attributes('data-skeleton')).toBe('brand')

    mocks.setViewer?.({ id: 1, subdomain: 'alice' })
    await flushPromises()
    expect(wrapper.find('.drawer').exists()).toBe(true)
    expect(wrapper.find('.renderer').attributes('data-skeleton')).toBe('brand')
  })

  it('preserves an explicit null accent while previewing an owner draft', async () => {
    mocks.owner = true
    mocks.profile.mockResolvedValue({ ...profile, accentColor: '#123456', showcaseConfig: { ...published, accentColor: '#abcdef' } })
    const wrapper = render()
    await flushPromises()
    await wrapper.find('.owner-inline-toggle').trigger('click')
    await flushPromises()
    wrapper.findComponent({ name: 'OwnerShowcaseDrawer' }).vm.$emit('preview-change', { ...draft, accentColor: null })
    await flushPromises()
    const [artistAccent, urlAccent] = mocks.accent.mock.calls[0]
    expect(artistAccent.value).toBe(null)
    expect(urlAccent.value).toBe(null)
  })

  it.each([
    { accentColor: undefined, expected: '#123456' },
    { accentColor: null, expected: null }
  ])('uses profile fallback only for an undefined showcase accent $accentColor', async ({ accentColor, expected }) => {
    mocks.profile.mockResolvedValue({ ...profile, accentColor: '#123456', showcaseConfig: { ...published, accentColor } })
    const wrapper = render()
    await flushPromises()
    expect(mocks.accent.mock.calls[0][0].value).toBe(expected)
    wrapper.unmount()
  })

  it.each([
    ['open', 'break', 'break'],
    ['break', 'open', 'full']
  ])('refreshes derived state after owner status changes from %s to %s', async (previous, next, effectiveStatus) => {
    mocks.owner = true
    mocks.profile.mockResolvedValueOnce({ ...profile, status: previous, effectiveStatus: previous, showcaseConfig: published })
      .mockResolvedValue({ ...profile, status: next, effectiveStatus, slotDisplay: 'updated', showcaseConfig: published })
    const wrapper = render()
    await flushPromises()
    await wrapper.find('.owner-inline-toggle').trigger('click')
    await flushPromises()
    wrapper.findComponent({ name: 'OwnerShowcaseDrawer' }).vm.$emit('status-updated', next)
    await flushPromises()
    expect(mocks.profile).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.renderer').attributes('data-status')).toBe(effectiveStatus)
    expect(wrapper.findComponent({ name: 'ShowcaseConfigRenderer' }).props('artist')).toMatchObject({ slotDisplay: 'updated' })
  })

  it('hides the showcase immediately when the owner switches to hidden', async () => {
    mocks.owner = true
    mocks.profile.mockResolvedValue({ ...profile, showcaseConfig: published })
    const wrapper = render()
    await flushPromises()
    await wrapper.find('.owner-inline-toggle').trigger('click')
    await flushPromises()
    wrapper.findComponent({ name: 'OwnerShowcaseDrawer' }).vm.$emit('status-updated', 'hidden')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.renderer').exists()).toBe(false)
    expect(wrapper.find('.hidden-state').exists()).toBe(true)
    expect(mocks.profile).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['folio', 'folio'],
    ['dark-gallery', 'gallery'],
    ['single-page', 'folio'],
    ['default', 'classic']
  ])('applies settings preview %s before the published template', async (preview, expected) => {
    mocks.query = { _tpl: preview }
    const saved = { ...published, templateId: 'atelier' }
    mocks.profile.mockResolvedValue({ ...profile, showcaseConfig: saved })
    const wrapper = render()
    await flushPromises()
    expect(wrapper.find('.renderer').attributes('data-template')).toBe(expected)
    expect(saved.templateId).toBe('atelier')
  })

  it('applies the validated settings preview before the owner draft template', async () => {
    mocks.owner = true
    mocks.query = { _tpl: 'folio' }
    mocks.profile.mockResolvedValue({ ...profile, showcaseConfig: { ...published, templateId: 'classic' } })
    const wrapper = render()
    await flushPromises()
    await wrapper.find('.owner-inline-toggle').trigger('click')
    await flushPromises()
    wrapper.findComponent({ name: 'OwnerShowcaseDrawer' }).vm.$emit('preview-change', { ...draft, templateId: 'gallery' })
    await flushPromises()
    expect(wrapper.find('.renderer').attributes('data-template')).toBe('folio')
  })

  it.each([{ preview: 'unknown' }, { preview: ['folio', 'gallery'] }])('ignores invalid template preview $preview', async ({ preview }) => {
    mocks.query = { _tpl: preview }
    mocks.profile.mockResolvedValue({ ...profile, showcaseConfig: { ...published, templateId: 'atelier' } })
    const wrapper = render()
    await flushPromises()
    expect(wrapper.find('.renderer').attributes('data-template')).toBe('atelier')
  })

  it('toggles mobile preview viewport frame for owner and resets when closing drawer or entering buyer view', async () => {
    mocks.owner = true
    mocks.profile.mockResolvedValue({ ...profile, showcaseConfig: published })
    const wrapper = render()
    await flushPromises()
    await wrapper.find('.owner-inline-toggle').trigger('click')
    await flushPromises()
    expect(wrapper.find('.showcase-stage').attributes('data-preview-viewport')).toBe('desktop')

    wrapper.findComponent({ name: 'OwnerShowcaseDrawer' }).vm.$emit('viewport-change', 'mobile')
    await flushPromises()
    expect(wrapper.find('.showcase-stage').attributes('data-preview-viewport')).toBe('mobile')
    expect(wrapper.find('.showcase-stage__hint').exists()).toBe(true)

    await wrapper.find('.owner-inline-toggle').trigger('click')
    await flushPromises()
    expect(wrapper.find('.showcase-stage').attributes('data-preview-viewport')).toBe('desktop')
    expect(wrapper.find('.showcase-stage__hint').exists()).toBe(false)
  })

  it('applies emitted published showcase immediately while profile reload is in flight (no flash-back)', async () => {
    mocks.owner = true
    const deferred: { resolve?: (value: unknown) => void } = {}
    mocks.profile
      .mockResolvedValueOnce({ ...profile, showcaseConfig: published })
      .mockImplementationOnce(() => new Promise(resolve => { deferred.resolve = resolve }))

    const wrapper = render()
    await flushPromises()
    await wrapper.find('.owner-inline-toggle').trigger('click')
    await flushPromises()

    const drawer = wrapper.findComponent({ name: 'OwnerShowcaseDrawer' })
    drawer.vm.$emit('preview-change', draft)
    await flushPromises()
    expect(wrapper.find('.renderer').attributes('data-skeleton')).toBe('shop')

    // Emit published while reload is still pending -> renderer must stay on 'shop', never flash back to 'brand'
    drawer.vm.$emit('published', draft)
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.renderer').attributes('data-skeleton')).toBe('shop')

    deferred.resolve?.({ ...profile, showcaseConfig: draft })
    await flushPromises()
    expect(wrapper.find('.renderer').attributes('data-skeleton')).toBe('shop')
    wrapper.unmount()
  })
})
