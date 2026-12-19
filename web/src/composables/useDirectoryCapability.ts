import { computed, onMounted, onUnmounted, ref } from 'vue'
import { siteCapabilitiesApi } from '../api/modules/site-capabilities'
import { clearArtistListCache } from '../utils/artist-list-cache'
import { clearDirectoryMemory } from '../utils/navMemory'

export function clearDirectoryCache() {
  clearArtistListCache()
  clearDirectoryMemory()
}

// 公开目的地挂载、标签恢复均核验。后台布局常驻，内部业务切页沿用本次核验，
// 各业务接口仍独立鉴权。保留路径参数兼容布局调用，离开后再进入由挂载重验。
// 不持久化允许状态，目录内部筛选与预览不换页。
export function useDirectoryCapability(_persistentPath?: () => string) {
  const state = ref<'checking' | 'enabled' | 'disabled' | 'error'>('checking')
  let sequence = 0
  let unsubscribe: (() => void) | undefined

  function apply(directoryEnabled: boolean) {
    if (typeof directoryEnabled !== 'boolean') throw new Error('Invalid site capabilities')
    if (!directoryEnabled) clearDirectoryCache()
    state.value = directoryEnabled ? 'enabled' : 'disabled'
  }

  async function refresh() {
    const request = ++sequence
    state.value = 'checking'
    try {
      const { directoryEnabled } = await siteCapabilitiesApi.public()
      if (request !== sequence) return
      apply(directoryEnabled)
    } catch {
      if (request === sequence) state.value = 'error'
    }
  }

  function onVisible() {
    if (!document.hidden) void refresh()
  }
  function onPageShow(event: PageTransitionEvent) {
    if (event.persisted) void refresh()
  }
  onMounted(() => {
    unsubscribe = siteCapabilitiesApi.subscribe?.(({ directoryEnabled }) => {
      ++sequence
      apply(directoryEnabled)
    })
    void refresh()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('pageshow', onPageShow)
  })
  onUnmounted(() => {
    ++sequence
    unsubscribe?.()
    document.removeEventListener('visibilitychange', onVisible)
    window.removeEventListener('pageshow', onPageShow)
  })
  return { state, enabled: computed(() => state.value === 'enabled'), refresh }
}
