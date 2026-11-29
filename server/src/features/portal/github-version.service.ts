// ============================================
// GitHub 最新 Release 代理（门户公开端点 GET /api/public/github-version）
//
// 为什么要有它：首页要显示「当前版本 / 最新版本」，但版本号**不能在前端写死**——
// 部署方式一变（换仓、换 tag 规则、镜像站）就要回来改前端。故由服务端代理 GitHub
// releases/latest，前端只消费 { tag, publishedAt, url, live }。
//
// ⛔ 明确不做（制作人 2026-11-28 拍板）：stars / forks / issues / watchers 一律不取。
//   只读 tag_name / published_at / html_url 三个字段，其余响应体一概不解析——
//   取多了既有隐私面扩大的问题，也会让「首页不能因为 GitHub 变了而崩」这个承诺更难守。
//
// 三个硬约束（卡面冻结）：
//   1. **4 秒超时**（AbortController）。首页首屏等不起；GitHub 慢时宁可降级。
//   2. **内存缓存 30 分钟**。GitHub 未认证限流 60 次/小时/IP，首页流量会瞬间打爆；
//      失败结果**同样缓存**（否则 GitHub 挂了时每个访客都触发一次 4 秒挂等，放大故障）。
//   3. **失败返回 live:false + 字段全 null，绝不 500**。首页不能因为 GitHub 挂了而挂。
//
// 与 admin/version.service.ts 的分工：那个是管理后台「更新检查」面板（拉 master commit，
// 8 秒超时 / 15 分钟缓存，只给管理员看）；本文件是门户公开面（拉 latest release，4 秒 / 30 分钟）。
// 两者抓的是不同的 GitHub API、缓存节奏与超时不同，刻意不共用——合并会让改一边就动另一边。
// ============================================

/** GitHub 仓库（与 admin/version.service.ts 的 REPO_URL 同仓） */
export const GITHUB_REPO = 'AxelBeary/Inkglean'
const LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`

/** 超时：首页首屏等不起；4 秒是卡面冻结值 */
export const FETCH_TIMEOUT_MS = 4_000
/** 内存缓存：30 分钟（卡面冻结值） */
export const CACHE_TTL_MS = 30 * 60 * 1000

/** 对外契约（卡面冻结形状） */
export interface GithubVersionResult {
  /** release tag（如 v1.2.0）；取不到为 null */
  tag: string | null
  /** release 发布时间（ISO 字符串，GitHub 原值）；取不到为 null */
  publishedAt: string | null
  /** release 页面链接；取不到为 null */
  url: string | null
  /** true = 本次真的从 GitHub 拿到了数据（含缓存命中的成功值）；false = 降级态 */
  live: boolean
}

/** 缓存条目：成功与失败都缓存（失败缓存是防雪崩的关键，见头注释约束 2） */
interface ReleaseCache {
  at: number
  value: GithubVersionResult
}

let cache: ReleaseCache | null = null

/** 降级结果（失败一律它，绝不抛错让路由变 500） */
function degraded(): GithubVersionResult {
  return { tag: null, publishedAt: null, url: null, live: false }
}

/**
 * 取最新 release 版本信息（30 分钟内存缓存）。
 *
 * @param force 绕过缓存（测试与将来的「刷新」用；公开端点不暴露此参数）
 */
export async function getLatestRelease(force = false): Promise<GithubVersionResult> {
  if (!force && cache && Date.now() - cache.at < CACHE_TTL_MS) {
    return cache.value
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const headers: Record<string, string> = {
      // GitHub API 要求带 User-Agent，缺了直接 403
      'User-Agent': `inkglean-portal`,
      Accept: 'application/vnd.github+json'
    }
    // GITHUB_TOKEN 可选：有就带上，未认证限流 60 次/小时 → 认证 5000 次/小时。
    // 缺省不报错（自部署实例大多不配），绝不能因为没配 token 就拒绝服务。
    const token = process.env.GITHUB_TOKEN
    if (token) headers.Authorization = `Bearer ${token}`

    const res = await fetch(LATEST_RELEASE_API, { headers, signal: controller.signal })
    if (!res.ok) {
      // 404（仓库没有 release）/ 403（限流）/ 5xx 一律同款降级，不区分原因：
      // 对首页而言「拿不到」就是拿不到，把 GitHub 的错误码透给访客没有意义。
      cache = { at: Date.now(), value: degraded() }
      return cache.value
    }
    const data = await res.json() as {
      tag_name?: unknown
      published_at?: unknown
      html_url?: unknown
    }
    const tag = typeof data.tag_name === 'string' && data.tag_name ? data.tag_name : null
    const publishedAt = typeof data.published_at === 'string' && data.published_at ? data.published_at : null
    const url = typeof data.html_url === 'string' && data.html_url ? data.html_url : null
    // 三个字段全空 = 拿到的不是一份能用的 release，按降级处理（live:false）
    const live = tag !== null
    const value: GithubVersionResult = live
      ? { tag, publishedAt, url, live: true }
      : degraded()
    cache = { at: Date.now(), value }
    return value
  } catch {
    // 超时（AbortError）/ DNS / 网络不可达：一律降级，绝不向上抛
    cache = { at: Date.now(), value: degraded() }
    return cache.value
  } finally {
    clearTimeout(timer)
  }
}

/** 测试钩子：清缓存（对齐 admin/version.service.ts 的 _resetLatestCache 命名） */
export function _resetReleaseCache(): void {
  cache = null
}
