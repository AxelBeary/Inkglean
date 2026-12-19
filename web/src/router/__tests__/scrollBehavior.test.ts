// 路由滚动恢复测试（P0-3）
// 覆盖：savedPosition 优先、锚点只在元素存在时生效、缺省回顶部、减少动效降级、
//       以及「文档还没长到目标高度时等它」这条本轮实测出来的关键路径
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { RouteLocationNormalized } from 'vue-router'
import { resolveScrollPosition, scrollBehavior } from '../scrollBehavior'

/** 只填 scrollBehavior 真正读到的字段（hash），其余用最小占位 */
function routeOf(hash = ''): RouteLocationNormalized {
  return { hash } as RouteLocationNormalized
}

describe('resolveScrollPosition（P0-3 决策）', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
    document.documentElement.removeAttribute('data-reduce-motion')
  })

  afterEach(() => { vi.restoreAllMocks() })

  it('savedPosition 优先：浏览器前进/后退回到离开时的位置', () => {
    // 落点元素存在也不能被锚点抢走——popstate 的判定必须排在 hash 之前
    const target = document.createElement('div')
    target.id = 'artist-directory'
    document.body.appendChild(target)

    const pos = resolveScrollPosition(routeOf('#artist-directory'), { left: 0, top: 1500 })
    expect(pos).toEqual({ left: 0, top: 1500, behavior: 'auto' })
  })

  it('savedPosition 优先于默认顶部（不是简单返回 top:0）', () => {
    expect(resolveScrollPosition(routeOf(), { left: 12, top: 1500 })).toMatchObject({ left: 12, top: 1500 })
  })

  it('锚点跳转：目标存在时交回 hash 交给 vue-router', () => {
    const target = document.createElement('div')
    target.id = 'artist-directory'
    document.body.appendChild(target)
    expect(resolveScrollPosition(routeOf('#artist-directory'), null)).toMatchObject({ el: '#artist-directory' })
  })

  it('锚点目标不存在：仍返回 el（等超时），不提前回落顶部', () => {
    // 关键回归：路由懒加载组件在 scrollBehavior 之后才 mount，
    // 若此处因「元素还没出现」就返回顶部，等待逻辑永远没机会运行（本轮单测抓出的真 bug）
    const pos = resolveScrollPosition(routeOf('#no-such-anchor'), null)
    expect((pos as { el?: string }).el).toBe('#no-such-anchor')
  })

  it('空 hash（只有 #）：回落顶部，不产生 el 选择器', () => {
    const pos = resolveScrollPosition(routeOf('#'), null)
    expect((pos as { el?: string }).el).toBeUndefined()
    expect(pos).toMatchObject({ left: 0, top: 0 })
  })

  it('全新进入无 hash：回顶部', () => {
    expect(resolveScrollPosition(routeOf(), null)).toMatchObject({ left: 0, top: 0 })
  })

  it('含需要 CSS 转义字符的 id：getElementById 仍能命中', () => {
    const target = document.createElement('div')
    target.id = 'a>b'
    document.body.appendChild(target)
    expect((resolveScrollPosition(routeOf('#a>b'), null) as { el?: string }).el).toBe('#a>b')
  })

  it('减少动效：所有路径的 behavior 都是 auto', () => {
    document.documentElement.dataset.reduceMotion = 'on'
    const target = document.createElement('div')
    target.id = 'anchor'
    document.body.appendChild(target)

    expect(resolveScrollPosition(routeOf('#anchor'), null)).toMatchObject({ behavior: 'auto' })
    expect(resolveScrollPosition(routeOf(), null)).toMatchObject({ behavior: 'auto' })
    expect(resolveScrollPosition(routeOf(), { left: 0, top: 900 })).toMatchObject({ behavior: 'auto' })
  })
})

describe('scrollBehavior（P0-3 时序：本次实测出来的真问题）', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
    document.documentElement.removeAttribute('data-reduce-motion')
    // happy-dom 里 rAF 走真实定时器太慢，改成宏任务即可（语义仍是「下一帧」）
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0) as unknown as number)
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  /**
   * 这条是回归护栏：改前同步返回 top:1500，而那一刻 document 只有一屏高，
   * 浏览器把 scrollTo(0,1500) clamp 成 0（插桩实测 before/after 都是 h:812/y:0）。
   * 现在必须**等到文档够高**才返回，否则等于没修。
   */
  it('目标 top 超出当前文档高度时不立刻返回（等文档长高）', async () => {
    // 造一个只有一屏高的文档
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 812 })
    vi.stubGlobal('innerHeight', 812)

    let settled = false
    const p = Promise.resolve(scrollBehavior(routeOf(), routeOf(), { left: 0, top: 1500 })).then((v) => {
      settled = true
      return v
    })

    // 等几帧：还不该 settle
    await new Promise((r) => setTimeout(r, 20))
    expect(settled).toBe(false)

    // 内容终于长高 → 应当立刻放行
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 3020 })
    const decision = await p
    expect(decision).toMatchObject({ left: 0, top: 1500 })
  })

  it('文档本来够高：同步路径，不额外等待', async () => {
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 3020 })
    vi.stubGlobal('innerHeight', 812)
    const decision = await Promise.resolve(scrollBehavior(routeOf(), routeOf(), { left: 0, top: 1500 }))
    expect(decision).toMatchObject({ left: 0, top: 1500 })
  })

  it('等到超时也放行（不把导航卡死）', async () => {
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 812 })
    vi.stubGlobal('innerHeight', 812)
    vi.useFakeTimers()
    const p = Promise.resolve(scrollBehavior(routeOf(), routeOf(), { left: 0, top: 1500 }))
    await vi.advanceTimersByTimeAsync(1200)
    await expect(p).resolves.toMatchObject({ left: 0, top: 1500 })
    vi.useRealTimers()
  })

  it('用户中途手动滚动：立刻放弃恢复（不把人从手动位置拽走）', async () => {
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 812 })
    vi.stubGlobal('innerHeight', 812)
    const p = Promise.resolve(scrollBehavior(routeOf(), routeOf(), { left: 0, top: 1500 }))
    window.dispatchEvent(new Event('wheel'))
    await expect(p).resolves.toMatchObject({ left: 0, top: 1500 })
  })

  it('锚点元素后挂上：等它出现再交回 hash', async () => {
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 812 })
    const p = Promise.resolve(scrollBehavior(routeOf('#late'), routeOf(), null))
    setTimeout(() => {
      const el = document.createElement('div')
      el.id = 'late'
      document.body.appendChild(el)
    }, 10)
    await expect(p).resolves.toMatchObject({ el: '#late' })
  })

  it('顶部目标不需要等待（top 0 无需够高判定）', async () => {
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 100 })
    vi.stubGlobal('innerHeight', 812)
    // 同步 resolve，不等 1s
    const decision = await Promise.resolve(scrollBehavior(routeOf(), routeOf(), null))
    expect(decision).toMatchObject({ left: 0, top: 0 })
  })
})

it('目录预览是抽屉状态，显式返回和关闭时交给目录组件恢复滚动', () => {
  const list = { ...routeOf(), path: '/artists' }
  const peek = { ...list, hash: '#peek=alice' }
  expect(scrollBehavior(peek, { ...routeOf(), path: '/artist/alice' }, null)).toBe(false)
  expect(scrollBehavior(list, peek, null)).toBe(false)
})
