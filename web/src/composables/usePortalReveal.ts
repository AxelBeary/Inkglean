import { onMounted, onUnmounted, nextTick } from 'vue'
import type { Ref } from 'vue'

/**
 * 门户页滚屏渐入（带全套极端兜底）：
 * - 默认 DOM 节点即刻可见（未挂 js-reveal 前不隐藏），挂上 .portal-reveal-ready 后由 IO 渐次点亮 .is-revealed；
 * - 若系统开启 prefers-reduced-motion 或环境不支持 IntersectionObserver，立即全部可见；
 * - 额外设 1600ms 兜底定时器：确保极短视口/后台切回标签页时不会有任何节点卡在 opacity:0。
 */
export function usePortalReveal(containerRef?: Ref<HTMLElement | null | undefined> | null) {
  let io: IntersectionObserver | null = null
  let mo: MutationObserver | null = null
  let fallbackTimer: number | undefined
  let scrollRaf = 0
  let onScrollCheck: (() => void) | null = null
  let disposed = false
  const observed = new WeakSet<Element>()

  const revealEl = (el: Element) => {
    el.classList.add('is-revealed')
    io?.unobserve(el)
  }

  const observe = (el: Element) => {
    if (observed.has(el) || el.classList.contains('is-revealed')) return
    observed.add(el)
    if (!io) {
      revealEl(el)
      return
    }
    io.observe(el)
  }

  const scan = (root: ParentNode) => {
    root.querySelectorAll('.portal-reveal').forEach(observe)
  }

  onMounted(async () => {
    await nextTick()
    if (disposed) return
    const root = containerRef?.value || document
    const hostEl = containerRef?.value || document.documentElement
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

    if (reduced || typeof IntersectionObserver === 'undefined') {
      root.querySelectorAll('.portal-reveal').forEach((el) => el.classList.add('is-revealed'))
      return
    }

    hostEl.classList.add('portal-reveal-ready')

    io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) revealEl(entry.target)
        }
      },
      { threshold: 0.01, rootMargin: '0px 0px 80px 0px' }
    )

    const revealVisibleInViewport = () => {
      if (disposed) return
      const limit = window.innerHeight + 80
      root.querySelectorAll('.portal-reveal:not(.is-revealed)').forEach((el) => {
        const rect = el.getBoundingClientRect()
        if (rect.top < limit) revealEl(el)
      })
    }

    scan(root)
    revealVisibleInViewport()

    onScrollCheck = () => {
      if (scrollRaf || disposed) return
      scrollRaf = window.requestAnimationFrame(() => {
        scrollRaf = 0
        revealVisibleInViewport()
      })
    }
    window.addEventListener('scroll', onScrollCheck, { passive: true })

    mo = new MutationObserver((records) => {
      for (const rec of records) {
        for (const node of rec.addedNodes) {
          if (!(node instanceof Element)) continue
          if (node.classList.contains('portal-reveal')) observe(node)
          scan(node)
        }
      }
      revealVisibleInViewport()
    })
    mo.observe(root, { childList: true, subtree: true })

    // 兜底：若页面极短或已滚过某块导致未触发交集，确保可见
    fallbackTimer = window.setTimeout(() => {
      revealVisibleInViewport()
    }, 1200)
  })

  onUnmounted(() => {
    disposed = true
    if (fallbackTimer !== undefined) window.clearTimeout(fallbackTimer)
    if (scrollRaf) window.cancelAnimationFrame(scrollRaf)
    if (onScrollCheck) window.removeEventListener('scroll', onScrollCheck)
    io?.disconnect()
    mo?.disconnect()
    const hostEl = containerRef?.value || document.documentElement
    hostEl.classList.remove('portal-reveal-ready')
  })
}
