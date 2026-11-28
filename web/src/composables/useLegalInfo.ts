/**
 * useLegalInfo — 公开法务信息（版本号 + 站方四字段）单次加载与共享缓存
 *
 * 消费方：
 * - 下单页（useOrderForm）：提交时带 `agreementVersionDisplayed`；B 勾的夹注要填地区/接收方/邮箱
 * - 客户追踪页：首次打开的一行告知（地区 + 邮箱）
 * - 条款页（LegalDoc）：动态站方信息（由 fe-text 侧接入，本 composable 可复用）
 *
 * 口径：
 * - 版本号的唯一事实源是服务端常量（`GET /api/legal/info`），**不再**用 i18n 的 updated 串；
 * - 站方四字段未填全时服务端返回 null：调用方据此隐藏出境章/联系方式行，不做本地假值；
 * - 读取失败不阻断页面（返回 null），下单由服务端 400/409 兜底，不在前端伪造版本号。
 */
import { ref } from 'vue'
import type { Ref } from 'vue'
import { legalApi } from '../api'
import type { LegalInfo } from '../api/types'

/** 模块级缓存：同一页面生命周期内多处消费只打一次请求 */
let cachedInfo: LegalInfo | null = null
let pending: Promise<LegalInfo | null> | null = null

/** 测试与「条款已更新」场景用：清缓存后下次重新拉 */
export function resetLegalInfoCache(): void {
  cachedInfo = null
  pending = null
}

/**
 * 读取法务信息（并发去重 + 缓存）。
 * @param force true 时绕过缓存重新请求（如收到 409 LEGAL_UPDATED 后）
 */
export function loadLegalInfo(force = false): Promise<LegalInfo | null> {
  if (!force && cachedInfo) return Promise.resolve(cachedInfo)
  if (!force && pending) return pending
  const request = legalApi.getInfo()
    .then((info) => {
      cachedInfo = info
      return info
    })
    .catch(() => null) // 读不到不打断页面；版本漂移由服务端 409 兜底
    .finally(() => {
      if (pending === request) pending = null
    })
  pending = request
  return request
}

/** 当前是否已有缓存（模板/计算属性里的同步判定用） */
export function peekLegalInfo(): LegalInfo | null {
  return cachedInfo
}

/** 站方四字段是否填全（未填全时隐藏出境章与运营者联系方式行） */
export function isSiteInfoComplete(info: LegalInfo | null): boolean {
  return !!(info?.operatorName && info?.contactEmail && info?.serverRegion && info?.cloudProvider)
}

export interface UseLegalInfoReturn {
  info: Ref<LegalInfo | null>
  loading: Ref<boolean>
  reload: (force?: boolean) => Promise<LegalInfo | null>
}

/** 组件级封装：挂载即读缓存并补拉一次；reload 供 409 后刷新版本 */
export function useLegalInfo(): UseLegalInfoReturn {
  const info = ref<LegalInfo | null>(cachedInfo)
  const loading = ref(!cachedInfo)

  async function reload(force = true): Promise<LegalInfo | null> {
    loading.value = true
    try {
      const next = await loadLegalInfo(force)
      info.value = next
      return next
    } finally {
      loading.value = false
    }
  }

  void reload(false)

  return { info, loading, reload }
}
