import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import ShowcaseConfigRenderer from '../ShowcaseConfigRenderer.vue'
import TplHero from '../../../components/templates/TplHero.vue'
import TplGallery from '../../../components/templates/TplGallery.vue'
import TplAnnouncement from '../../../components/shared/TplAnnouncement.vue'
import type { VisibleArtistProfile } from '../../../api/types'

const i18n = createI18n({ legacy: false, locale: 'en', messages: { en: {} } })
const artist = {
  id: 1, name: 'A', subdomain: 'a', avatar: null, bio: null, status: 'open', templateId: 'classic', paletteId: 'paper',
  customLinks: [], notifyEnabled: false, guestbookEnabled: false, contactQq: null, revisionNote: null, accentColor: null,
  orderTemplateId: 'classic', inspirationTags: [], batchLimit: null, bufferLimit: 0, formalCount: 0, bufferCount: 0,
  slotDisplay: null, effectiveStatus: 'open', monthlyQuota: null, quotaInfo: null, announcement: null, tiers: [], artworks: [], rules: ''
} satisfies VisibleArtistProfile

describe('ShowcaseConfigRenderer', () => {
  it.each([
    ['classic', 'banner', 'masonry'],
    ['gallery', 'fullscreen', 'album'],
    ['atelier', 'fullscreen', 'album'],
    ['folio', 'split', 'masonry'],
    ['dark-gallery', 'fullscreen', 'album'],
    ['single-page', 'split', 'masonry']
  ])('applies %s template presentation to the actual shared components', (templateId, hero, gallery) => {
    const wrapper = mount(ShowcaseConfigRenderer, {
      props: {
        config: { v: 1, skeleton: 'gallery', templateId, blocks: [
          { id: 'i', type: 'intro', span: 'full', hidden: false },
          { id: 'g', type: 'gallery', span: 'full', hidden: false }
        ] },
        artist,
        subdomain: 'a'
      },
      global: { plugins: [i18n], stubs: ['TplHero', 'TplGallery', 'Disclaimer', 'ComplianceFooterLinks'] }
    })
    expect(wrapper.findComponent(TplHero).props('variant')).toBe(hero)
    expect(wrapper.findComponent(TplGallery).props('layout')).toBe(gallery)
  })

  it('falls back to the profile template when the showcase has no template override', () => {
    const wrapper = mount(ShowcaseConfigRenderer, {
      props: {
        config: { v: 1, skeleton: 'gallery', blocks: [{ id: 'i', type: 'intro', span: 'full', hidden: false }] },
        artist: { ...artist, templateId: 'folio' }, subdomain: 'a'
      },
      global: { plugins: [i18n], stubs: ['TplHero', 'Disclaimer', 'ComplianceFooterLinks'] }
    })
    expect(wrapper.findComponent(TplHero).props('variant')).toBe('split')
    expect(wrapper.findComponent(TplAnnouncement).props('artist')).toEqual({ ...artist, templateId: 'folio' })
  })

  it('renders selected skeleton, ordered visible blocks, and configured spans', () => {
    const wrapper = mount(ShowcaseConfigRenderer, {
      props: {
        config: {
          v: 1,
          skeleton: 'brand',
          blocks: [
            { id: 'g', type: 'gallery', span: 'half', hidden: false },
            { id: 'p', type: 'pricing', span: 'full', hidden: true },
            { id: 'i', type: 'intro', span: 'full', hidden: false }
          ]
        },
        artist,
        subdomain: 'a'
      },
      global: {
        plugins: [i18n],
        stubs: ['TplHero', 'TplGallery', 'TplPricingSection', 'TplStatusBadge', 'TplGuestbook', 'Disclaimer', 'ComplianceFooterLinks']
      }
    })

    expect(wrapper.attributes('data-showcase-skeleton')).toBe('brand')
    expect(wrapper.findAll('[data-showcase-block]').map(node => node.attributes('data-showcase-block'))).toEqual(['gallery', 'intro'])
    expect(wrapper.find('[data-showcase-block="gallery"]').classes()).toContain('showcase-config__block--half')
    expect(wrapper.find('[data-showcase-block="intro"]').classes()).toContain('showcase-config__block--full')
    expect(wrapper.find('[data-showcase-block="pricing"]').exists()).toBe(false)
  })
})
