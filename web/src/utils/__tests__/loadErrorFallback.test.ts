// chunk 加载失败兜底测试（P0-1）
// 覆盖：chunk 错误判别、面板渲染与幂等、自动重载只放行一次、成功导航清理、全局监听接线
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import {
  isChunkLoadError,
  reportLoadError,
  renderLoadErrorPanel,
  clearLoadErrorPanel,
  installGlobalLoadErrorHandler,
  PANEL_ATTR,
  RELOAD_GUARD_KEY
} from '../loadErrorFallback'
import i18n from '../../i18n/index'

/**
 * 测试进程里 navigator.language 是 en-US，i18n 会把 locale 定成 'en'；
 * 而 en 词条是懒加载的（ensureEn），本测试不触发它 → 每条断言都会刷
 * 「Not found 'loadError.x' key in 'en' locale」再回落 zh-CN。
 * 回落本身是对的（那正是线上 en 词条 chunk 挂掉时的行为），但噪音会盖住真实失败，
 * 故这里显式钉到 zh-CN；英文态回落另有一条独立断言（见下方 fallback 用例）。
 */
beforeAll(() => {
  i18n.global.locale.value = 'zh-CN'
})

/** 抓一条 message 与真实浏览器一致的 chunk 失败错误 */
function chunkError(): Error {
  return new TypeError(
    'Failed to fetch dynamically imported module: https://example.test/assets/LandingPage-abc123.js'
  )
}

describe('isChunkLoadError（P0-1 判别）', () => {
  it('三种典型 chunk 失败 message 全部识别', () => {
    expect(isChunkLoadError(chunkError())).toBe(true)
    expect(isChunkLoadError(new Error('Importing a module script failed.'))).toBe(true)
    expect(isChunkLoadError(new Error('Loading chunk 42 failed.'))).toBe(true)
    expect(isChunkLoadError(new Error('Unable to preload CSS for /assets/x.css'))).toBe(true)
    expect(isChunkLoadError('Failed to fetch dynamically imported module: x.js')).toBe(true)
  })

  it('普通运行时错误不被吞（那是 main.ts errorHandler 的活）', () => {
    expect(isChunkLoadError(new Error('Cannot read properties of undefined'))).toBe(false)
    expect(isChunkLoadError(new TypeError("Cannot read properties of null (reading 'x')"))).toBe(false)
    expect(isChunkLoadError(null)).toBe(false)
    expect(isChunkLoadError(undefined)).toBe(false)
    expect(isChunkLoadError('')).toBe(false)
    // name 上也带特征（某些浏览器只保留 name）
    const named = new Error('boom')
    named.name = 'ChunkLoadError'
    expect(isChunkLoadError(named)).toBe(true)
  })
})

describe('面板渲染（P0-1 可重试面板）', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
    document.getElementById('load-error-panel-style')?.remove()
    sessionStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('渲染出标题/说明/重试按钮/回首页，且带 role=alert', () => {
    renderLoadErrorPanel()
    const panel = document.querySelector(`[${PANEL_ATTR}]`)
    expect(panel).toBeTruthy()
    expect(panel?.getAttribute('role')).toBe('alert')
    // 文案走 i18n：zh-CN 是预载语言，断言中文原文（英文态由 fallbackLocale 保证不甩 key）
    expect(panel?.querySelector('.load-error-title')?.textContent).toBe('页面没有加载完')
    expect(panel?.querySelector('.load-error-desc')?.textContent).toContain('网络')
    expect(panel?.querySelector('button.load-error-btn')?.textContent).toBe('重新加载')
  })

  it('幂等：重复渲染不会插第二块', () => {
    renderLoadErrorPanel()
    renderLoadErrorPanel()
    renderLoadErrorPanel()
    expect(document.querySelectorAll(`[${PANEL_ATTR}]`).length).toBe(1)
  })

  it('样式只注入一次', () => {
    renderLoadErrorPanel()
    renderLoadErrorPanel()
    expect(document.querySelectorAll('#load-error-panel-style').length).toBe(1)
  })

  it('非首页才给「回首页」，首页不给自己绕圈', () => {
    // happy-dom 默认 location.pathname 为 '/'
    renderLoadErrorPanel()
    expect(document.querySelector('.load-error-link')).toBeNull()
  })

  it('clearLoadErrorPanel 撤掉面板并复位自动重载护栏', () => {
    renderLoadErrorPanel()
    sessionStorage.setItem(RELOAD_GUARD_KEY, '/x::sig')
    clearLoadErrorPanel()
    expect(document.querySelector(`[${PANEL_ATTR}]`)).toBeNull()
    // 复位成空串（不是 delete）：safeSessionSetItem 语义，读回来假值即视为未置位
    expect(sessionStorage.getItem(RELOAD_GUARD_KEY)).toBeFalsy()
  })
})

describe('reportLoadError（P0-1 自动重载护栏）', () => {
  let reloadSpy: ReturnType<typeof vi.fn>

  beforeEach(() => {
    document.body.innerHTML = ''
    sessionStorage.clear()
    reloadSpy = vi.fn()
    // happy-dom 的 location.reload 不可直接赋值，用 defineProperty 覆盖
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...window.location, pathname: '/artist/ajiu', reload: reloadSpy }
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('首次 chunk 失败：自动重载一次，不渲染面板', () => {
    reportLoadError(chunkError())
    expect(reloadSpy).toHaveBeenCalledTimes(1)
    expect(document.querySelector(`[${PANEL_ATTR}]`)).toBeNull()
  })

  it('同一路径 + 同一错误第二次：不再重载，改渲染面板（防刷新死循环）', () => {
    reportLoadError(chunkError())
    expect(reloadSpy).toHaveBeenCalledTimes(1)
    // 护栏已在 sessionStorage 里留下该签名；模拟「重载后又失败一次」
    reportLoadError(chunkError())
    expect(reloadSpy).toHaveBeenCalledTimes(1) // 没有第二次 reload
    expect(document.querySelector(`[${PANEL_ATTR}]`)).not.toBeNull()
  })

  it('无法记录重载标记时直接给面板，避免循环重载', () => {
    vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => { throw new Error('quota') } })
    reportLoadError(chunkError())
    expect(reloadSpy).not.toHaveBeenCalled()
    expect(document.querySelector(`[${PANEL_ATTR}]`)).not.toBeNull()
  })

  it('离线时直接放弃自动重载，立刻给面板', () => {
    vi.stubGlobal('navigator', { ...navigator, onLine: false })
    reportLoadError(chunkError())
    expect(reloadSpy).not.toHaveBeenCalled()
    expect(document.querySelector(`[${PANEL_ATTR}]`)).not.toBeNull()
  })

  it('非 chunk 错误：既不重载也不出面版', () => {
    reportLoadError(new Error('Cannot read properties of undefined'))
    expect(reloadSpy).not.toHaveBeenCalled()
    expect(document.querySelector(`[${PANEL_ATTR}]`)).toBeNull()
  })
})

describe('installGlobalLoadErrorHandler（P0-1 window 级接线）', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
    sessionStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('vite:preloadError 能触发兜底路径（走 reportLoadError）', () => {
    installGlobalLoadErrorHandler()
    // 预置护栏使路径直接落到面板，避免真的调 reload
    sessionStorage.setItem(RELOAD_GUARD_KEY, '/::x')
    const evt = new Event('vite:preloadError', { cancelable: true }) as Event & { payload?: unknown }
    evt.payload = chunkError()
    const prevented = vi.spyOn(evt, 'preventDefault')
    window.dispatchEvent(evt)
    // preventDefault 调用说明我们接管了这条事件（不再让 Vite 重复抛给 onerror）
    expect(prevented).toHaveBeenCalled()
  })

  it('英文词条缺失时回落中文，绝不把原始 key 甩给访客', () => {
    // 模拟线上真实场景：「en 词条 chunk 就是那个挂掉的 chunk」，locale 已切 en 但 en 未载入。
    // 注意必须显式清空 en 再断言——全量跑时前面别的用例可能已经把 en 载进来了
    // （单文件跑与全量跑进程状态不同，这条断言曾因此在全量门禁里假红）。
    const savedEn = i18n.global.getLocaleMessage('en')
    i18n.global.setLocaleMessage('en', {})
    const savedLocale = i18n.global.locale.value
    try {
      i18n.global.locale.value = 'en'
      renderLoadErrorPanel()
      const title = document.querySelector('.load-error-title')?.textContent ?? ''
      // 回落到必定预载的 zh-CN，且不是原始 key
      expect(title).toBe('页面没有加载完')
      expect(title).not.toBe('loadError.title')
    } finally {
      i18n.global.setLocaleMessage('en', savedEn)
      i18n.global.locale.value = savedLocale
    }
  })

  it('unhandledrejection 携带 chunk 错误时也进兜底', () => {
    installGlobalLoadErrorHandler()
    sessionStorage.setItem(RELOAD_GUARD_KEY, '/::x')
    // happy-dom 的 PromiseRejectionEvent 构造可能不完整，用普通 Event + reason 兜底
    const evt = new Event('unhandledrejection') as Event & { reason?: unknown }
    evt.reason = chunkError()
    window.dispatchEvent(evt)
    expect(document.querySelector(`[${PANEL_ATTR}]`)).not.toBeNull()
  })
})
