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
    // brand skeleton exposes chapter links targeting each visible block id
    expect(wrapper.findAll('.showcase-config__chapter').map(a => a.attributes('href'))).toEqual(['#sc-block-g', '#sc-block-i'])
  })

  it('omits unrecognized block types cleanly and only renders chapter nav for brand skeleton', () => {
    const wrapper = mount(ShowcaseConfigRenderer, {
      props: {
        config: {
          v: 1,
          skeleton: 'shop',
          blocks: [
            { id: 'i', type: 'intro', span: 'full', hidden: false },
            { id: 'future', type: 'unknown_future_widget' as unknown as 'intro', span: 'full', hidden: false },
            { id: 'p', type: 'pricing', span: 'full', hidden: false }
          ]
        },
        artist,
        subdomain: 'a'
      },
      global: {
        plugins: [i18n],
        stubs: ['TplHero', 'TplPricingSection', 'Disclaimer', 'ComplianceFooterLinks']
      }
    })

    expect(wrapper.find('.showcase-config__chapters').exists()).toBe(false)
    expect(wrapper.findAll('[data-showcase-block]').map(n => n.attributes('data-showcase-block'))).toEqual(['intro', 'pricing'])
    expect(wrapper.find('[data-inline-edit]').exists()).toBe(false)
  })

  it('renders per-block inline edit links only when editing=true', () => {
    const wrapper = mount(ShowcaseConfigRenderer, {
      props: {
        config: {
          v: 1,
          skeleton: 'gallery',
          blocks: [
            { id: 'i', type: 'intro', span: 'full', hidden: false },
            { id: 'g', type: 'gallery', span: 'half', hidden: false },
            { id: 'p', type: 'pricing', span: 'half', hidden: false }
          ]
        },
        artist,
        subdomain: 'a',
        editing: true
      },
      global: {
        plugins: [i18n],
        stubs: {
          RouterLink: { props: ['to'], template: '<a class="edit-link-stub" :data-to="to"><slot /></a>' },
          TplHero: true, TplGallery: true, TplPricingSection: true, Disclaimer: true, ComplianceFooterLinks: true
        }
      }
    })

    expect(wrapper.findAll('[data-inline-edit]').map(n => n.attributes('data-inline-edit'))).toEqual(['intro', 'gallery', 'pricing'])
    expect(wrapper.findAll('.edit-link-stub').map(n => n.attributes('data-to'))).toEqual([
      '/settings?tab=showcase',
      '/artworks',
      '/tiers'
    ])
  })

  it('applies compact mobile-preview class when compact=true', () => {
    const wrapper = mount(ShowcaseConfigRenderer, {
      props: {
        config: {
          v: 1,
          skeleton: 'gallery',
          blocks: [{ id: 'i', type: 'intro', span: 'half', hidden: false }]
        },
        artist,
        subdomain: 'a',
        compact: true
      },
      global: {
        plugins: [i18n],
        stubs: ['TplHero', 'Disclaimer', 'ComplianceFooterLinks']
      }
    })
    expect(wrapper.classes()).toContain('showcase-config--compact')
  })
})
