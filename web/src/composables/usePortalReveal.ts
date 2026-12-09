import { onMounted, onUnmounted, nextTick } from 'vue'
import type { Ref } from 'vue'

/**
 * 门户页滚屏渐入（带全套极端兜底与自清理）：
 * - 默认 DOM 节点即刻可见，挂上 .portal-reveal-ready 后由 IO 渐次点亮 .is-revealed；
 * - 若系统开启 prefers-reduced-motion 或环境不支持 IntersectionObserver，立即全部可见；
 * - 所有节点均已显影时自动卸掉 scroll 监听减少运行时开销，新增动态节点或切回标签页时自动补检。
 */
export function usePortalReveal(containerRef?: Ref<HTMLElement | null | undefined> | null) {
  let io: IntersectionObserver | null = null
  let mo: MutationObserver | null = null
  let fallbackTimer: number | undefined
  let scrollRaf = 0
  let scrollBound = false
  let onScrollCheck: (() => void) | null = null
  let onVisibilityCheck: (() => void) | null = null
  let mountedHostEl: HTMLElement | null = null
  let disposed = false
  const observed = new WeakSet<Element>()

  const detachScroll = () => {
    if (scrollBound && onScrollCheck) {
      window.removeEventListener('scroll', onScrollCheck)
      scrollBound = false
    }
  }

  const attachScroll = () => {
    if (!scrollBound && onScrollCheck && !disposed) {
      window.addEventListener('scroll', onScrollCheck, { passive: true })
      scrollBound = true
    }
  }

  onMounted(async () => {
    await nextTick()
    if (disposed) return
    const root: ParentNode = containerRef?.value || document
    mountedHostEl = containerRef?.value || document.documentElement
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

    if (reduced || typeof IntersectionObserver === 'undefined') {
      root.querySelectorAll('.portal-reveal').forEach((el) => el.classList.add('is-revealed'))
      return
    }

    const revealEl = (el: Element) => {
      el.classList.add('is-revealed')
      io?.unobserve(el)
    }

    const maybeDisconnectIfDone = () => {
      if (root.querySelector('.portal-reveal:not(.is-revealed)') === null) {
        detachScroll()
      }
    }

    const revealVisibleInViewport = () => {
      if (disposed) return
      const limit = window.innerHeight + 80
      root.querySelectorAll('.portal-reveal:not(.is-revealed)').forEach((el) => {
        const rect = el.getBoundingClientRect()
        if (rect.top < limit) revealEl(el)
      })
      maybeDisconnectIfDone()
    }

    const observe = (el: Element) => {
      if (observed.has(el) || el.classList.contains('is-revealed')) return
      observed.add(el)
      if (!io) {
        revealEl(el)
        return
      }
      io.observe(el)
      attachScroll()
    }

    const scan = (node: ParentNode) => {
      node.querySelectorAll('.portal-reveal').forEach(observe)
    }

    mountedHostEl.classList.add('portal-reveal-ready')

    io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) revealEl(entry.target)
        }
        maybeDisconnectIfDone()
      },
      { threshold: 0.01, rootMargin: '0px 0px 80px 0px' }
    )

    onScrollCheck = () => {
      if (scrollRaf || disposed) return
      let syncDone = false
      const id = window.requestAnimationFrame(() => {
        scrollRaf = 0
        syncDone = true
        revealVisibleInViewport()
      })
      if (!syncDone) scrollRaf = id
    }

    onVisibilityCheck = () => {
      if (document.visibilityState === 'visible') revealVisibleInViewport()
    }
    document.addEventListener('visibilitychange', onVisibilityCheck)

    scan(root)
    revealVisibleInViewport()

    mo = new MutationObserver((records) => {
      let hasAdded = false
      for (const rec of records) {
        for (const node of rec.addedNodes) {
          if (!(node instanceof Element)) continue
          if (node.classList.contains('portal-reveal')) {
            observe(node)
            hasAdded = true
          }
          if (node.querySelector('.portal-reveal')) {
            scan(node)
            hasAdded = true
          }
        }
      }
      if (hasAdded) revealVisibleInViewport()
    })
    mo.observe(root, { childList: true, subtree: true })

    // 兜底：若页面极短或后台标签切回导致未触发交集，确保视口内节点可见
    fallbackTimer = window.setTimeout(() => {
      fallbackTimer = undefined
      // #145-22: 回调可能晚于组件销毁 / 测试环境拆除才触发——此时既不补 reveal，
      // 也不能再碰 window（happy-dom 拆除后访问 window 会 ReferenceError）。
      if (disposed || typeof window === 'undefined') return
      revealVisibleInViewport()
    }, 1200)
  })

  onUnmounted(() => {
    disposed = true
    if (fallbackTimer !== undefined) window.clearTimeout(fallbackTimer)
    if (scrollRaf) window.cancelAnimationFrame(scrollRaf)
    detachScroll()
    if (onVisibilityCheck) document.removeEventListener('visibilitychange', onVisibilityCheck)
    io?.disconnect()
    mo?.disconnect()
    mountedHostEl?.classList.remove('portal-reveal-ready')
    mountedHostEl = null
  })
}
