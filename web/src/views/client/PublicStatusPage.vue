<template>
  <!-- REQ-045 §7 / T22：公开服务状态页（只读、零隐私、区分站内自检与站外监测） -->
  <main class="ps-page" :aria-label="t('publicStatus.pageTitle')">
    <div class="ps-shell">
      <header class="ps-head">
        <RouterLink to="/" class="ps-back">{{ t('forArtists.navHome') }}</RouterLink>
        <h1 class="ps-title">{{ t('publicStatus.pageTitle') }}</h1>
        <p class="ps-sub">{{ t('publicStatus.subtitle') }}</p>
      </header>

      <section v-if="loadFailed" class="ps-banner ps-banner--outage" role="alert">
        <div class="ps-banner-text">
          <strong>{{ t('publicStatus.unreachableTitle') }}</strong>
          <p>{{ t('publicStatus.unreachableDesc') }}</p>
        </div>
        <button type="button" class="ps-btn" :disabled="loading" @click="load">
          {{ t('common.loadRetry') }}
        </button>
      </section>

      <template v-else-if="snapshot">
        <section
          class="ps-banner"
          :class="`ps-banner--${snapshot.status}`"
          :data-overall-status="snapshot.status"
          role="status"
        >
          <div class="ps-banner-main">
            <span class="ps-dot" :class="`ps-dot--${snapshot.status}`" aria-hidden="true" />
            <div class="ps-banner-text">
              <strong>{{ t(`publicStatus.overall.${snapshot.status}`) }}</strong>
              <p class="ps-meta">
                <span>{{ t('publicStatus.checkedAt', { time: checkedAtText }) }}</span>
                <span class="ps-freshness" :class="{ 'is-stale': isStale }">
                  {{ isStale ? t('admin.health.staleTag') : t('admin.health.freshTag') }}
                </span>
              </p>
            </div>
          </div>
          <button type="button" class="ps-btn" :disabled="loading" data-ps="refresh" @click="load">
            {{ loading ? t('admin.health.checking') : t('publicStatus.refresh') }}
          </button>
        </section>

        <ul class="ps-list" :aria-label="t('publicStatus.servicesLabel')">
          <li
            v-for="svc in snapshot.services"
            :key="svc.id"
            class="ps-card"
            :data-service-id="svc.id"
            :data-service-status="svc.status"
          >
            <div class="ps-card-info">
              <span class="ps-card-name">{{ t(`publicStatus.services.${svc.id}.name`) }}</span>
              <span class="ps-card-desc">{{ t(`publicStatus.services.${svc.id}.desc`) }}</span>
            </div>
            <div class="ps-card-right">
              <span class="ps-latency">{{ svc.latencyMs }}ms</span>
              <span class="ps-badge" :class="`ps-badge--${svc.status}`">
                {{ t(`publicStatus.state.${svc.status}`) }}
              </span>
            </div>
          </li>
        </ul>

        <p class="ps-scope-note" role="note">{{ t('publicStatus.scopeNote') }}</p>
      </template>

      <div v-else class="ps-loading" role="status">{{ t('admin.health.checking') }}</div>
    </div>
  </main>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { publicStatusApi } from '../../api/modules/site-capabilities'
import type { PublicStatusSnapshot } from '../../api/types'
import { formatDateTime } from '../../utils/datetime'
import { snapshotIsStale, snapshotToMs } from '../../utils/healthPresentation'

const { t } = useI18n()

const snapshot = ref<PublicStatusSnapshot | null>(null)
const loading = ref(false)
const loadFailed = ref(false)
const nowTick = ref(Date.now())

let reqSeq = 0
let timer: ReturnType<typeof setInterval> | null = null

const checkedAtMs = computed(() => snapshotToMs(snapshot.value?.checkedAt ?? null))
const isStale = computed(() => checkedAtMs.value !== null && snapshotIsStale(checkedAtMs.value, nowTick.value))
const checkedAtText = computed(() => (snapshot.value ? formatDateTime(snapshot.value.checkedAt) : ''))

async function load(): Promise<void> {
  const seq = ++reqSeq
  loading.value = true
  loadFailed.value = false
  try {
    const res = await publicStatusApi.get()
    if (seq !== reqSeq) return
    snapshot.value = res
    nowTick.value = Date.now()
  } catch {
    if (seq !== reqSeq) return
    loadFailed.value = true
    snapshot.value = null
  } finally {
    if (seq === reqSeq) loading.value = false
  }
}

onMounted(() => {
  void load()
  timer = setInterval(() => { nowTick.value = Date.now() }, 30_000)
})

onBeforeUnmount(() => {
  ++reqSeq
  if (timer) {
    clearInterval(timer)
    timer = null
  }
})
</script>

<style scoped>
.ps-page {
  min-height: 100vh;
  padding: 32px 16px 48px;
  background: var(--pal-bg, #f7f3eb);
  color: var(--pal-text, #1f2429);
}
.ps-shell {
  max-width: 760px;
  margin: 0 auto;
  display: grid;
  gap: 20px;
}
.ps-head {
  display: grid;
  gap: 8px;
}
.ps-back {
  justify-self: start;
  display: inline-flex;
  align-items: center;
  min-height: 40px;
  padding: 4px 12px;
  border: 1px solid var(--pal-border, #d8cfc0);
  border-radius: var(--r-m, 8px);
  background: var(--pal-surface, #fffdf8);
  color: inherit;
  text-decoration: none;
  font-size: 13px;
  transition: border-color var(--dur-fast, 0.15s) var(--ease-out, ease-out),
    transform var(--dur-fast, 0.15s) var(--ease-out, ease-out);
}
.ps-back:hover { border-color: var(--color-primary, #33526e); transform: translateY(-1px); }
.ps-title { margin: 0; font-size: 24px; font-weight: 700; }
.ps-sub { margin: 0; font-size: 14px; color: var(--pal-text-dim, #59554d); line-height: 1.6; }

.ps-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 16px;
  padding: 16px 20px;
  border: 1px solid var(--pal-border, #d8cfc0);
  border-radius: var(--r-l, 12px);
  background: var(--pal-surface, #fffdf8);
}
.ps-banner--operational { border-color: var(--sq, #2e7d5b); }
.ps-banner--degraded { border-color: var(--th, #b47c1b); }
.ps-banner--outage { border-color: var(--zs, #bc3a2b); }
.ps-banner-main { display: flex; align-items: center; gap: 12px; min-width: 0; }
.ps-banner-text { display: grid; gap: 4px; }
.ps-banner-text p { margin: 0; font-size: 13px; color: var(--pal-text-dim, #59554d); }
.ps-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.ps-freshness {
  padding: 4px 8px;
  border-radius: var(--r-pill, 999px);
  background: var(--pal-bg-alt, #f1eadc);
  font-size: 12px;
}
.ps-freshness.is-stale { background: var(--th-t, #fdf4df); color: var(--th, #8a5a00); font-weight: 600; }

.ps-dot {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  flex: none;
  background: var(--sq, #2e7d5b);
}
.ps-dot--operational { animation: ps-pulse 2.4s var(--ease-out, ease-out) infinite; }
.ps-dot--degraded { background: var(--th, #b47c1b); }
.ps-dot--outage { background: var(--zs, #bc3a2b); }

@keyframes ps-pulse {
  0%, 100% { transform: scale(1); opacity: 1; }
  50% { transform: scale(1.18); opacity: 0.72; }
}

.ps-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 12px;
}
.ps-card {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 20px;
  border: 1px solid var(--pal-border, #d8cfc0);
  border-radius: var(--r-l, 12px);
  background: var(--pal-surface, #fffdf8);
  transition: transform var(--dur-fast, 0.15s) var(--ease-out, ease-out),
    border-color var(--dur-fast, 0.15s) var(--ease-out, ease-out);
}
.ps-card:hover { transform: translateY(-1px); border-color: var(--color-primary, #33526e); }
.ps-card-info { display: grid; gap: 4px; min-width: 0; }
.ps-card-name { font-size: 15px; font-weight: 600; }
.ps-card-desc { font-size: 13px; color: var(--pal-text-dim, #59554d); }
.ps-card-right { display: flex; align-items: center; gap: 12px; }
.ps-latency { font-size: 12px; color: var(--pal-text-dim, #59554d); font-variant-numeric: tabular-nums; }
.ps-badge {
  padding: 4px 12px;
  border-radius: var(--r-pill, 999px);
  font-size: 12px;
  font-weight: 600;
  background: var(--pal-bg-alt, #f1eadc);
}
.ps-badge--operational { background: var(--sq-t, #e6f4ee); color: var(--sq, #2e7d5b); }
.ps-badge--degraded { background: var(--th-t, #fdf4df); color: var(--th, #8a5a00); }
.ps-badge--outage { background: var(--zs-t, #fde8df); color: var(--zs, #bc3a2b); }

.ps-btn {
  min-height: 40px;
  padding: 8px 16px;
  border: 1px solid var(--pal-border, #d8cfc0);
  border-radius: var(--r-m, 8px);
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: transform var(--dur-fast, 0.15s) var(--ease-out, ease-out),
    border-color var(--dur-fast, 0.15s) var(--ease-out, ease-out);
}
.ps-btn:hover:not(:disabled) { border-color: var(--color-primary, #33526e); transform: translateY(-1px); }
.ps-btn:active:not(:disabled) { transform: scale(0.98); }
.ps-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.ps-btn:focus-visible, .ps-back:focus-visible { outline: 2px solid var(--color-primary, #33526e); outline-offset: 2px; }

.ps-scope-note {
  margin: 0;
  padding: 12px 16px;
  border: 1px dashed var(--pal-border, #d8cfc0);
  border-radius: var(--r-m, 8px);
  font-size: 12.5px;
  color: var(--pal-text-dim, #59554d);
  line-height: 1.6;
}
.ps-loading {
  padding: 32px;
  text-align: center;
  color: var(--pal-text-dim, #59554d);
}
@media (prefers-reduced-motion: reduce) {
  .ps-dot--operational { animation: none; }
  .ps-back, .ps-card, .ps-btn { transition: none; }
  .ps-back:hover, .ps-card:hover, .ps-btn:hover:not(:disabled) { transform: none; }
}
:global(html[data-reduce-motion]) .ps-dot--operational { animation: none; }
:global(html[data-reduce-motion]) .ps-back,
:global(html[data-reduce-motion]) .ps-card,
:global(html[data-reduce-motion]) .ps-btn { transition: none; }
:global(html[data-reduce-motion]) .ps-back:hover,
:global(html[data-reduce-motion]) .ps-card:hover,
:global(html[data-reduce-motion]) .ps-btn:hover:not(:disabled) { transform: none; }
</style>
