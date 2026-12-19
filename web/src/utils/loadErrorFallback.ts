/**
 * 动态 chunk 加载失败兜底（P0-1，2026-11-29）
 *
 * 改前实测（生产产物 + 拦掉路由 chunk，见报告 fb.md「改前」一节）：
 *   #app 子节点 0、body.innerText 长度 0、无面板无提示——纯白屏。
 * 根因：懒加载路由组件的 import() 失败发生在组件挂载之前，页内 loadError 没有运行的机会；
 * 而 router.onError 当时 0 处、window 级 error 监听 0 处。
 *
 * 本模块负责三件事：
 *   1. 判别「是不是 chunk / 动态 import 失败」——其他错误一律放行，不抢
 *      app.config.errorHandler（main.ts）与 Sentry 的活；
 *   2. 首次失败给一次自动重载（发版后旧 index.html 引用旧 chunk 是最常见成因）；
 *      sessionStorage 记签名，同一路径同一错误绝不重载第二次——防离线/永久 404 的刷新死循环；
 *   3. 自动重载救不回来时渲染一个**可重试**的面板。面板用纯 DOM 渲染，不用 Vue：
 *      chunk 都下不来时 Vue 的组件体系已不可靠（错误可能就发生在异步组件解析里）。
 *
 * 面板刻意不依赖任何主题变量：chunk 下不来时样式表也可能没到，var() 会全部落空。
 * 取色是 styles/theme.css / artist-tokens.css 既有值的字面副本（与 index.html 首屏壳同一口径）。
 */
import i18n from '../i18n/index'
import { safeSessionGetItem, safeSessionSetItem, safeSessionRemoveItem } from './storage'

/** 面板标记属性：既做幂等判重，也供导航成功后清理 / 测试定位 */
export const PANEL_ATTR = 'data-load-error-panel'
/** 自动重载护栏（sessionStorage）：值为「路径::错误签名」，命中即不再自动重载 */
export const RELOAD_GUARD_KEY = 'huiyue_chunk_reload'

/**
 * chunk 失败的三种典型 message：
 *   - Chrome/Edge: Failed to fetch dynamically imported module: https://…/assets/x-abc.js
 *   - Webpack 风格（本仓用 Vite，保留兼容历史 message）：Loading chunk x failed / ChunkLoadError
 *   - Safari: Importing a module script failed.
 * Vite 的 preloadError 也常带 Unable to preload CSS（发布了新版本、旧 CSS 已删）。
 */
const CHUNK_ERROR_RE =
  /Failed to fetch dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk [\w-]+ failed|Unable to preload CSS/i

/** 判断错误是否属于「代码/样式没下来」这一类（只有这一类才由本模块接管） */
export function isChunkLoadError(err: unknown): boolean {
  if (!err) return false
  if (typeof err === 'string') return CHUNK_ERROR_RE.test(err)
  const message = (err as { message?: unknown }).message
  if (typeof message === 'string' && CHUNK_ERROR_RE.test(message)) return true
  const name = (err as { name?: unknown }).name
  return typeof name === 'string' && CHUNK_ERROR_RE.test(name)
}

/**
 * 取译文。en 词条是懒加载的（i18n/index.ts:33-49），它自己也可能就是那个加载失败的 chunk；
 * i18n 已配 fallbackLocale: 'zh-CN'，故 en 缺词条时自动回落中文，不会把原始 key 甩给访客。
 */
function tr(key: string): string {
  const text = i18n.global.t(key)
  // 兜底：万一某条词条两种语言都缺（翻译漏做），宁可显示中文兜底句也不显示 key
  return typeof text === 'string' && text && text !== key ? text : FALLBACK_TEXT[key] ?? ''
}

/** 极端兜底文案：仅在词条双缺失时使用（正常路径永远走 i18n） */
const FALLBACK_TEXT: Record<string, string> = {
  'loadError.title': '页面没有加载完',
  'loadError.desc': '可能是网络不稳，或者网站刚更新过。点下面按钮重新加载一次即可。',
  'loadError.offlineDesc': '当前设备处于离线状态。恢复网络后点下面按钮重新加载。',
  'loadError.retry': '重新加载',
  'loadError.backHome': '回平台首页'
}

/** 面板样式：纯字面值，light / dark / 纸 / 墨各一套 */
const PANEL_CSS = `
[${PANEL_ATTR}] {
  position: fixed;
  inset: 0;
  z-index: 3000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px 16px;
  box-sizing: border-box;
  background: #f5f5f5;
  color: #303133;
  font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', 'Segoe UI', sans-serif;
}
html.dark [${PANEL_ATTR}] { background: #141414; color: #e5eaf3; }
html[data-artist-theme='paper'] [${PANEL_ATTR}] { background: #F0E6CF; color: #262520; }
html[data-artist-theme='ink'] [${PANEL_ATTR}] { background: #171611; color: #ECE8DC; }
[${PANEL_ATTR}] .load-error-card {
  width: 100%;
  max-width: 420px;
  padding: 24px;
  box-sizing: border-box;
  border: 1px solid #e4e7ed;
  border-radius: 12px;
  background: #ffffff;
  text-align: center;
}
html.dark [${PANEL_ATTR}] .load-error-card { border-color: #414243; background: #1d1e1f; }
html[data-artist-theme='paper'] [${PANEL_ATTR}] .load-error-card { border-color: #E2D6BC; background: #FFFDF7; }
html[data-artist-theme='ink'] [${PANEL_ATTR}] .load-error-card { border-color: #2F2D24; background: #22201A; }
[${PANEL_ATTR}] .load-error-title { margin: 0; font-size: 17px; font-weight: 600; }
[${PANEL_ATTR}] .load-error-desc {
  margin: 10px 0 0;
  font-size: 14px;
  line-height: 1.7;
  color: #5f6369;
}
html.dark [${PANEL_ATTR}] .load-error-desc { color: #a3a6ad; }
html[data-artist-theme='paper'] [${PANEL_ATTR}] .load-error-desc { color: #5A564B; }
html[data-artist-theme='ink'] [${PANEL_ATTR}] .load-error-desc { color: #B8B3A4; }
[${PANEL_ATTR}] .load-error-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 12px;
  margin-top: 20px;
}
[${PANEL_ATTR}] .load-error-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 0 24px;
  border: none;
  border-radius: 999px;
  background: #356B69;
  color: #ffffff;
  font-family: inherit;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
}
[${PANEL_ATTR}] .load-error-btn:active { filter: brightness(0.92); }
[${PANEL_ATTR}] .load-error-link {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 0 8px;
  color: #5f6369;
  font-size: 14px;
  text-decoration: underline;
}
html.dark [${PANEL_ATTR}] .load-error-link { color: #a3a6ad; }
html[data-artist-theme='paper'] [${PANEL_ATTR}] .load-error-link { color: #5A564B; }
html[data-artist-theme='ink'] [${PANEL_ATTR}] .load-error-link { color: #B8B3A4; }
/* 面板就位后首屏静态壳没有意义了（它会一直停在「正在加载」误导人） */
[${PANEL_ATTR}] ~ .boot-shell,
body:has([${PANEL_ATTR}]) .boot-shell { display: none; }
`

function ensureStyles(): void {
  if (document.getElementById('load-error-panel-style')) return
  const style = document.createElement('style')
  style.id = 'load-error-panel-style'
  style.textContent = PANEL_CSS
  document.head.appendChild(style)
}

/** 渲染可重试面板（幂等：已存在则不再插第二块） */
export function renderLoadErrorPanel(): void {
  if (document.querySelector(`[${PANEL_ATTR}]`)) return
  ensureStyles()

  const root = document.createElement('div')
  root.setAttribute(PANEL_ATTR, '')
  root.setAttribute('role', 'alert')

  const card = document.createElement('div')
  card.className = 'load-error-card'

  const title = document.createElement('p')
  title.className = 'load-error-title'
  title.textContent = tr('loadError.title')

  const desc = document.createElement('p')
  desc.className = 'load-error-desc'
  desc.textContent = navigator.onLine === false ? tr('loadError.offlineDesc') : tr('loadError.desc')

  const actions = document.createElement('div')
  actions.className = 'load-error-actions'

  const retry = document.createElement('button')
  retry.type = 'button'
  retry.className = 'load-error-btn'
  retry.textContent = tr('loadError.retry')
  // 重试前清掉护栏：用户显式要求重试，就再给自动重载一次机会（真失败也只是回落到面板）
  retry.addEventListener('click', () => {
    safeSessionRemoveItem(RELOAD_GUARD_KEY)
    window.location.reload()
  })
  actions.appendChild(retry)

  // 「回首页」只在不在首页时给：当前页本身是首页还「回首页」= 原地打转
  if (window.location.pathname !== '/') {
    const home = document.createElement('a')
    home.className = 'load-error-link'
    home.href = '/'
    home.textContent = tr('loadError.backHome')
    actions.appendChild(home)
  }

  card.appendChild(title)
  card.appendChild(desc)
  card.appendChild(actions)
  root.appendChild(card)
  document.body.appendChild(root)
}

/**
 * 撤掉面板并复位自动重载护栏。
 * 调用点只有路由 afterEach（一次**成功**的客户端导航）：成功导航本身就证明 chunk 回来了，
 * 护栏理应清空，下次发版再撞上旧 chunk 时还能自动重载一次。
 * 注意自动重载走 window.location.reload()（整页重载），不经过 afterEach，
 * 所以这里的清理不会让「同一路径同一错误」在重载后再次触发重载 —— 见报告里的死循环实测。
 */
export function clearLoadErrorPanel(): void {
  document.querySelector(`[${PANEL_ATTR}]`)?.remove()
  // 只在护栏真的置过位时才写：afterEach 每次成功导航都会调本函数，
  // 无脑写等于每次切页都做一次无意义的 sessionStorage 写（首屏加载也算一次）。
  if (safeSessionGetItem(RELOAD_GUARD_KEY)) safeSessionSetItem(RELOAD_GUARD_KEY, '')
}

/**
 * 自动重载一次（防刷新死循环）：
 * 只有能记住失败签名时才刷新。禁用存储或配额满时直接展示错误面板。
 */
function shouldAutoReload(signature: string): boolean {
  if (navigator.onLine === false || safeSessionGetItem(RELOAD_GUARD_KEY) === signature) return false
  safeSessionSetItem(RELOAD_GUARD_KEY, signature)
  return safeSessionGetItem(RELOAD_GUARD_KEY) === signature
}

/**
 * 统一入口：router.onError 与 window 级错误监听都走这里。
 * 非 chunk 错误直接忽略——本模块不做全局错误上报（那是 main.ts errorHandler + Sentry 的职责）。
 */
export function reportLoadError(err: unknown): void {
  if (!isChunkLoadError(err)) return
  if (document.querySelector(`[${PANEL_ATTR}]`)) return
  const message = typeof err === 'string' ? err : String((err as { message?: unknown })?.message ?? '')
  const signature = `${window.location.pathname}::${message.slice(0, 120)}`
  if (shouldAutoReload(signature)) {
    window.location.reload()
    return
  }
  renderLoadErrorPanel()
}

/**
 * 非路由来源的 chunk 失败兜底：
 *   - `vite:preloadError`：Vite 对 <link rel=modulepreload>/动态 import 预加载失败的标准事件
 *     （vite/dist/node/chunks/*.js 里 `handlePreloadError` 派发，cancelable）；
 *   - `error`：某些浏览器只在 window 上报（无 Vite 事件）；
 *   - `unhandledrejection`：组件里裸调 import() 且无人 catch 时会落到这里。
 * 三者最终都过 isChunkLoadError，不会误吞普通运行时异常。
 */
export function installGlobalLoadErrorHandler(): void {
  window.addEventListener('vite:preloadError', (event) => {
    // preventDefault 阻止 Vite 把同一个错误再抛给 window.onerror（重复渲染路径）
    event.preventDefault()
    reportLoadError((event as Event & { payload?: unknown }).payload)
  })
  window.addEventListener('error', (event) => {
    reportLoadError(event.error ?? event.message)
  })
  window.addEventListener('unhandledrejection', (event) => {
    reportLoadError(event.reason)
  })
}
