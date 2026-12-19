/**
 * 路由滚动恢复（P0-3，2026-11-29）
 *
 * 改前实测（生产产物 + 375x812，见报告 fb.md）：router/index.ts 的 createRouter 只传了
 * { history, routes }，scrollBehavior **0 处** —— 首页滚到 y=1500 进画师页再返回，落回 y=0。
 *
 * ⚠️ 一个必须知道的连带后果（读源码确认，非推断）：
 *   只要 createRouter 传了 scrollBehavior，vue-router 就会执行
 *   history.scrollRestoration = 'manual'（node_modules/vue-router/dist/vue-router.mjs:1173）。
 *   浏览器原生滚动恢复从那一刻起彻底失效，**整站的滚动恢复全押在本文件的实现上**。
 *
 * ⚠️ 第二个坑（本轮实跑坐实，不是推断）：
 *   vue-router 调 scrollToPosition 的时机是「导航完成 + nextTick」，**早于懒加载路由组件挂载**。
 *   给 window.scrollTo 插桩后的实测日志（diag-back2，报告里有原文）：
 *
 *     {"args":{"left":0,"top":1500,"behavior":"auto"},
 *      "before":{"y":0,"h":812},"after":{"y":0,"h":812}}     ← h=812 只够一屏
 *
 *   也就是说：savedPosition 的**数值是对的（1500）**，但那一刻文档只有一屏高，
 *   window.scrollTo(0,1500) 被浏览器 clamp 成 0。只写一个同步返回的 scrollBehavior
 *   永远修不好「返回丢滚动」——必须等文档真的长到目标高度再滚。这是本文件的核心。
 *
 * 与 hp-b5 的 navMemory 分工（一号 2026-11-29 拍板，照此实现）：
 *   本文件只管**浏览器/路由级默认恢复**（popstate 时 vue-router 从 history 取 savedPosition 交来）；
 *   navMemory 只管浏览器记不住的场景（列表页 → 画师页 → 点页内「返回列表」走 push）。
 *   本文件不 import 任何 navMemory 符号、不写 sessionStorage，保持边界单向可查。
 */
import type { RouteLocationNormalized, RouterScrollBehavior } from 'vue-router'
import { isReducedMotion, motionScrollBehavior } from '../utils/animSpeed'

/** 恢复失败时的兜底落点（与「新进入一页」同一口径：顶部） */
const TOP = { left: 0, top: 0 } as const

/**
 * 等内容长到够滚再滚的最长等待。
 * 依据：懒加载 chunk + 首屏数据请求（LandingPage onMounted 才发 /api/artists）。
 * 弱网下这一段会远超 1s，但「等 1s 再放弃」比「立刻滚到 0」好得多：
 * 放弃时至少已经滚到能滚的位置，而不是硬停在顶部。
 */
const RESTORE_TIMEOUT_MS = 1000

/** 当前文档可滚动的最大 top（不含视口高度的纯内容高度差） */
function maxScrollTop(): number {
  return Math.max(0, document.documentElement.scrollHeight - window.innerHeight)
}

/**
 * 通用等待：每帧检查 ready()，两个提前退出条件——
 *   - ready() 成立 → 立刻放行；
 *   - 用户自己动了手（滚轮/触摸/按键）→ 立刻停手，绝不把人从手动位置拽走。
 * 硬上限 RESTORE_TIMEOUT_MS，超时也放行：宁可落点不完美，也不能把导航卡死。
 *
 * 为什么用 rAF 轮询而不是 MutationObserver：内容增高可能由图片解码、字体替换、
 * 异步组件分批挂载引起，并非都有 DOM 插入事件；rAF 轮询兜住全部来源，
 * 成本一帧一次比较，最多 60 次。
 */
function waitFor(ready: () => boolean, startedAt: number): Promise<void> {
  if (ready()) return Promise.resolve()

  return new Promise((resolve) => {
    let raf = 0
    let timer = 0
    const finish = (): void => {
      cancelAnimationFrame(raf)
      clearTimeout(timer)
      window.removeEventListener('wheel', finish)
      window.removeEventListener('touchmove', finish)
      window.removeEventListener('keydown', finish)
      resolve()
    }
    const tick = (): void => {
      if (ready() || Date.now() - startedAt > RESTORE_TIMEOUT_MS) { finish(); return }
      raf = requestAnimationFrame(tick)
    }
    // passive: true —— 只监听不阻止，不干扰页面本身的滚动性能
    window.addEventListener('wheel', finish, { passive: true, once: true })
    window.addEventListener('touchmove', finish, { passive: true, once: true })
    window.addEventListener('keydown', finish, { once: true })
    timer = window.setTimeout(finish, RESTORE_TIMEOUT_MS + 50)
    raf = requestAnimationFrame(tick)
  })
}

/** 滚动决策的返回形状（与 vue-router 的 ScrollPosition 兼容） */
export interface ScrollDecision {
  left?: number
  top?: number
  el?: string
  behavior: ScrollBehavior
}

/**
 * 滚动决策（纯决策，不滚动；单测直接调）：
 *
 *   1. savedPosition 优先 —— 这只有浏览器前进/后退（popstate）才会提供，是「回到原位」的唯一来源；
 *      且它排在 hash 之前：**锚点跳转不会覆盖返回原位**。
 *   2. 其次 to.hash 锚点 —— 只在新进入时生效，且目标元素必须真的存在；
 *   3. 其余一律回顶部。
 */
export function resolveScrollPosition(
  to: RouteLocationNormalized,
  savedPosition: { left: number; top: number } | null
): ScrollDecision {
  const behavior = motionScrollBehavior()

  // 1. 浏览器前进/后退：回到离开时的位置。
  //    用 'auto' 而不是平滑滚动——恢复不是「动画」，平滑滚回去反而像页面在自己乱跑。
  if (savedPosition) {
    return { left: savedPosition.left, top: savedPosition.top, behavior: 'auto' }
  }

  // 2. 锚点跳转。注意：**元素此刻还没挂上也照样返回 el**——
  //    路由懒加载组件是在 scrollBehavior 之后才 mount 的，若在这里判定「不存在→回落顶部」，
  //    等待逻辑就永远没机会运行（本轮单测抓出的真 bug）。
  //    「元素最终没出现」由 scrollBehavior 的等待超时处理：超时仍返回 el，
  //    此时 vue-router 的 scrollToPosition 找不到元素会**直接 return、不滚也不抛**
  //    （devtools-C3Hva4Qk.mjs:427-431；那句 warn 只在 dev 分支，生产静默）——
  //    结果就是停在原地（= 顶部），正是我们要的降级，且不会把导航卡死。
  if (to.hash) {
    const id = to.hash.slice(1)
    if (!id) return { left: TOP.left, top: TOP.top, behavior }
    return { el: to.hash, behavior }
  }

  // 3. 全新进入：顶部
  return { left: TOP.left, top: TOP.top, behavior: isReducedMotion() ? 'auto' : behavior }
}

/**
 * 交给 createRouter 的 scrollBehavior。
 *
 * 关键点：**返回 Promise**。vue-router 的 handleScroll 会
 *   nextTick().then(() => scrollBehavior(...)).then((p) => p && scrollToPosition(p))
 * 先 await 我们的 Promise 再滚（vue-router.mjs:1471-1473）。
 * 于是「等文档长到够高」这件事就落在 vue-router 自己那一步之前，不需要在外部再滚第二次。
 */
export const scrollBehavior: RouterScrollBehavior = (to, from, savedPosition) => {
  // 预览是目录抽屉，不是文档锚点。打开、关闭及携带预览返回时由目录恢复原位。
  if (to.path === '/artists' && (to.hash.startsWith('#peek=') ||
    (from.path === '/artists' && from.hash.startsWith('#peek=') && !to.hash))) return false
  const startedAt = Date.now()
  const decision = resolveScrollPosition(to, savedPosition ?? null)

  // 锚点：等目标元素挂上（路由懒加载组件在 scrollBehavior 之后才 mount）
  if (decision.el) {
    const id = decision.el.slice(1)
    return waitFor(() => !!document.getElementById(id), startedAt).then(() => decision)
  }

  // 明确要滚到某个 top：等文档真的长到够滚（否则 scrollTo 会被 clamp 成 0，见文件头实测日志）
  if (typeof decision.top === 'number' && decision.top > 0) {
    const top = decision.top
    return waitFor(() => top <= maxScrollTop(), startedAt).then(() => decision)
  }

  return decision
}
