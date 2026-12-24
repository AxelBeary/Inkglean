<template>
  <main class="showcase-config" :class="`showcase-config--${config.skeleton}`" :data-showcase-skeleton="config.skeleton">
    <section
      v-for="block in visibleBlocks"
      :key="block.id"
      class="showcase-config__block"
      :class="[`showcase-config__block--${block.span}`, `showcase-config__block--${block.type}`]"
      :data-showcase-block="block.type"
    >
      <template v-if="block.type === 'intro'">
        <TplHero :artist="artist" :artworks="artworks" :subdomain="subdomain" :platforms="platforms" :variant="presentation.hero" />
        <TplAnnouncement :artist="artist" />
      </template>
      <TplGallery v-else-if="block.type === 'gallery'" :artworks="galleryArtworks" :gallery="gallery" :subdomain="subdomain" :layout="presentation.gallery" />
      <TplPricingSection
        v-else-if="block.type === 'pricing'"
        :styles="styles" :tiers="tiers" :workflow-stages="workflowStages"
        :revision-note="artist.revisionNote ?? undefined" :subdomain="subdomain" :artist="artist"
      />
      <section v-else-if="block.type === 'contact'" class="showcase-config__contact">
        <TplRules v-if="rules" :rules="rules" :sanitized-rules="sanitizedRules" />
        <TplStatusBadge :status="artist.status" :slot-display="artist.slotDisplay" />
        <nav v-if="footerLinks.length" :aria-label="$t('showcaseNav.label')">
          <a v-for="link in footerLinks" :key="link.key" :href="link.url" target="_blank" rel="noopener noreferrer">
            {{ link.label }}
          </a>
        </nav>
      </section>
      <TplGuestbook v-else-if="block.type === 'guestbook'" :subdomain="subdomain" theme="card" :enabled="artist.guestbookEnabled !== false" />
    </section>
    <footer class="showcase-config__footer">
      <Disclaimer />
      <ComplianceFooterLinks />
    </footer>
  </main>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { PropType } from 'vue'
import type { PlatformDTO, ShowcaseConfig, VisibleArtistProfile } from '../../api/types'
import type { HeroArtworkLike, GalleryArtworkLike, PricingStyleLike, PricingTierLike, WorkflowStageLike } from './templates/types'
import { useArtistData } from '../../composables/useArtistData'
import TplHero from '../../components/templates/TplHero.vue'
import TplGallery from '../../components/templates/TplGallery.vue'
import TplPricingSection from '../../components/templates/TplPricingSection.vue'
import TplStatusBadge from '../../components/templates/TplStatusBadge.vue'
import TplRules from '../../components/templates/TplRules.vue'
import TplGuestbook from '../../components/shared/TplGuestbook.vue'
import TplAnnouncement from '../../components/shared/TplAnnouncement.vue'
import Disclaimer from '../../components/Disclaimer.vue'
import ComplianceFooterLinks from '../../components/client/ComplianceFooterLinks.vue'

const props = defineProps({
  config: { type: Object as PropType<ShowcaseConfig>, required: true },
  artist: { type: Object as PropType<VisibleArtistProfile>, required: true },
  artworks: { type: Array as PropType<HeroArtworkLike[]>, default: () => [] },
  styles: { type: Array as PropType<PricingStyleLike[]>, default: () => [] },
  tiers: { type: Array as PropType<PricingTierLike[]>, default: () => [] },
  workflowStages: { type: Array as PropType<WorkflowStageLike[]>, default: () => [] },
  subdomain: { type: String, required: true },
  gallery: { type: Object, default: null },
  platforms: { type: Array as PropType<PlatformDTO[]>, default: () => [] },
  rules: { type: String, default: '' },
  sanitizedRules: { type: String, default: '' }
})

const { footerLinks, galleryArtworks: rawGalleryArtworks } = useArtistData(props)
const PRESENTATIONS = {
  classic: { hero: 'banner', gallery: 'masonry' },
  gallery: { hero: 'fullscreen', gallery: 'album' },
  atelier: { hero: 'fullscreen', gallery: 'album' },
  folio: { hero: 'split', gallery: undefined }
} as const
const LEGACY_TEMPLATES: Record<string, keyof typeof PRESENTATIONS> = {
  default: 'classic', 'dark-gallery': 'gallery', 'single-page': 'folio'
}
const presentation = computed(() => {
  const template = props.config.templateId || props.artist.templateId
  const id = LEGACY_TEMPLATES[template] ?? template
  return PRESENTATIONS[id as keyof typeof PRESENTATIONS] ?? PRESENTATIONS.classic
})
const galleryArtworks = computed(() => rawGalleryArtworks.value as GalleryArtworkLike[])
const visibleBlocks = computed(() => props.config.blocks.filter(block => !block.hidden && (block.type !== 'guestbook' || props.artist.guestbookEnabled !== false)))
</script>

<style scoped>
.showcase-config { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: clamp(20px, 4vw, 48px); max-width: 1200px; margin: 0 auto; padding: clamp(20px, 5vw, 64px) 24px; }
.showcase-config--gallery { gap: clamp(28px, 5vw, 64px); }
.showcase-config--brand { max-width: 920px; }
.showcase-config--shop { max-width: 1080px; }
.showcase-config__block { min-width: 0; }
.showcase-config__block--full, .showcase-config__footer { grid-column: 1 / -1; }
.showcase-config__contact { display: grid; gap: 12px; padding: 24px; border: 1px solid var(--pal-border); border-radius: var(--r-m); background: var(--pal-surface); }
.showcase-config__contact h2 { margin: 0; color: var(--pal-text); }
.showcase-config__contact nav { display: flex; flex-wrap: wrap; gap: 12px; }
.showcase-config__contact a { color: var(--color-primary); }
.showcase-config__footer { display: grid; gap: 16px; }
@media (max-width: 720px) { .showcase-config { grid-template-columns: minmax(0, 1fr); } .showcase-config__block--half { grid-column: 1; } }
</style>
