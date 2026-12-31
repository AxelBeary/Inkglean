import type { RouteLocationNormalizedLoaded, Router } from 'vue-router'

/** 登录和路由守卫只接受同源、以单斜线开头的站内路径。 */
export function isSafeInternalRedirect(raw: unknown): raw is string {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return false
  try {
    const url = new URL(raw, window.location.origin)
    if (url.origin !== window.location.origin) return false
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
    const decoded = decodeURIComponent(url.pathname + url.search)
    return !decoded.startsWith('//') && !decoded.startsWith('/\\')
  } catch {
    return false
  }
}

/** 一次读取直达口令，替换当前历史记录，重复参数也要清除但不使用。 */
export async function consumeQueryToken(route: RouteLocationNormalizedLoaded, router: Router): Promise<string> {
  const { token, ...query } = route.query
  if (token === undefined) return ''
  const original = route.fullPath
  const target = { query, hash: route.hash }
  let failed: boolean
  try {
    failed = !!(await router.replace(target))
  } catch {
    failed = true
  }
  // 守卫中断时仍要抹去地址栏中的口令，不覆盖已经完成的其他导航。
  if (failed && router.options.history.location === original) {
    router.options.history.replace(router.resolve(target).fullPath)
  }
  return typeof token === 'string' ? token : ''
}
