/**
 * useExposure —— 展示位曝光采集（B7「画师悄悄话」，卡 t-mwzxhtr8-eztegc）
 *
 * 设计目标：**对所有人无感**（v3 原型 AGENTS/homepage-20261128/ref2/v3/src/lib/track.ts 的口径）：
 *  - 只发聚合用的 (slug, kind, surface)，**不带任何用户标识**：没有 cookie、没有本地 id、
 *    没有 anon token、没有 UA 指纹查询；服务端按天累加计数；
 *  - 卡片露出 ≥60% **且停留 0.8 秒**才算一次曝光；
 *  - **每个会话每个位置只记一次**（sessionStorage 标记，关标签页即清）；
 *  - 批量 + `sendBeacon`，不阻塞渲染，也不影响跳转；`sendBeacon` 不可用时退 `fetch keepalive`；
 *  - 1.5s 定时兜底 flush；`visibilitychange`(hidden) / `pagehide` 也会 flush；
 *  - **尊重 Do Not Track / Global Privacy Control：开了就完全不采集**（连 sessionStorage 都不写）。
 *
 * 与 PR #126（法律合规）的衔接：
 *  - PR #126 新增 `web/src/utils/statsConsent.ts`，把匿名统计改成**默认关**（用户点了页脚开关才写 allow）。
 *  - 曝光上报同样属于匿名统计，**必须受同一个开关约束**：读 isStatsAllowed()，deny 就一条都不发。
 *  - 合批后改为**静态 import**：B7 开发时 #126 尚未合入，故当时用 import.meta.glob 探测文件是否存在；
 *    #126 合入 master 后该文件恒存在，探测层变成死复杂度。更要紧的是探测会引入一次真实
 *    await import()，在 vitest fake timers 下时序不可控（动态 import 需要宏任务，fake timers 直接卡住），
 *    令 5 个「发送」用例全红。静态 import 同步生效：判定即时、可测、少一层异步。
 *
 * 端点：POST /api/portal/exposure（server/src/features/exposure/exposure.routes.ts）
 * 与 /api/events 分开的原因见 server 侧注释：那条链路强制 anon token，与本卡隐私口径冲突。
 */

import { isStatsAllowed } from '../utils/statsConsent'

/** 曝光类型（与服务端 EXPOSURE_KINDS 一一对应） */
export type ExposureKind = 'impression' | 'peek' | 'visit'
/** 展示位（与服务端 EXPOSURE_SURFACES 一一对应） */
export type ExposureSurface = 'hub' | 'list' | 'peek'

/** 一条待上报的曝光 */
export interface ExposureEvent {
  slug: string
  kind: ExposureKind
  surface: ExposureSurface
}

/** 单请求上限（与服务端 MAX_EXPOSURE_EVENTS 一致：卡面「批量 ≤ 40」） */
export const MAX_BATCH = 40
/** 露出判定阈值：卡片至少 60% 在视口内 */
export const IO_THRESHOLD = 0.6
/** 停留判定：连续可见 800ms 才算一次曝光 */
export const DWELL_MS = 800
/** 攒批定时兜底：最后一次入队后 1.5s 内必发 */
export const FLUSH_DELAY_MS = 1500
/** 上报端点 */
export const EXPOSURE_ENDPOINT = '/api/portal/exposure'
/** 每会话每位置一次的 sessionStorage 前缀 */
const SEEN_KEY_PREFIX = 'ig:exp:'

/** 队列（模块级：跨组件共享，一次页面浏览只攒一条队列） */
const queue: ExposureEvent[] = []
/** #188-7：模块级「已计入队列」键——同一 (slug,kind,surface) 在移动/桌面两套 DOM 各挂一个观察者时，
 *  sessionStorage 标记要等 800ms 计时结束才写，两个实例会同时通过挂载前检查；这里在触发前互斥。 */
const counted = new Set<string>()
let flushTimer: ReturnType<typeof setTimeout> | null = null
let wired = false

/**
 * 隐私开关判定：DNT / GPC 任一开启 → 完全跳过。
 *
 * - `navigator.doNotTrack`：'1' 表示开启（个别浏览器是 'yes'，一并认）；
 * - `navigator.globalPrivacyControl`：true 表示开启（W3C GPC 草案，Chrome/Edge/Firefox 陆续支持）。
 *
 * 注意：DNT 头在部分浏览器已废弃，但「用户开了就照做」是卡面硬要求，
 * 不以「浏览器可能不发送」为由取消判定。
 */
export function isOptedOut(): boolean {
  if (typeof navigator === 'undefined') return true
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean; msDoNotTrack?: string }
  const dnt = nav.doNotTrack ?? nav.msDoNotTrack
  if (dnt === '1' || dnt === 'yes') return true
  return nav.globalPrivacyControl === true
}

/**
 * 统计同意（PR #126 的 statsConsent）：默认 deny，只有用户显式开过才 allow。
 */
function statsAllowed(): boolean {
  try {
    return isStatsAllowed()
  } catch {
    // 读开关本身出错按「不允许」处理——隐私方向从严，宁可不采集
    return false
  }
}

/** 同步可读的「现在能不能采集」（供调用方在挂 IO 前做一次性判断） */
export function canCollect(): boolean {
  if (isOptedOut()) return false
  if (typeof window === 'undefined' || typeof document === 'undefined') return false
  return statsAllowed()
}

/**
 * 每会话每位置只记一次。键含 kind + surface + slug：
 * 同页不同卡片互不影响；同一画师的「被看到」与「走进主页」也各记一次、互不吞并
 * （只按 surface 去重会让先发生的 impression 把 visit 顶掉）。
 */
function seenKey(slug: string, kind: ExposureKind, surface: ExposureSurface): string {
  return `${SEEN_KEY_PREFIX}${kind}:${surface}:${slug}`
}

function alreadySeen(slug: string, kind: ExposureKind, surface: ExposureSurface): boolean {
  try {
    return window.sessionStorage.getItem(seenKey(slug, kind, surface)) !== null
  } catch {
    // 存储被禁用：无法去重，按「已看过」处理——宁可少记一次也不重复打扰
    return true
  }
}

/** 触发前的模块级去重：本次会话本位置已被任一观察者计入队列 → 返回 false */
function claimCounted(slug: string, kind: ExposureKind, surface: ExposureSurface): boolean {
  const key = seenKey(slug, kind, surface)
  if (counted.has(key)) return false
  counted.add(key)
  return true
}

function markSeen(slug: string, kind: ExposureKind, surface: ExposureSurface): void {
  try {
    window.sessionStorage.setItem(seenKey(slug, kind, surface), '1')
  } catch { /* 存储禁用：静默 */ }
}

/** 挂一次全局 flush 钩子（同模块只会挂一次，防重复监听） */
function wire(): void {
  if (wired) return
  wired = true
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flush()
  })
  window.addEventListener('pagehide', () => { void flush() })
}

/** 立即发送队列（切片 ≤ 40；sendBeacon 优先，不可用退 fetch keepalive） */
export async function flush(): Promise<void> {
  if (flushTimer) { clearTimeout(flushTimer); flushTimer = null }
  if (queue.length === 0) return
  // 隐私判定放在发送前（而不是入队前）：DNT/GPC/同意开关任一为假 → 直接清空，一条都不发
  if (isOptedOut() || !statsAllowed()) { queue.length = 0; return }

  const events = queue.splice(0, MAX_BATCH)
  const body = JSON.stringify({ events })

  // sendBeacon：不阻塞跳转，页面关闭时也能发出去（埋点的标准做法）
  const beacon = typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function'
    ? navigator.sendBeacon(EXPOSURE_ENDPOINT, new Blob([body], { type: 'application/json' }))
    : false
  if (!beacon) {
    // keepalive：与 sendBeacon 同等的「页面卸载后仍可完成」语义；失败静默（埋点永不打断业务）
    try {
      await fetch(EXPOSURE_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: true
      })
    } catch { /* 静默 */ }
  }
  // 仍有积压（一次 flush 只发一批）→ 继续发
  if (queue.length > 0) await flush()
}

/**
 * 记一次曝光（入队 + 1.5s 定时兜底）。
 * 调用方已负责「每会话每位置一次」的去重与 IO/停留判定。
 */
export function trackExposure(slug: string, kind: ExposureKind, surface: ExposureSurface): void {
  if (!slug || isOptedOut()) return
  wire()
  queue.push({ slug, kind, surface })
  if (flushTimer) clearTimeout(flushTimer)
  flushTimer = setTimeout(() => { void flush() }, FLUSH_DELAY_MS)
}

/**
 * 记一次曝光，**自带每会话每位置去重**（给点击类事件用：如「走进画师主页」）。
 * 已经记过 → 直接返回，不入队。
 */
export function trackExposureOnce(slug: string, kind: ExposureKind, surface: ExposureSurface): void {
  // #188-7：同意开关 deny 时连 seen 标记都不写（否则用户后来打开统计，本次会话看过的位置已永久少计）
  if (!slug || !canCollect()) return
  if (alreadySeen(slug, kind, surface)) return
  markSeen(slug, kind, surface)
  trackExposure(slug, kind, surface)
}

/** 仅供测试：清空模块级状态（队列/定时器/监听标记） */
export function __resetExposureForTest(): void {
  queue.length = 0
  counted.clear()
  if (flushTimer) { clearTimeout(flushTimer); flushTimer = null }
  wired = false
}

/** 仅供测试：读当前队列快照 */
export function __peekQueue(): ExposureEvent[] {
  return [...queue]
}

/**
 * 给卡片挂 ref，露出 ≥60% 且连续停留 0.8s 即记一次曝光（每会话每位置一次）。
 *
 * 返回一个挂载函数（Vue 3 的函数式 ref）：`<article :ref="observe">`。
 * 用函数式 ref 而不是 `useRef` 形态，是因为卡片常在 `v-for` 里渲染——
 * 模板 ref 在 v-for 内会被 Vue 收成数组（旧坑，见 Dashboard 留言卡的函数式 ref 注释）。
 *
 * @param slug    画师 subdomain
 * @param kind    曝光类型（默认 impression = 卡片被看到）
 * @param surface 展示位
 */
export function useImpression(
  slug: () => string,
  kind: ExposureKind = 'impression',
  surface: ExposureSurface = 'hub'
): (el: Element | null) => void {
  let io: IntersectionObserver | null = null
  let dwellTimer: ReturnType<typeof setTimeout> | null = null
  /** 当前正在观察的元素：同一个元素重复 attach 直接返回，避免把 0.8s 停留计时一次次重置 */
  let attached: Element | null = null
  /** 已记过一次：本观察者终身不再记（IO 断开后仍有模板 ref 回调进来时靠它兜住） */
  let fired = false

  function cleanup(): void {
    if (dwellTimer) { clearTimeout(dwellTimer); dwellTimer = null }
    io?.disconnect()
    io = null
    attached = null
  }

  return (el: Element | null): void => {
    if (fired) return
    // 同一个元素重复回调（inline :ref 每次父组件重渲染都会重跑）：保持现状，
    // 不能 cleanup 再 observe——那会把已经跑了 700ms 的停留计时清零，卡片永远数不到一次曝光。
    if (el && el === attached) return
    // 卸载 / 换元素：先收掉上一个观察者与计时器（否则换页后残留观察者仍在数曝光）
    cleanup()
    if (!el || typeof IntersectionObserver === 'undefined') return
    const currentSlug = slug()
    if (!currentSlug) return
    // #188-7：DNT/GPC 或统计未同意 → 连 sessionStorage 都不碰，直接不挂观察者
    if (!canCollect()) return
    if (alreadySeen(currentSlug, kind, surface)) return

    io = new IntersectionObserver((entries) => {
      const entry = entries[entries.length - 1]
      if (!entry) return
      if (!entry.isIntersecting) {
        // 离开视口：停留计时作废（必须是「连续可见 0.8s」）
        if (dwellTimer) { clearTimeout(dwellTimer); dwellTimer = null }
        return
      }
      if (dwellTimer) return
      dwellTimer = setTimeout(() => {
        dwellTimer = null
        // #188-7：计时期间同意开关/DNT 可能被改；触发前再确认一次，deny 时不写 seen、不入队
        if (!canCollect()) return
        // 同 slug 双观察者：先到的实例已写 sessionStorage 标记 → 后到的不再计
        if (alreadySeen(currentSlug, kind, surface)) return
        // 双保险：两个实例同一 tick 抢同一位置时靠模块级 Set 互斥
        if (!claimCounted(currentSlug, kind, surface)) return
        fired = true
        markSeen(currentSlug, kind, surface)
        trackExposure(currentSlug, kind, surface)
        // 记过就断开：本会话本位置不再数（去重双保险：标记 + 断开观察）
        io?.disconnect()
        io = null
      }, DWELL_MS)
    }, { threshold: IO_THRESHOLD })

    io.observe(el)
    attached = el
  }
}
