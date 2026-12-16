<template>
  <!-- 主页下半场悬浮毛玻璃导航条（滚出首屏后丝滑滑入，带顶部阅读进度细线） -->
  <header
    class="portal-float-nav"
    :class="{ 'is-visible': visible }"
    :style="{ '--scroll-progress': progress }"
    :aria-hidden="!visible ? 'true' : undefined"
    :inert="!visible"
  >
    <div class="pfn-bar">
      <a href="#top" class="pfn-brand" @click.prevent="scrollToTop">
        {{ $t('portal.brand') }}<em>{{ $t('portal.brandLatin') }}</em>
      </a>
      <nav class="pfn-links" :aria-label="$t('portal.floatNav.label')">
        <a
          v-if="directoryEnabled"
          href="#showcase"
          class="pfn-link"
          :class="{ 'is-active': activeSection === 'showcase' }"
          @click.prevent="jumpTo('showcase')"
        >
          {{ $t('portal.floatNav.showcase') }}
        </a>
        <a
          href="#why"
          class="pfn-link"
          :class="{ 'is-active': activeSection === 'why' }"
          @click.prevent="jumpTo('why')"
        >
          {{ $t('portal.floatNav.why') }}
        </a>
        <a
          href="#oss"
          class="pfn-link"
          :class="{ 'is-active': activeSection === 'oss' }"
          @click.prevent="jumpTo('oss')"
        >
          {{ $t('portal.floatNav.oss') }}
        </a>
      </nav>
      <div class="pfn-actions">
        <router-link class="pfn-pill pfn-pill--ghost" to="/for-artists">
          {{ $t('portal.floatNav.forArtists') }}
        </router-link>
        <router-link v-if="directoryEnabled" class="pfn-pill pfn-pill--ink" to="/artists">
          {{ $t('portal.floatNav.artists') }}
        </router-link>
      </div>
      <div class="pfn-progress" aria-hidden="true"></div>
    </div>
  </header>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'

const visible = ref(false)
const progress = ref('0')
defineProps<{ directoryEnabled: boolean }>()
const activeSection = ref<'showcase' | 'why' | 'oss'>('showcase')

let rafId = 0

function updateOnScroll(): void {
  if (rafId) return
  let finishedSync = false
  const id = window.requestAnimationFrame(() => {
    rafId = 0
    finishedSync = true
    const y = window.scrollY || window.pageYOffset || 0
    const heroEl = document.querySelector('.portal-split') as HTMLElement | null
    const heroH = heroEl ? heroEl.offsetHeight : 640
    visible.value = y > heroH * 0.62

    const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight)
    progress.value = Math.min(1, Math.max(0, y / maxScroll)).toFixed(4)

    const ids: Array<'showcase' | 'why' | 'oss'> = ['showcase', 'why', 'oss']
    let current: 'showcase' | 'why' | 'oss' = 'showcase'
    for (const idItem of ids) {
      const el = document.getElementById(idItem)
      if (el && el.getBoundingClientRect().top <= 180) current = idItem
    }
    activeSection.value = current
  })
  if (!finishedSync) rafId = id
}

function scrollToTop(): void {
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' })
}

function jumpTo(id: string): void {
  const el = document.getElementById(id)
  if (!el) return
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
}

onMounted(() => {
  window.addEventListener('scroll', updateOnScroll, { passive: true })
  window.addEventListener('resize', updateOnScroll, { passive: true })
  updateOnScroll()
})

onUnmounted(() => {
  window.removeEventListener('scroll', updateOnScroll)
  window.removeEventListener('resize', updateOnScroll)
  if (rafId) window.cancelAnimationFrame(rafId)
})
</script>

<style scoped>
.portal-float-nav {
  position: fixed;
  top: 12px;
  left: 50%;
  z-index: 80;
  width: min(1000px, calc(100% - 24px));
  transform: translate3d(-50%, -130%, 0);
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transition:
    transform 0.44s var(--ease-out, cubic-bezier(0.22, 1, 0.36, 1)),
    opacity 0.32s var(--ease-out, cubic-bezier(0.22, 1, 0.36, 1)),
    visibility 0s linear 0.36s;
}
.portal-float-nav.is-visible {
  transform: translate3d(-50%, 0, 0);
  opacity: 1;
  visibility: visible;
  pointer-events: auto;
  transition:
    transform 0.44s var(--ease-out, cubic-bezier(0.22, 1, 0.36, 1)),
    opacity 0.32s var(--ease-out, cubic-bezier(0.22, 1, 0.36, 1)),
    visibility 0s linear 0s;
}
.pfn-bar {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  height: 56px;
  padding: 0 12px 0 20px;
  border-radius: var(--r-pill);
  background: color-mix(in srgb, var(--paper, var(--bg-page)) 88%, transparent);
  backdrop-filter: blur(14px) saturate(1.3);
  -webkit-backdrop-filter: blur(14px) saturate(1.3);
  border: 1px solid var(--line, var(--border-color));
  box-shadow: var(--shadow-pop);
  overflow: hidden;
}
.pfn-progress {
  position: absolute;
  left: 0;
  bottom: 0;
  height: 2px;
  width: 100%;
  transform-origin: left center;
  transform: scaleX(var(--scroll-progress, 0));
  background: linear-gradient(90deg, var(--color-danger) 0%, var(--color-primary) 100%);
  pointer-events: none;
}
.pfn-brand {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-family: var(--font-display);
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.24em;
  color: var(--ink, var(--text-primary));
  text-decoration: none;
  white-space: nowrap;
}
.pfn-brand em {
  font-style: normal;
  font-family: var(--font-body);
  font-size: 10px;
  letter-spacing: 0.18em;
  color: var(--ink-soft, var(--text-secondary));
  font-weight: 500;
}
.pfn-links {
  display: flex;
  align-items: center;
  gap: 4px;
}
.pfn-link {
  padding: 8px 12px;
  border-radius: var(--r-pill);
  font-size: 13px;
  color: var(--ink-soft, var(--text-secondary));
  text-decoration: none;
  white-space: nowrap;
  transition: color var(--dur-fast), background-color var(--dur-fast);
}
.pfn-link:hover,
.pfn-link.is-active {
  color: var(--ink, var(--text-primary));
  background: color-mix(in srgb, var(--ink, var(--text-primary)) 6%, transparent);
}
.pfn-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.pfn-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 36px;
  padding: 0 16px;
  border-radius: var(--r-pill);
  font-size: 12.5px;
  font-weight: 600;
  text-decoration: none;
  white-space: nowrap;
  transition: background-color var(--dur-fast), color var(--dur-fast), border-color var(--dur-fast), transform 0.12s;
}
.pfn-pill:active { transform: scale(0.97); }
.pfn-pill--ghost {
  border: 1px solid var(--border-color-strong);
  color: var(--ink, var(--text-primary));
}
.pfn-pill--ghost:hover { border-color: var(--ink, var(--text-primary)); }
.pfn-pill--ink {
  background: var(--ink, var(--text-primary));
  color: var(--paper, var(--bg-card));
}
.pfn-pill--ink:hover {
  background: var(--color-danger);
  color: var(--paper, var(--bg-card));
}

@media (max-width: 780px) {
  .pfn-links { display: none; }
  .pfn-brand em { display: none; }
  .pfn-pill { min-height: 44px; }
}
@media (max-width: 380px) {
  .pfn-pill--ghost { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .portal-float-nav,
  .pfn-link,
  .pfn-pill {
    transition-duration: 0.01ms;
  }
}
</style>
