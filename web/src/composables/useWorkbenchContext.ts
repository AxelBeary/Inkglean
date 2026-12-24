import { getCurrentInstance, onActivated, onBeforeUnmount, onDeactivated, onMounted, watch } from 'vue'
import type { InjectionKey, Ref } from 'vue'
import { onBeforeRouteLeave, type RouteLocationNormalized } from 'vue-router'
import { workbenchContext } from '../utils/workbenchContext'
import type { QueuePosition } from '../utils/workbenchContext'

export const queuePositionKey: InjectionKey<{
  position: QueuePosition
  ready: Ref<boolean>
  visible: Ref<boolean>
}> = Symbol('queuePosition')

// 只在显式返回时消费一次。详情共用一个位置槽，避免按订单无限积累。
export function useWorkbenchPage(path: string, ready: () => boolean) {
  const context = workbenchContext()
  const returning = context.resume === path
  context.resume = undefined
  const key = path.startsWith('/orders/') ? 'detail' : path
  const instance = getCurrentInstance()
  let main: HTMLElement | null = null
  let frame = 0
  let disposed = false
  const current = () => !disposed && context === workbenchContext()
  const position = () => ({ main: main?.scrollTop ?? 0, windowY: window.scrollY })
  const router = instance?.proxy?.$router
  let leaving: { to: RouteLocationNormalized; position: ReturnType<typeof position> } | undefined

  // 全局守卫摘除画师主题时，浏览器会调整滚动锚点。先取值，卸载时只认已成功的这次导航。
  if (router) onBeforeRouteLeave(to => {
    if (current()) leaving = { to, position: position() }
  })

  let paused = false
  let stopRestore: (() => void) | undefined
  function restorePosition() {
    stopRestore?.()
    cancelAnimationFrame(frame)
    const saved = context.scroll.get(key)
    if (!saved || (!saved.main && !saved.windowY)) return
    // 等数据及 Vue 更新结束。图片、付款卡等异步撑高时再试，用户主动滚动则让出控制。
    let cancelled = false
    const stop = () => { cancelled = true }
    const events = ['wheel', 'touchmove', 'keydown', 'pointerdown']
    const cleanup = () => {
      events.forEach(event => window.removeEventListener(event, stop))
      stopRestore = undefined
    }
    events.forEach(event => window.addEventListener(event, stop, { passive: true }))
    stopRestore = cleanup
    const schedule = () => {
      const until = Date.now() + 1000
      const restore = () => {
        if (!current() || cancelled) return cleanup()
        if (main && saved.main) main.scrollTop = saved.main
        if (saved.windowY) window.scrollTo({ top: saved.windowY, behavior: 'instant' })
        const waiting = (main && main.scrollTop < saved.main) || window.scrollY < saved.windowY
        if (waiting && Date.now() < until) frame = requestAnimationFrame(restore)
        else cleanup()
      }
      frame = requestAnimationFrame(restore)
    }
    if (ready()) schedule()
    else {
      const unwatch = watch(ready, schedule, { flush: 'post', once: true })
      stopRestore = () => { unwatch(); cleanup() }
    }
  }

  onMounted(() => {
    const root: Node | undefined = instance?.proxy?.$el
    main = root?.parentElement?.closest<HTMLElement>('.main-content') ?? null
    if (returning) restorePosition()
  })
  onActivated(() => {
    if (!paused) return
    paused = false
    leaving = undefined
    context.resume = undefined
    restorePosition()
  })

  function savePosition() {
    stopRestore?.()
    cancelAnimationFrame(frame)
    if (!paused && current()) {
      const departure = leaving && router?.currentRoute.value === leaving.to ? leaving : undefined
      context.scroll.set(key, departure?.position ?? position())
      // 列表切到详情时先结束回顶，避免旧页的平滑滚动延续到详情首屏。
      if (path === '/orders' && departure?.to.query.from === 'orders' && /^\/orders\/\d+$/.test(departure.to.path)) {
        window.scrollTo({ top: 0, behavior: 'instant' })
      }
    }
    paused = true
  }
  onDeactivated(savePosition)
  onBeforeUnmount(() => {
    savePosition()
    disposed = true
  })
  return { context, returning, current }
}
