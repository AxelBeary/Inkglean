<template>
  <section v-if="!skipped && (visible || loadError)" class="onboarding-card">
    <template v-if="loadError">
      <span role="alert">{{ $t('onboarding.loadError') }}</span>
      <button type="button" class="ob-retry" @click="load">{{ $t('onboarding.retry') }}</button>
    </template>
    <template v-else>
      <h2>{{ $t('onboarding.title', { name: store.artistName }) }}</h2>
      <p class="ob-subtitle">{{ $t('onboarding.subtitle') }}</p>
      <div class="ob-actions">
        <router-link class="ob-record" to="/orders/new">
          <EditPen aria-hidden="true" />{{ $t('onboarding.record') }}
        </router-link>
        <button type="button" class="ob-shop" :aria-expanded="intent === 'shop'" @click="toggle('shop')">
          {{ $t('onboarding.shop') }}
        </button>
        <button type="button" class="ob-showcase" :aria-expanded="intent === 'showcase'" @click="toggle('showcase')">
          {{ $t('onboarding.showcase') }}
        </button>
      </div>
      <div aria-live="polite">
        <Transition name="ob-expand">
          <div v-if="intent" class="ob-notice">
            <p>{{ $t('onboarding.publicNotice') }}</p>
            <p v-if="intent === 'showcase'">{{ $t('onboarding.showcaseNotice') }}</p>
            <ul v-else>
              <li>{{ artworkDone ? '✓' : '○' }} {{ $t('onboarding.taskArtwork') }}</li>
              <li>{{ tierDone ? '✓' : '○' }} {{ $t('onboarding.taskTier') }}</li>
            </ul>
            <router-link v-if="intent === 'shop'" to="/tiers">{{ $t('onboarding.confirmShop') }}</router-link>
            <router-link v-else to="/artworks">{{ $t('onboarding.confirmShowcase') }}</router-link>
          </div>
        </Transition>
      </div>
      <div class="ob-tools">
        <button type="button" class="ob-demo-btn" @click="openDemoOrder">{{ $t('menu.demoOrder') }}</button>
        <button type="button" class="ob-tour-btn" @click="startTour">{{ $t('onboarding.tourBtn') }}</button>
        <button type="button" class="ob-skip" :disabled="dismissing" @click="skipped = true">{{ $t('onboarding.skip') }}</button>
        <button type="button" class="ob-dismiss" :disabled="dismissing" @click="dismiss">{{ $t('onboarding.dismiss') }}</button>
      </div>
      <p v-if="dismissError" role="alert">{{ $t('onboarding.dismissError') }}</p>
    </template>
  </section>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { useRouter } from 'vue-router'
import { EditPen } from '@element-plus/icons-vue'
import { artistApi } from '../../../api/index'
import type { OnboardingState } from '../../../api/types'
import { useArtistStore } from '../../../stores/artist'
import { trackEvent } from '../../../utils/track'
import { useTour } from '../../../composables/useTour'

const router = useRouter()
const store = useArtistStore()
const tour = useTour()
const state = ref<OnboardingState | null>(null)
const skipped = ref(false)
const dismissing = ref(false)
const dismissError = ref(false)
const loadError = ref(false)
type Intent = 'shop' | 'showcase'
const intent = ref<Intent | null>(null)

function toggle(choice: Intent) {
  intent.value = intent.value === choice ? null : choice
}

// 沿用服务端关闭标记和两项完成条件。跳过只影响本次，分享、记单均不改变开张状态。
const artworkDone = computed(() => state.value?.tasks.find(task => task.key === 'artwork')?.done ?? false)
const tierDone = computed(() => state.value?.tasks.find(task => task.key === 'tier')?.done ?? false)
const visible = computed(() => state.value && !state.value.dismissed && !(artworkDone.value && tierDone.value))

let disposed = false
async function load() {
  loadError.value = false
  try {
    const res = await artistApi.getOnboarding()
    if (disposed) return
    state.value = res
    if (visible.value) trackEvent('onboarding_view', { page: '/dashboard' })
  } catch {
    if (!disposed) loadError.value = true
  }
}

function openDemoOrder() {
  trackEvent('demo_order_open', { from: 'onboarding' })
  void router.push('/tools/demo-order')
}

function startTour() {
  trackEvent('tour_start')
  tour.start()
}

async function dismiss() {
  if (dismissing.value || !state.value) return
  dismissing.value = true
  dismissError.value = false
  try {
    await artistApi.dismissOnboarding()
    state.value = { ...state.value, dismissed: true }
    trackEvent('onboarding_dismiss')
  } catch {
    dismissError.value = true
  } finally {
    dismissing.value = false
  }
}

onMounted(load)
onUnmounted(() => { disposed = true })
</script>

<style scoped>
.onboarding-card {
  min-width: 0;
  padding: 20px 24px 12px;
  background: var(--card);
  border-radius: var(--r-paper);
  box-shadow: var(--sh-2);
  color: var(--ink);
  font-size: calc(var(--font-scale, 1) * 14px);
  line-height: 1.6;
  overflow-wrap: anywhere;
}
h2 { margin: 0; font-size: 1.3em; }
p { margin: 0; }
.ob-subtitle { margin: 4px 0 16px; color: var(--ink2); }
.ob-actions, .ob-tools { display: flex; flex-wrap: wrap; gap: 12px; }
button, a {
  display: inline-flex;
  justify-content: center;
  align-items: center;
  min-height: 44px;
  min-width: 0;
  font: inherit;
  color: var(--hq);
  background: none;
  cursor: pointer;
  padding: 0;
  border: 0;
  text-underline-offset: 3px;
}
.ob-actions > * {
  padding: 8px 16px;
  border-radius: var(--r-m);
  border: 1px solid var(--hq);
  text-decoration: none;
  font-weight: 600;
}
.ob-actions button:hover, .ob-actions button[aria-expanded="true"] { background: var(--hq-t); }
.ob-record { background: var(--hq); color: var(--paper); gap: 8px; }
.ob-record svg { width: 1.15em; height: 1.15em; }
.ob-record:hover { background: var(--hq-d); }
.ob-notice { margin-top: 12px; padding: 12px 16px 4px; background: var(--hq-t); border-radius: var(--r-m); }
.ob-notice ul { margin: 8px 0 0; padding: 0; list-style: none; }
.ob-notice a { font-weight: 600; text-decoration: underline; }
.ob-expand-enter-active,
.ob-expand-leave-active {
  transition: opacity var(--dur-mid, 0.25s) var(--ease-out, cubic-bezier(.22, 1, .36, 1)),
    transform var(--dur-mid, 0.25s) var(--ease-out, cubic-bezier(.22, 1, .36, 1));
}
.ob-expand-enter-from,
.ob-expand-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}
.ob-tools { margin-top: 8px; column-gap: 16px; row-gap: 0; font-size: .93em; }
.ob-tools button { color: var(--ink2); }
.ob-tools button:hover, .ob-retry { text-decoration: underline; }
.ob-retry { margin-inline-start: 12px; }
button:disabled { opacity: .65; cursor: wait; }
:is(button, a):focus-visible { outline: 2px solid var(--hq); outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) {
  .ob-expand-enter-active, .ob-expand-leave-active { transition: none; }
}
:global(html[data-reduce-motion]) .ob-expand-enter-active,
:global(html[data-reduce-motion]) .ob-expand-leave-active { transition: none; }
@media (max-width: 600px) {
  .onboarding-card { padding: 16px 16px 8px; }
  .ob-actions > * { flex: 1 1 40%; padding-inline: 8px; }
  .ob-actions .ob-record { flex-basis: 100%; }
  .ob-tools { justify-content: space-between; column-gap: 8px; }
}
</style>
