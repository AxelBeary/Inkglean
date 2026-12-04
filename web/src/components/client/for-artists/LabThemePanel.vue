<template>
  <!-- 实验室 04：Settings 四套公开主页真实版式 × 五色纸墨主色换装工坊 -->
  <div>
    <div class="set-controls">
      <div class="tpl-row">
        <button
          v-for="tpl in TEMPLATES"
          :key="tpl.id"
          type="button"
          class="tpl-chip"
          :class="{ 'is-active': activeTpl === tpl.id }"
          @click="activeTpl = tpl.id"
        >
          {{ $t(tpl.labelKey) }}
        </button>
      </div>
      <div class="accent-row">
        <span>{{ $t('forArtists.lab.accentLabel') }}</span>
        <button
          v-for="acc in ACCENTS"
          :key="acc.id"
          type="button"
          class="accent-dot"
          :class="[`accent-dot--${acc.id}`, { 'is-active': activeAccent === acc.id }]"
          :aria-label="$t(acc.nameKey)"
          :aria-pressed="activeAccent === acc.id ? 'true' : 'false'"
          @click="activeAccent = acc.id"
        ></button>
      </div>
    </div>

    <div class="tpl-stage" :data-tpl="activeTpl" :data-demo-accent="activeAccent">
      <div>
        <span class="tpl-tag">{{ activeTpl.toUpperCase() }} · {{ $t('common.status.open') }}</span>
        <p class="tpl-title">{{ $t('forArtists.lab.tplPreviewTitle') }}</p>
        <p class="tpl-desc">{{ $t(activeTplObj.descKey) }}</p>
        <span class="tpl-cta-pill">{{ $t('forArtists.lab.tplPreviewCta') }}</span>
      </div>
      <div class="tpl-art-grid" aria-hidden="true">
        <div class="tpl-art">01</div>
        <div class="tpl-art">02</div>
        <div class="tpl-art">03</div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

const TEMPLATES = [
  { id: 'atelier', labelKey: 'forArtists.lab.tplAtelier', descKey: 'forArtists.lab.tplAtelierDesc' },
  { id: 'classic', labelKey: 'forArtists.lab.tplClassic', descKey: 'forArtists.lab.tplClassicDesc' },
  { id: 'gallery', labelKey: 'forArtists.lab.tplGallery', descKey: 'forArtists.lab.tplGalleryDesc' },
  { id: 'folio', labelKey: 'forArtists.lab.tplFolio', descKey: 'forArtists.lab.tplFolioDesc' }
] as const
const ACCENTS = [
  { id: 'teal', nameKey: 'pref.accentNames.teal' },
  { id: 'turquoise', nameKey: 'pref.accentNames.turquoise' },
  { id: 'blue', nameKey: 'pref.accentNames.blue' },
  { id: 'indigo', nameKey: 'pref.accentNames.indigo' },
  { id: 'violet', nameKey: 'pref.accentNames.violet' }
] as const

const activeTpl = ref<'atelier' | 'classic' | 'gallery' | 'folio'>('atelier')
const activeAccent = ref<(typeof ACCENTS)[number]['id']>('teal')
const activeTplObj = computed(() => TEMPLATES.find((x) => x.id === activeTpl.value) ?? TEMPLATES[0])
</script>

<style scoped>
.set-controls { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 16px; }
.tpl-row { display: flex; flex-wrap: wrap; gap: 8px; }
.tpl-chip { min-height: 36px; padding: 0 12px; border-radius: var(--r-line); border: 1px solid var(--portal-line); background: var(--portal-paper); color: var(--portal-ink-soft); font-family: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; }
.tpl-chip.is-active { background: var(--portal-ink); color: var(--portal-paper); border-color: var(--portal-ink); }
.accent-row { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--portal-ink-soft); }
.accent-dot { width: 24px; height: 24px; border-radius: 50%; border: 2px solid transparent; cursor: pointer; transition: transform var(--dur-fast); }
.accent-dot--teal { background: #356B69; }
.accent-dot--turquoise { background: #3F5E80; }
.accent-dot--blue { background: #346edb; }
.accent-dot--indigo { background: #3445db; }
.accent-dot--violet { background: #5E5494; }
.accent-dot.is-active { border-color: var(--portal-ink); transform: scale(1.12); }
.tpl-stage { --acc: #356B69; border-radius: var(--r-card); border: 1px solid var(--portal-line); background: var(--portal-paper); padding: 20px; }
.tpl-stage[data-demo-accent='teal'] { --acc: #356B69; }
.tpl-stage[data-demo-accent='turquoise'] { --acc: #3F5E80; }
.tpl-stage[data-demo-accent='blue'] { --acc: #346edb; }
.tpl-stage[data-demo-accent='indigo'] { --acc: #3445db; }
.tpl-stage[data-demo-accent='violet'] { --acc: #5E5494; }
:global(html.dark) .tpl-stage[data-demo-accent='teal'] { --acc: #8FBDBA; }
:global(html.dark) .tpl-stage[data-demo-accent='turquoise'] { --acc: #7FAAC7; }
:global(html.dark) .tpl-stage[data-demo-accent='blue'] { --acc: #7DA9F2; }
:global(html.dark) .tpl-stage[data-demo-accent='indigo'] { --acc: #8D9AF5; }
:global(html.dark) .tpl-stage[data-demo-accent='violet'] { --acc: #A99FE0; }
.tpl-stage[data-tpl='atelier'] { display: grid; grid-template-columns: 1fr 1.2fr; gap: 20px; align-items: center; }
.tpl-stage[data-tpl='classic'] { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 16px; }
.tpl-stage[data-tpl='gallery'] { display: flex; flex-direction: column; gap: 16px; }
.tpl-stage[data-tpl='folio'] { display: grid; grid-template-columns: 0.75fr 1.25fr; gap: 20px; align-items: stretch; }
.tpl-tag { font-size: 11px; letter-spacing: 0.18em; color: var(--acc); font-weight: 700; }
.tpl-title { margin-top: 8px; font-family: var(--font-display); font-size: 18px; font-weight: 600; color: var(--portal-ink); }
.tpl-desc { margin-top: 8px; font-size: 13px; color: var(--portal-ink-soft); line-height: 1.7; }
.tpl-cta-pill { display: inline-block; margin-top: 12px; padding: 8px 16px; border-radius: var(--r-pill); background: var(--acc); color: var(--portal-paper); font-size: 12.5px; font-weight: 600; }
.tpl-art-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; width: 100%; }
.tpl-stage[data-tpl='gallery'] .tpl-art-grid { grid-template-columns: 1.5fr 1fr 1fr; }
.tpl-art { aspect-ratio: 4 / 3; border-radius: var(--r-ctl); background: linear-gradient(145deg, color-mix(in srgb, var(--acc) 36%, var(--portal-paper2)), color-mix(in srgb, var(--acc) 85%, #161412)); display: grid; place-items: center; color: rgba(255, 255, 255, 0.78); font-size: 12px; font-weight: 600; }
@media (max-width: 900px) { .tpl-stage[data-tpl='atelier'], .tpl-stage[data-tpl='folio'] { grid-template-columns: 1fr; } }
@media (max-width: 768px) { .tpl-chip { min-height: 44px; } }
@media (prefers-reduced-motion: reduce) { .accent-dot { transition-duration: 0.01ms; } }
</style>
