import { computed, getCurrentInstance, inject, onMounted, onUnmounted, ref } from 'vue'
import * as vueRouter from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { useI18n } from 'vue-i18n'
import { artistApi } from '../api/index'
import type { ArtistShowcaseState, ShowcaseConfig, ShowcaseHistoryEntry } from '../api/types'
import { captureSession } from '../api/modules/session-ownership'
import { createDefaultBlocks } from '../components/client/showcase-preview/editor-controls/blockEditorModel'

const LEGACY_TEMPLATES: Record<string, string> = {
  default: 'classic', 'dark-gallery': 'gallery', 'single-page': 'folio'
}

function editorConfig(source: ShowcaseConfig | null, defaults: Partial<ShowcaseConfig>): ShowcaseConfig {
  const config = { ...defaults, ...source }
  return {
    ...config,
    v: 1,
    skeleton: config.skeleton ?? 'gallery',
    blocks: (source?.blocks ?? createDefaultBlocks()).map(block => ({
      id: block.id,
      type: block.type as ShowcaseConfig['blocks'][number]['type'],
      span: block.span,
      hidden: block.hidden
    })),
    ...(config.templateId ? { templateId: LEGACY_TEMPLATES[config.templateId] ?? config.templateId } : {})
  }
}

function copyConfig(config: ShowcaseConfig): ShowcaseConfig {
  return { ...config, blocks: config.blocks.map(block => ({ ...block })) }
}

/** Both editing surfaces share one loaded snapshot and one optimistic write boundary. */
export function useShowcaseEditor(defaults: () => Partial<ShowcaseConfig> = () => ({})) {
  const { t } = useI18n()
  const instance = getCurrentInstance()
  const config = ref<ShowcaseConfig>(editorConfig(null, defaults()))
  const hasDraft = ref(false)
  const history = ref<ShowcaseHistoryEntry[]>([])
  const loading = ref(true)
  const ready = ref(false)
  const busy = ref(false)
  const error = ref<'load' | 'save' | 'publish' | 'conflict' | null>(null)
  const revision = ref<string>()
  const baseline = ref(JSON.stringify(config.value))
  const dirty = computed(() => JSON.stringify(config.value) !== baseline.value)
  const editable = computed(() => ready.value && !loading.value && !busy.value && error.value !== 'conflict')
  const preview = computed(() => hasDraft.value || dirty.value ? config.value : null)
  let loadedSession: ReturnType<typeof captureSession> | null = null
  let disposed = false
  let request = 0
  let removeRouteGuard: (() => void) | null = null

  async function confirmDiscardChanges(): Promise<boolean> {
    if (!dirty.value) return true
    try {
      await ElMessageBox.confirm(t('showcaseEditor.unsavedLeaveTip'), t('showcaseEditor.unsavedLeaveTitle'), {
        type: 'warning',
        confirmButtonText: t('common.confirm'),
        cancelButtonText: t('common.cancel')
      })
      return true
    } catch {
      return false
    }
  }

  function onBeforeUnload(e: BeforeUnloadEvent): void {
    if (!dirty.value) return
    e.preventDefault()
    e.returnValue = ''
  }

  function applyState(state: ArtistShowcaseState): void {
    config.value = editorConfig(state.draft ?? state.published, defaults())
    baseline.value = JSON.stringify(config.value)
    hasDraft.value = state.hasDraft
    history.value = state.history ?? []
    revision.value = state.revision
    ready.value = true
    error.value = null
  }

  async function load(): Promise<void> {
    if (busy.value) return
    const id = ++request
    const session = captureSession()
    loading.value = true
    ready.value = false
    error.value = null
    try {
      const state = await artistApi.getShowcase()
      if (disposed || id !== request || !session.sameWorkbench()) return
      applyState(state)
      loadedSession = session
    } catch {
      if (!disposed && id === request && session.sameWorkbench()) error.value = 'load'
    } finally {
      if (!disposed && id === request) loading.value = false
    }
  }

  function update(patch: Partial<ShowcaseConfig>): void {
    if (editable.value && loadedSession?.sameWorkbench()) config.value = copyConfig({ ...config.value, ...patch })
  }

  async function write(action: 'save' | 'publish' | 'discard' | 'restore', historyId?: string): Promise<ArtistShowcaseState | null> {
    if (!editable.value) return null
    if (!loadedSession?.sameWorkbench()) {
      ready.value = false
      error.value = 'load'
      return null
    }
    const id = ++request
    const session = captureSession()
    const payload = copyConfig(config.value)
    busy.value = true
    error.value = null
    try {
      const state = action === 'save'
        ? await artistApi.saveShowcaseDraft(payload, revision.value)
        : action === 'publish'
          ? await artistApi.publishShowcase(payload, revision.value)
          : action === 'restore'
            ? await artistApi.restoreShowcaseHistory(historyId ?? '', revision.value)
            : await artistApi.discardShowcaseDraft(revision.value)
      if (disposed || id !== request || !session.sameWorkbench()) return null
      applyState(state)
      const toastKey = action === 'save'
        ? 'showcaseEditor.draftSaved'
        : action === 'publish'
          ? 'showcaseEditor.published'
          : action === 'restore'
            ? 'showcaseEditor.historyRestored'
            : 'showcaseEditor.discarded'
      ElMessage.success(t(toastKey))
      return state
    } catch (cause) {
      if (disposed || id !== request || !session.sameWorkbench()) return null
      error.value = cause && typeof cause === 'object' && 'status' in cause && cause.status === 409
        ? 'conflict' : action === 'publish' ? 'publish' : 'save'
      return null
    } finally {
      if (!disposed && id === request) busy.value = false
    }
  }

  // 组件级 onBeforeRouteLeave 早于全局 router.beforeEach 执行，避免用户取消离开时
  // 全局路由守卫已先调用 leaveArtistScope() 摘掉工作台主题属性
  const hasKey = Object.prototype.hasOwnProperty.call(vueRouter, 'matchedRouteKey')
  const hasLeaveHook = Object.prototype.hasOwnProperty.call(vueRouter, 'onBeforeRouteLeave')
  const matchedKey = hasKey ? vueRouter.matchedRouteKey : undefined
  const registerLeave = hasLeaveHook ? vueRouter.onBeforeRouteLeave : undefined
  const hasMatchedRoute = Boolean(matchedKey && inject(matchedKey, null))
  if (hasMatchedRoute && typeof registerLeave === 'function') {
    registerLeave(async (to, from) => {
      if (!dirty.value || to.fullPath === from.fullPath) return true
      return confirmDiscardChanges()
    })
  } else {
    const router = instance?.proxy?.$router
    if (router && typeof router.beforeEach === 'function') {
      removeRouteGuard = router.beforeEach(async (to, from) => {
        if (!dirty.value || to.fullPath === from.fullPath) return true
        return confirmDiscardChanges()
      })
    }
  }

  onMounted(() => {
    window.addEventListener('beforeunload', onBeforeUnload)
    void load()
  })
  onUnmounted(() => {
    disposed = true
    ++request
    window.removeEventListener('beforeunload', onBeforeUnload)
    removeRouteGuard?.()
    removeRouteGuard = null
  })

  return {
    config, hasDraft, history, loading, busy, ready, error, dirty, editable, preview,
    load, update, confirmDiscardChanges,
    saveDraft: () => write('save'),
    publish: () => write('publish'),
    discard: () => write('discard'),
    restoreHistory: (historyId: string) => write('restore', historyId)
  }
}
