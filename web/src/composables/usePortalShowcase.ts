import { ref } from 'vue'
import { portalApi } from '../api/index'
import type { ShowcaseItem, ShowcaseResult, GithubVersionResult } from '../api/types'

/** 数据源（可注入，便于单测覆盖失败路径；生产走默认实现） */
export interface PortalDataSource {
  getShowcase: () => Promise<ShowcaseResult>
  getGithubVersion: () => Promise<GithubVersionResult>
}

export const defaultPortalSource: PortalDataSource = portalApi

/** 展示位：items 已按 rank 升序；loading / error 三态独立可判（空态 ≠ 断网态） */
export function usePortalShowcase(source: PortalDataSource = defaultPortalSource) {
  const items = ref<ShowcaseItem[]>([])
  const loading = ref(true)
  /** true = 请求失败（断网/5xx）。与「后端说没有展示位」是两种状态，文案与出口都不同 */
  const error = ref(false)

  let generation = 0
  function clear() {
    ++generation
    items.value = []
    loading.value = true
    error.value = false
  }

  async function load(): Promise<void> {
    const request = ++generation
    loading.value = true
    error.value = false
    try {
      const res = await source.getShowcase()
      if (request !== generation) return
      items.value = [...(res?.items ?? [])].sort((a, b) => a.rank - b.rank)
    } catch {
      if (request !== generation) return
      error.value = true
      items.value = []
    } finally {
      if (request === generation) loading.value = false
    }
  }

  return { items, loading, error, load, clear }
}

/**
 * GitHub 最新版本号。
 * result 原样透出服务端响应；渲染层据此判 live / tag，**任何分支都不写死版本号**
 * ——硬编码正是制作人要避免的维护负担。
 */
export function useGithubVersion(source: PortalDataSource = defaultPortalSource) {
  const result = ref<GithubVersionResult | null>(null)
  const loading = ref(true)

  async function load(): Promise<void> {
    loading.value = true
    try {
      result.value = await source.getGithubVersion()
    } catch {
      // 接口挂了也走「—」：置 null，不伪造 live:true
      result.value = null
    } finally {
      loading.value = false
    }
  }

  return { result, loading, load }
}
