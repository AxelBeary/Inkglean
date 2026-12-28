<template>
  <main
    class="showcase-config"
    :class="[`showcase-config--${config.skeleton}`, { 'showcase-config--compact': compact }]"
    :data-showcase-skeleton="config.skeleton"
  >
    <nav
      v-if="config.skeleton === 'brand' && visibleBlocks.length > 1"
      class="showcase-config__chapters"
      :aria-label="$t('showcaseEditor.chapterNavLabel')"
    >
      <a
        v-for="block in visibleBlocks"
        :key="`chap-${block.id}`"
        class="showcase-config__chapter"
        :href="`#sc-block-${block.id}`"
      >
        {{ $t(`editorControlsProto.blockTypes.${block.type}`) }}
      </a>
    </nav>
    <TransitionGroup tag="div" name="sc-block" class="showcase-config__grid">
      <section
        v-for="block in visibleBlocks"
        :id="`sc-block-${block.id}`"
        :key="block.id"
        class="showcase-config__block"
        :class="[
          `showcase-config__block--${block.span}`,
          `showcase-config__block--${block.type}`,
          { 'showcase-config__block--editing': editing }
        ]"
        :data-showcase-block="block.type"
      >
        <div v-if="editing" class="showcase-config__edit-bar" :data-inline-edit="block.type">
          <span class="showcase-config__edit-tag">{{ $t(`editorControlsProto.blockTypes.${block.type}`) }}</span>
          <RouterLink :to="BLOCK_EDIT_TARGETS[block.type].to" class="showcase-config__edit-link">
            {{ $t(BLOCK_EDIT_TARGETS[block.type].labelKey) }}
          </RouterLink>
        </div>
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
    </TransitionGroup>
    <footer class="showcase-config__footer">
      <Disclaimer />
      <ComplianceFooterLinks />
    </footer>
  </main>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { PropType } from 'vue'
import type { PlatformDTO, ShowcaseBlockType, ShowcaseConfig, VisibleArtistProfile } from '../../api/types'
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
  sanitizedRules: { type: String, default: '' },
  editing: { type: Boolean, default: false },
  compact: { type: Boolean, default: false }
})

const KNOWN_TYPES = new Set<ShowcaseBlockType>(['intro', 'gallery', 'pricing', 'contact', 'guestbook'])

const BLOCK_EDIT_TARGETS: Readonly<Record<ShowcaseBlockType, { to: string; labelKey: string }>> = {
  intro: { to: '/settings?tab=showcase', labelKey: 'showcaseEditor.inlineEditIntro' },
  gallery: { to: '/artworks', labelKey: 'showcaseEditor.inlineEditGallery' },
  pricing: { to: '/tiers', labelKey: 'showcaseEditor.inlineEditPricing' },
  contact: { to: '/settings?tab=rules', labelKey: 'showcaseEditor.inlineEditContact' },
  guestbook: { to: '/guestbook', labelKey: 'showcaseEditor.inlineEditGuestbook' }
}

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
const visibleBlocks = computed(() => props.config.blocks.filter(
  block => !block.hidden && KNOWN_TYPES.has(block.type) && (block.type !== 'guestbook' || props.artist.guestbookEnabled !== false)
))
</script>

<style scoped>
.showcase-config {
  display: grid;
  gap: 32px;
  max-width: 1200px;
  margin: 0 auto;
  padding: 48px 24px;
}
.showcase-config__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 32px;
}
.showcase-config--gallery { max-width: 1240px; }
.showcase-config--gallery .showcase-config__grid { gap: 48px; }
.showcase-config--brand { max-width: 920px; }
.showcase-config--brand .showcase-config__grid { gap: 36px; }
.showcase-config--brand .showcase-config__block {
  padding-top: 24px;
  border-top: 1px solid var(--pal-border);
}
.showcase-config--brand .showcase-config__block:first-child.showcase-config__block--full {
  padding-top: 0;
  border-top: 0;
}
.showcase-config--shop { max-width: 1120px; }
.showcase-config--shop .showcase-config__grid { gap: 20px; }
.showcase-config--shop .showcase-config__block {
  padding: 20px;
  border: 1px solid var(--pal-border);
  border-radius: var(--r-l, 12px);
  background: var(--pal-surface);
}
.showcase-config__chapters {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  padding: 8px 12px;
  border: 1px solid var(--pal-border);
  border-radius: var(--r-pill, 999px);
  background: var(--pal-surface);
}
.showcase-config__chapter {
  display: inline-flex;
  align-items: center;
  min-height: 36px;
  padding: 4px 12px;
  border-radius: var(--r-pill, 999px);
  color: var(--pal-text-dim);
  font-size: 13px;
  text-decoration: none;
  transition: background-color var(--dur-fast, 0.15s) var(--ease-out, ease-out),
    color var(--dur-fast, 0.15s) var(--ease-out, ease-out);
}
.showcase-config__chapter:hover {
  background: var(--pal-bg-alt);
  color: var(--pal-text);
}
.showcase-config__chapter:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}
.showcase-config__block {
  min-width: 0;
  scroll-margin-top: calc(var(--showcase-header-h, 52px) + 24px);
}
.showcase-config__block--editing {
  padding: 12px;
  border: 1.5px dashed var(--color-primary);
  border-radius: var(--r-l, 12px);
}
.showcase-config__edit-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 12px;
  padding: 4px 12px;
  border-radius: var(--r-m, 8px);
  background: var(--pal-bg-alt);
  font-size: 12.5px;
}
.showcase-config__edit-tag {
  font-weight: 600;
  color: var(--pal-text-dim);
}
.showcase-config__edit-link {
  display: inline-flex;
  align-items: center;
  min-height: 36px;
  padding: 4px 12px;
  border-radius: var(--r-m, 8px);
  background: var(--color-primary);
  color: #fff;
  font-weight: 600;
  text-decoration: none;
  transition: transform var(--dur-fast, 0.15s) var(--ease-out, ease-out);
}
.showcase-config__edit-link:hover { transform: translateY(-1px); }
.showcase-config__edit-link:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.showcase-config__block--full, .showcase-config__footer { grid-column: 1 / -1; }
.showcase-config__contact {
  display: grid;
  gap: 12px;
  padding: 24px;
  border: 1px solid var(--pal-border);
  border-radius: var(--r-m);
  background: var(--pal-surface);
}
.showcase-config__contact h2 { margin: 0; color: var(--pal-text); }
.showcase-config__contact nav { display: flex; flex-wrap: wrap; gap: 12px; }
.showcase-config__contact a { color: var(--color-primary); }
.showcase-config__footer { display: grid; gap: 16px; }

/* 桌面端手机模拟预览：不依赖视口媒体查询，强制走单列移动排布 */
.showcase-config--compact { gap: 24px; padding: 24px 16px; }
.showcase-config--compact .showcase-config__grid { grid-template-columns: minmax(0, 1fr); gap: 24px; }
.showcase-config--compact .showcase-config__block--half { grid-column: 1; }

/* GPU-composited FLIP reorder & visibility transitions */
.sc-block-move,
.sc-block-enter-active,
.sc-block-leave-active {
  transition: transform var(--dur-mid, 0.25s) var(--ease-out, cubic-bezier(.22, 1, .36, 1)),
    opacity var(--dur-mid, 0.25s) var(--ease-out, cubic-bezier(.22, 1, .36, 1));
}
.sc-block-enter-from,
.sc-block-leave-to {
  opacity: 0;
  transform: translateY(8px);
}
@media (prefers-reduced-motion: reduce) {
  .sc-block-move, .sc-block-enter-active, .sc-block-leave-active, .showcase-config__chapter, .showcase-config__edit-link { transition: none; }
  .showcase-config__edit-link:hover { transform: none; }
}
:global(html[data-reduce-motion]) .sc-block-move,
:global(html[data-reduce-motion]) .sc-block-enter-active,
:global(html[data-reduce-motion]) .sc-block-leave-active,
:global(html[data-reduce-motion]) .showcase-config__chapter,
:global(html[data-reduce-motion]) .showcase-config__edit-link { transition: none; }
:global(html[data-reduce-motion]) .showcase-config__edit-link:hover { transform: none; }
@media (max-width: 720px) {
  .showcase-config { gap: 24px; padding: 24px 16px; }
  .showcase-config__grid { grid-template-columns: minmax(0, 1fr); gap: 24px; }
  .showcase-config__block--half { grid-column: 1; }
}
</style>
