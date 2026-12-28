<template>
  <div ref="rootEl" class="artist-home" :class="{ 'has-preview': isPreview }">
    <header ref="headerEl" class="showcase-header">
      <nav class="showcase-links" :aria-label="$t('showcaseNav.label')">
        <template v-if="viewer && !buyerView">
          <RouterLink :to="workbench">{{ $t('showcaseNav.workbench') }}</RouterLink>
          <RouterLink :to="'/artist/' + viewer.subdomain" :class="{ current: isOwner }">{{ $t('showcaseNav.mine') }}</RouterLink>
        </template>
        <RouterLink v-else to="/">{{ $t('forArtists.navHome') }}</RouterLink>
        <ArtistBackToDirectory v-if="enabled" :subdomain="subdomain" />
        <button v-else-if="state === 'error'" type="button" @click="refresh">{{ $t('showcaseNav.retry') }}</button>
        <template v-if="isOwner && buyerView">
          <button type="button" @click="buyerRequested = false">{{ $t('showcaseNav.exitBuyer') }}</button>
        </template>
      </nav>
      <div v-if="isPreview" ref="bannerEl" class="preview-banner">{{ $t('artistHome.previewBanner') }}</div>
      <div v-if="isOwner && !buyerView" class="showcase-links owner-actions">
        <strong>{{ $t(artist?.status === 'hidden' ? 'showcaseNav.hidden' : 'showcaseNav.owner') }}</strong>
        <RouterLink to="/settings?tab=showcase">{{ $t('showcaseNav.edit') }}</RouterLink>
        <template v-if="artist?.status !== 'hidden'">
          <button type="button" @click="viewAsBuyer">{{ $t('showcaseNav.buyer') }}</button>
          <button type="button" @click="copyPublicLink">{{ $t('showcaseNav.copy') }}</button>
        </template>
      </div>
      <div v-if="isOwner && !buyerView" class="showcase-links owner-inline-bar">
        <button type="button" class="owner-inline-toggle" @click="toggleInlineEditor">
          {{ $t(inlineEditorOpen ? 'showcaseEditor.closeBtn' : 'showcaseEditor.openBtn') }}
        </button>
        <span v-if="activeDraft" class="owner-draft-hint">{{ $t('showcaseEditor.draftPreviewHint') }}</span>
      </div>
      <div v-if="workUnavailable" class="showcase-links" role="status">
        {{ $t('showcaseNav.unavailable') }}
        <RouterLink :to="'/artist/' + subdomain">{{ $t('showcaseNav.viewShop') }}</RouterLink>
      </div>
    </header>
    <Transition name="ose-reveal">
      <OwnerShowcaseDrawer
        v-if="isOwner && !buyerView && inlineEditorOpen && artist"
        ref="ownerDrawerRef"
        :status="artist.status"
        :template-id="(artist as VisibleArtistProfile).templateId || 'classic'"
        :palette-id="(artist as VisibleArtistProfile).paletteId || 'paper'"
        :accent-color="(artist as VisibleArtistProfile).accentColor ?? null"
        :viewport="previewViewport"
        @close="closeInlineEditor"
        @status-updated="onOwnerStatusUpdated"
        @preview-change="draftPreview = $event"
        @viewport-change="previewViewport = $event"
        @published="onOwnerShowcasePublished"
        @dirty-change="drawerDirty = $event"
      />
    </Transition>
    <div v-if="loading" v-loading="loading" class="hidden-state"></div>
    <!-- UI-8: hidden 状态 — 友好提示页，不渲染模板 -->
    <div v-else-if="artist?.status === 'hidden'" class="hidden-state">
      <p>{{ $t('artistHome.hidden') }}</p>
    </div>
    <div
      v-else-if="artist"
      class="showcase-stage"
      :class="{ 'showcase-stage--mobile': mobilePreviewActive }"
      :data-preview-viewport="mobilePreviewActive ? 'mobile' : 'desktop'"
    >
      <p v-if="mobilePreviewActive" class="showcase-stage__hint">{{ $t('showcaseEditor.mobileFrameHint') }}</p>
      <ShowcaseConfigRenderer
        v-if="effectiveShowcaseConfig"
        :config="effectiveShowcaseConfig"
        :artist="displayArtist as VisibleArtistProfile"
        :tiers="pricingTiers"
        :styles="styles"
        :artworks="artworks"
        :workflow-stages="workflowStages"
        :subdomain="subdomain"
        :gallery="galleryData"
        :platforms="platforms"
        :rules="rules"
        :sanitized-rules="sanitizedRules"
        :editing="isOwner && !buyerView && inlineEditorOpen"
        :compact="mobilePreviewActive"
      />
      <component
        v-else
        :is="templateComponent"
        :artist="displayArtist"
        :tiers="tiers"
        :styles="styles"
        :artworks="artworks"
        :rules="rules"
        :workflow-stages="workflowStages"
        :subdomain="subdomain"
        :sanitized-rules="sanitizedRules"
        :gallery="galleryData"
        :platforms="platforms"
        :gallery-loading="galleryLoading"
      />
    </div>
    <!-- 波 M：分块接口失败统一占位（淡墨提示 + 重试，不整页破） -->
    <div v-if="hasSectionErrors" class="section-error-banner" role="alert">
      <p>{{ $t('artistHome.sectionLoadFailed') }}</p>
      <el-button type="primary" size="small" @click="retryFailedSections">{{ $t('common.loadRetry') }}</el-button>
    </div>
    <!-- 波 M 空态限定修复（v104 竖屏实测抓修）：条件链被上方独立 v-if（分块占位）打断，
         v-else-if 只接 hasSectionErrors；异步模板数据晚于 loading=false 到达时，
         空态与已渲染模板会同时出现。K1-11：!artist 时 artist?.status !== 'hidden' 恒真，
         删死分支；「无画师」已隐含非隐藏（隐藏态走上方 banner），保持真失败才显示 -->
    <div v-if="!loading && !artist && !hasSectionErrors" class="empty-state">
      <p>{{ $t('artistHome.loadFailed') }}</p>
      <el-button @click="loadProfile()">{{ $t('common.loadRetry') }}</el-button>
    </div>
    <!-- #55/61: 客户端统一浮窗（4 模板共用，CTA 避让由模板 inject 同步） -->
    <ClientFloatingActions v-if="artist && artist.status !== 'hidden'" :raised="ctaRaised" />
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, provide, onMounted, onUnmounted, watch, defineAsyncComponent } from 'vue'
import type { Component } from 'vue'
import type { PricingTierLike } from './templates/types'
import { useDirectoryCapability } from '../../composables/useDirectoryCapability'
import { usePublicViewer } from '../../composables/usePublicViewer'
import { linkedWorkKey } from '../../composables/linkedWork'
import { useRoute, useRouter } from 'vue-router'
import { artistPublicApi } from '../../api/index'
import type { ArtistPublicProfile, ArtistStatus, VisibleArtistProfile, Artwork, PublicGalleryArtwork, PlatformDTO, PublicArtStyle, PublicGalleryResult, ShowcaseConfig, WorkflowStageDTO } from '../../api/types'
import { fetchArtistPublicProfile } from '../../composables/useArtistPublicProfile'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useI18n } from 'vue-i18n'
import { sanitizeHtml } from '../../utils/sanitize'
import { usePalette } from '../../composables/usePalette'
import { useArtistAccent } from '../../composables/useArtistAccent'
import ClientFloatingActions from '../../components/client/ClientFloatingActions.vue'
import ArtistBackToDirectory from '../../components/client/ArtistBackToDirectory.vue'
const OwnerShowcaseDrawer = defineAsyncComponent(() => import('../../components/client/OwnerShowcaseDrawer.vue'))
const ShowcaseConfigRenderer = defineAsyncComponent(() => import('./ShowcaseConfigRenderer.vue'))

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const { viewer, workbench } = usePublicViewer()
const { enabled, state, refresh } = useDirectoryCapability()
const subdomain = route.params.subdomain as string

const TEMPLATES: Record<string, Component> = {
  classic: defineAsyncComponent(() => import('./templates/ArtistHomeClassic.vue')),
  gallery: defineAsyncComponent(() => import('./templates/ArtistHomeGallery.vue')),
  folio: defineAsyncComponent(() => import('./templates/ArtistHomeFolio.vue')),
  atelier: defineAsyncComponent(() => import('./templates/ArtistHomeAtelier.vue'))
}
const LEGACY_TEMPLATE_MAP: Record<string, string> = {
  default: 'classic',
  'dark-gallery': 'gallery',
  'single-page': 'folio'
}

const artist = ref<ArtistPublicProfile | null>(null)
const isOwner = computed(() => !!viewer.value && viewer.value.id === artist.value?.id
  && viewer.value.subdomain === artist.value.subdomain && viewer.value.subdomain === subdomain)
const buyerRequested = ref(false)
const inlineEditorOpen = ref(false)
const drawerDirty = ref(false)
const ownerDrawerRef = ref<{ confirmDiscardChanges?: () => Promise<boolean> } | null>(null)
const draftPreview = ref<ShowcaseConfig | null>(null)
const previewViewport = ref<'desktop' | 'mobile'>('desktop')
// 标签页重新可见时会短暂清空核验结果。同一位画师核验通过后仍处于买家视角。
const buyerView = computed(() => isOwner.value && buyerRequested.value)
const mobilePreviewActive = computed(() => isOwner.value && !buyerView.value && inlineEditorOpen.value && previewViewport.value === 'mobile')
const activeDraft = computed<ShowcaseConfig | null>(() => (isOwner.value && !buyerView.value ? draftPreview.value : null))
const effectiveShowcaseConfig = computed<ShowcaseConfig | null>(() => {
  const config = activeDraft.value ?? (artist.value && 'showcaseConfig' in artist.value ? artist.value.showcaseConfig ?? null : null)
  return config && previewTpl.value ? { ...config, templateId: previewTpl.value } : config
})
watch(viewer, current => {
  if (!current) {
    draftPreview.value = null
    previewViewport.value = 'desktop'
    return
  }
  if (!isOwner.value) {
    buyerRequested.value = false
    inlineEditorOpen.value = false
    drawerDirty.value = false
    draftPreview.value = null
    previewViewport.value = 'desktop'
  }
})

function onOwnerStatusUpdated(nextStatus: ArtistStatus) {
  if (!artist.value) return
  if (nextStatus === 'hidden') {
    artist.value = { id: artist.value.id, name: artist.value.name, subdomain: artist.value.subdomain, status: 'hidden' }
    return
  }
  void loadProfile()
}

function onOwnerShowcasePublished(publishedConfig?: ShowcaseConfig) {
  if (publishedConfig && artist.value && artist.value.status !== 'hidden') {
    const current = artist.value as VisibleArtistProfile
    artist.value = {
      ...current,
      showcaseConfig: publishedConfig,
      ...(publishedConfig.templateId ? { templateId: publishedConfig.templateId } : {}),
      ...(publishedConfig.paletteId ? { paletteId: publishedConfig.paletteId } : {}),
      ...(publishedConfig.accentColor !== undefined ? { accentColor: publishedConfig.accentColor } : {})
    }
  }
  draftPreview.value = null
  void loadProfile({ silent: true })
}

function closeInlineEditor() {
  inlineEditorOpen.value = false
  drawerDirty.value = false
  draftPreview.value = null
  previewViewport.value = 'desktop'
}

async function toggleInlineEditor() {
  if (!inlineEditorOpen.value) {
    inlineEditorOpen.value = true
    return
  }
  if (drawerDirty.value) {
    if (typeof ownerDrawerRef.value?.confirmDiscardChanges === 'function') {
      if (!(await ownerDrawerRef.value.confirmDiscardChanges())) return
    } else {
      try {
        await ElMessageBox.confirm(t('showcaseEditor.unsavedLeaveTip'), t('showcaseEditor.unsavedLeaveTitle'), {
          type: 'warning',
          confirmButtonText: t('common.confirm'),
          cancelButtonText: t('common.cancel')
        })
      } catch {
        return
      }
    }
  }
  closeInlineEditor()
}

async function viewAsBuyer() {
  if (isPreview.value) await router.replace('/artist/' + subdomain)
  if (isOwner.value) {
    buyerRequested.value = true
    previewViewport.value = 'desktop'
  }
}
async function copyPublicLink() {
  const link = window.location.origin + '/artist/' + subdomain
  try {
    await navigator.clipboard.writeText(link)
    ElMessage.success(t('quickAction.copied'))
  } catch {
    ElMessage.warning(link)
  }
}

const tiers = ref<unknown[]>([])
const pricingTiers = computed(() => tiers.value as PricingTierLike[])
const styles = ref<PublicArtStyle[]>([]) // v0.32 REQ-023 Phase3: 画风列表（GET /public/styles/:subdomain）
const artworks = ref<Array<Artwork | PublicGalleryArtwork>>([])
const rules = ref('')
const workflowStages = ref<WorkflowStageDTO[]>([])
// v0.35 联调：画廊数据走独立端点 GET /public/gallery/:subdomain
// （artworks 带 size_tags/description + filterSizes 筛选档位；F6 真实数据源）
const galleryData = ref<PublicGalleryResult>({ artworks: [], filterSizes: [] })
// 波 M：画廊端点请求中标记（Gallery 模板首载骨架占位用；失败/成功均复位）
const galleryLoading = ref(true)
// REQ-022 F2: 社交平台列表（页脚链接平台名/图标渲染用；静默失败走「其他」兜底）
const platforms = ref<PlatformDTO[]>([])
const loading = ref(true)

const sanitizedRules = computed(() => sanitizeHtml(rules.value))

// 波 M：workflow/pricing/styles/gallery/platforms 各自失败标记（统一占位 + 可重试）
const sectionErrors = reactive({ workflow: false, styles: false, gallery: false, platforms: false })
// 深链只认已完成的公开画廊。分块失败留给重试，不能用旧资料替代已下架作品。
const linkedWork = computed(() => {
  const raw = route.query.work
  if (raw === undefined || galleryLoading.value || sectionErrors.gallery) return null
  const id = typeof raw === 'string' && /^[1-9]\d*$/.test(raw) ? Number(raw) : NaN
  return Number.isSafeInteger(id) && galleryData.value.artworks.some(work => work.id === id) ? id : 0
})
const workUnavailable = computed(() => linkedWork.value === 0)
provide(linkedWorkKey, linkedWork)
const hasSectionErrors = computed(() => Object.values(sectionErrors).some(Boolean))

// #54: effectiveStatus 适配——额度耗尽时后端返回 effectiveStatus='full'，前端覆盖 status
// 向后兼容：字段缺失时 fallback 原始 status，4 模板零改动
const displayArtist = computed(() => {
  const a = artist.value as VisibleArtistProfile | null
  if (!a) return a
  if (a.effectiveStatus && a.effectiveStatus !== a.status) {
    return { ...a, status: a.effectiveStatus }
  }
  return a
})

// ─── R50: 预览参数（_tpl/_pal/_accent 只覆盖渲染层，不碰数据层；单点分支，不扩散到模板内部） ───
const previewTpl = computed(() => {
  const raw = route.query._tpl
  if (typeof raw !== 'string') return null
  const id = LEGACY_TEMPLATE_MAP[raw] ?? raw
  return Object.hasOwn(TEMPLATES, id) ? id : null
})
const previewPal = computed(() => route.query._pal || null)
const previewAccent = computed(() => {
  const value = route.query._accent
  return Array.isArray(value) ? value[0] || null : typeof value === 'string' ? value : null
})
const isPreview = computed(() => !!(previewTpl.value || previewPal.value || previewAccent.value))

// #57 跟进：横幅高度随文案与断点变（英文窄屏折两行 ≈57px），40px 硬编码会把导航/移动菜单压进横幅。
// 实测高度写回 CSS 变量，CSS 里的 40px 只作首帧估计，导航与移动端菜单都只读该变量。
const rootEl = ref<HTMLElement | null>(null)
const headerEl = ref<HTMLElement | null>(null)
const bannerEl = ref<HTMLElement | null>(null)
let bannerRo: ResizeObserver | null = null

function syncBannerHeight() {
  rootEl.value?.style.setProperty('--showcase-header-h', `${headerEl.value?.offsetHeight ?? 0}px`)
  rootEl.value?.style.setProperty('--preview-banner-h', `${bannerEl.value?.offsetHeight ?? 0}px`)
}

function watchBanner() {
  bannerRo?.disconnect()
  bannerRo = null
  syncBannerHeight()
  if (!headerEl.value || typeof ResizeObserver === 'undefined') return
  bannerRo = new ResizeObserver(syncBannerHeight)
  bannerRo.observe(headerEl.value)
}

onMounted(watchBanner)
watch(isPreview, watchBanner, { flush: 'post' })
onUnmounted(() => {
  bannerRo?.disconnect()
  bannerRo = null
})

const paletteId = computed(() =>
  (previewPal.value as string | null)
  || effectiveShowcaseConfig.value?.paletteId
  || (artist.value as VisibleArtistProfile | null)?.paletteId
  || 'paper'
)

// 配色系统：根据画师 paletteId 设置 html[data-palette]，卸载时清理
usePalette(paletteId)

// #55/61: 浮窗 CTA 避让——模板 inject 后同步 ctaVisible
const ctaRaised = ref(false)
provide('ctaRaised', ctaRaised)

// R49: 画师强调色在主页、下单和查单保持一致；离开公开流程时恢复访客当前偏好。
const artistAccent = computed(() => {
  const accent = effectiveShowcaseConfig.value?.accentColor
  return accent !== undefined ? accent : (artist.value as VisibleArtistProfile | null)?.accentColor
})
useArtistAccent(artistAccent, previewAccent)

const templateComponent = computed(() => {
  const raw = (previewTpl.value || activeDraft.value?.templateId || (artist.value as VisibleArtistProfile | null)?.templateId || 'classic') as string
  const id = LEGACY_TEMPLATE_MAP[raw] || raw
  return TEMPLATES[id] || TEMPLATES.classic
})

onMounted(() => { void loadProfile() })
async function loadProfile(options?: { silent?: boolean }) {
  const silent = options?.silent === true
  if (!silent) loading.value = true
  try {
    const data = await fetchArtistPublicProfile(subdomain)
    artist.value = data
    // UI-8 hidden 态：只渲染友好提示页，分块端点（workflow/styles/gallery/platforms）对 hidden
    // 一律 404（isArtistHomeInvisible），继续加载必全红并点亮「部分内容加载失败」横幅，
    // 与 hidden 提示同屏自相矛盾（N1 侦察抓出的既存 wart）——直接跳过。
    if (data.status === 'hidden') return
    const profile = data as VisibleArtistProfile
    tiers.value = profile.tiers || []
    artworks.value = profile.artworks || []
    rules.value = profile.rules || ''
    // 波 M：5 个分块接口并行加载，各自失败标记 + 统一占位（不整页破）
    loadSection('workflow')
    loadSection('styles')
    loadSection('gallery')
    loadSection('platforms')
  } catch (err) {
    ElMessage.error(err instanceof Error && err.message ? err.message : t('artistHome.loadFailed'))
  } finally {
    loading.value = false
  }
}

type SectionKey = 'workflow' | 'styles' | 'gallery' | 'platforms'

/** 波 M：单个分块接口加载（成功清失败标记；失败仅标记，由占位条提供重试） */
async function loadSection(key: SectionKey) {
  if (key === 'gallery') galleryLoading.value = true
  sectionErrors[key] = false
  try {
    if (key === 'workflow') {
      const res = await artistPublicApi.getWorkflow(subdomain)
      workflowStages.value = res.stages || []
    } else if (key === 'styles') {
      // v0.32 REQ-023 Phase3: 加载画风列表（失败走旧模型兜底）
      // v0.35 联调：sizes 已自带 image/artwork_image_path/description/work_days（F3 真实数据源），直读
      styles.value = (await artistPublicApi.getPublicStyles(subdomain)) || []
    } else if (key === 'gallery') {
      // v0.35 联调 F6: 画廊专用端点（artworks 带 size_tags/description + filterSizes 筛选档位）
      const res = await artistPublicApi.getPublicGallery(subdomain)
      galleryData.value = { artworks: res?.artworks || [], filterSizes: res?.filterSizes || [] }
      const originals = new Map(artworks.value.map(work => [work.id, work]))
      artworks.value = galleryData.value.artworks.map(work => ({ ...originals.get(work.id), ...work }))
    } else if (key === 'platforms') {
      // REQ-022 F2: 平台列表（页脚渲染用，失败 → footerLinks 走「其他」兜底）
      const res = await artistPublicApi.getPlatforms()
      platforms.value = Array.isArray(res) ? res : []
    }
  } catch {
    sectionErrors[key] = true
  } finally {
    if (key === 'gallery') galleryLoading.value = false
  }
}

/** 波 M：重试所有失败的分块接口（并行） */
function retryFailedSections() {
  (Object.keys(sectionErrors) as SectionKey[]).filter(k => sectionErrors[k]).forEach(loadSection)
}
</script>

<style scoped>
.artist-home {
  min-height: 100vh;
  background: var(--bg-page);
  /* K1（波2，灰沼教训）：换肤即时切换，页面根不挂主题变量过渡 */
}
.empty-state {
  display: flex; align-items: center; justify-content: center;
  min-height: 50vh; color: var(--text-secondary); font-size: 16px;
}
/* 波 M：分块接口失败占位（淡墨提示，克制居中，不整页破） */
.section-error-banner {
  margin: 24px auto; max-width: 480px; padding: 16px 20px; text-align: center;
  background: var(--bg-card); border: 1px solid var(--border-color);
  border-radius: var(--el-border-radius-base);
}
.section-error-banner p { margin: 0 0 12px; color: var(--text-secondary); font-size: 13px; }
/* UI-8: hidden 状态提示 */
.hidden-state {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  min-height: 60vh; color: var(--text-secondary); font-size: 16px; gap: 12px;
}
.showcase-header {
  position: sticky;
  top: 0;
  z-index: 200;
  background: var(--pal-surface);
  border-bottom: 1px solid var(--pal-border);
}
.showcase-links {
  display: flex; align-items: center; justify-content: center; flex-wrap: wrap;
  gap: 4px 8px; padding: 4px 8px; font-size: 14px; color: var(--pal-text);
}
.showcase-links :deep(a), .showcase-links button {
  display: inline-flex; align-items: center; min-height: 44px; padding: 0 8px;
  font: inherit; color: inherit; background: transparent; border: 0; cursor: pointer; text-decoration: none;
}
.showcase-links :deep(a:hover), .showcase-links button:hover, .showcase-links .current {
  text-decoration: underline; text-underline-offset: 4px;
}
.owner-actions { background: var(--pal-bg-alt); }
.owner-actions a { font-weight: 600; }
.preview-banner {
  padding: 8px 16px; text-align: center;
  background: var(--pal-bg-alt); color: var(--pal-text);
  font-size: 14px; font-weight: 600;
}
.artist-home :deep(.folio-nav) { top: var(--showcase-header-h, 52px); }
.artist-home :deep(.folio section[id]) { scroll-margin-top: calc(var(--showcase-header-h, 52px) + 72px); }

.ose-reveal-enter-active,
.ose-reveal-leave-active {
  transition: opacity var(--dur-mid, 0.25s) var(--ease-out, cubic-bezier(.22, 1, .36, 1)),
    transform var(--dur-mid, 0.25s) var(--ease-out, cubic-bezier(.22, 1, .36, 1));
}
.ose-reveal-enter-from,
.ose-reveal-leave-to {
  opacity: 0;
  transform: translateY(-10px) scale(0.99);
}

.showcase-stage { min-width: 0; }
.showcase-stage--mobile {
  max-width: 390px;
  margin: 16px auto 32px;
  border: 2px solid var(--pal-border, #d8cfc0);
  border-radius: var(--r-l, 16px);
  overflow: hidden;
  box-shadow: var(--sh-2, 0 12px 32px rgba(0, 0, 0, 0.1));
}
.showcase-stage__hint {
  margin: 0;
  padding: 8px 12px;
  text-align: center;
  font-size: 12px;
  background: var(--pal-bg-alt, #f1eadc);
  color: var(--pal-text-dim, #59554d);
  border-bottom: 1px solid var(--pal-border, #d8cfc0);
}
@media (prefers-reduced-motion: reduce) {
  .ose-reveal-enter-active, .ose-reveal-leave-active { transition: none; }
}
:global(html[data-reduce-motion]) .ose-reveal-enter-active,
:global(html[data-reduce-motion]) .ose-reveal-leave-active { transition: none; }
</style>
