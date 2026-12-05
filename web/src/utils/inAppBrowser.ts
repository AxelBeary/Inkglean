/**
 * 内置浏览器（微信 / 手 Q / 微博 WebView）识别工具（A07-01）
 *
 * 用于一次性交付文件下载前拦截：国内社交 App 内置 WebView 常拦截 Blob / 附件下载，
 * 若未拦截直接调 deliveryDownloadStart 会消耗一次性下载机会并锁定交付物。
 */
export type InAppBrowserType = 'wechat' | 'qq' | 'weibo'

/**
 * 识别当前 User-Agent 是否属于社交 App 内置 WebView。
 *
 * 区分要点：
 * - 微信内置浏览器含 `MicroMessenger`（Android 微信同时带 `MQQBrowser`，故优先判微信）
 * - 微博内置浏览器含 `Weibo`
 * - 手 Q 内置 WebView 含词边界 `QQ/<版本号>`（如 `QQ/9.0.10.608`）；
 *   独立安装的 QQ 浏览器仅含 `MQQBrowser/` 或 `QQBrowser/`，不匹配 `\bQQ\/[\d.]+`
 */
export function detectInAppBrowser(ua?: string): InAppBrowserType | null {
  const raw = ua ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '')
  if (!raw) return null
  if (/MicroMessenger/i.test(raw)) return 'wechat'
  if (/Weibo/i.test(raw)) return 'weibo'
  if (/\bQQ\/[\d.]+/i.test(raw)) return 'qq'
  return null
}

/** 是否处于已知拦截下载的社交 App 内置浏览器 */
export function isInAppBrowser(ua?: string): boolean {
  return detectInAppBrowser(ua) !== null
}
