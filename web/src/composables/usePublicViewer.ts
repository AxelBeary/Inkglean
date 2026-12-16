import { computed, onMounted, onUnmounted } from 'vue'
import { useArtistStore } from '../stores/artist'
import { lastWorkbenchRoute } from '../utils/workbenchContext'

export function usePublicViewer() {
  const store = useArtistStore()
  let generation = 0
  function verify() {
    const request = ++generation
    void store.probePublicSession(() => request === generation)
  }
  function onVisibility() {
    if (!document.hidden) verify()
  }
  function onPageShow(event: PageTransitionEvent) {
    if (event.persisted) verify()
  }
  verify()
  onMounted(() => {
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pageshow', onPageShow)
  })
  onUnmounted(() => {
    ++generation
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('pageshow', onPageShow)
  })
  const viewer = computed(() => store.publicViewer)
  const workbench = computed(() => viewer.value ? lastWorkbenchRoute(viewer.value.id) : '/dashboard')
  return { viewer, workbench }
}
