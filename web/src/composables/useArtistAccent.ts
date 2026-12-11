import { onUnmounted, toValue, watch } from 'vue'
import type { MaybeRefOrGetter } from 'vue'
import { useThemeStore } from '../stores/theme'

type AccentSource = MaybeRefOrGetter<string | null | undefined>
let activeAccentOwner: symbol | null = null

function accentIndex(): Record<string, string> {
  const style = getComputedStyle(document.documentElement)
  return Object.fromEntries(
    ['1', '2', '3', '4', '5'].map(id => [
      style.getPropertyValue('--accent-' + id).trim().toLowerCase(),
      id
    ])
  )
}

/**
 * 临时将画师选择的强调色用于其公开客户流程；离开时恢复访客当前选择。
 * 颜色编号始终从 theme.css 的语义变量反查，避免在亮/暗主题里复制一套色表。
 */
export function useArtistAccent(artistAccent: AccentSource, previewAccent?: AccentSource): void {
  const themeStore = useThemeStore()
  const root = document.documentElement
  const owner = Symbol('accent-owner')
  // 先声明当前公开页面接管强调色，再等待画师资料异步到达；
  // 防止旧页面卸载期间把新页面正在加载的主题还原掉。
  activeAccentOwner = owner
  let accentApplied = false

  function restoreVisitorAccent() {
    if (activeAccentOwner === owner) {
      activeAccentOwner = null
      root.setAttribute('data-accent', themeStore.accent)
    }
    accentApplied = false
  }

  function applyArtistAccent() {
    const raw = toValue(previewAccent) || toValue(artistAccent)
    const index = raw ? accentIndex()[String(raw).trim().toLowerCase()] : null
    if (index) {
      activeAccentOwner = owner
      root.dataset.accent = index
      accentApplied = true
    } else if (activeAccentOwner === owner) {
      restoreVisitorAccent()
    }
  }

  const stopSources = watch(
    [() => toValue(artistAccent), () => toValue(previewAccent)],
    applyArtistAccent,
    { immediate: true }
  )
  // The visitor preference is persistent, but the artist's accent remains the active page layer.
  const stopAccent = watch(() => themeStore.accent, () => {
    if (accentApplied) applyArtistAccent()
  })
  const stopBase = watch(() => themeStore.base, () => {
    if (accentApplied) applyArtistAccent()
  })
  const systemTheme = window.matchMedia('(prefers-color-scheme: dark)')
  const onSystemThemeChange = () => {
    if (themeStore.base === 'auto' && accentApplied) applyArtistAccent()
  }
  systemTheme.addEventListener('change', onSystemThemeChange)

  onUnmounted(() => {
    stopSources()
    stopAccent()
    stopBase()
    systemTheme.removeEventListener('change', onSystemThemeChange)
    if (activeAccentOwner === owner && accentApplied) {
      restoreVisitorAccent()
    }
  })
}
