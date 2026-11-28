/**
 * 统计（埋点）同意 —— 2026-11-29 合规整改（裁决书冲突 8 / 界面清单 U5）
 *
 * 事实来源与边界（不要顺手扩大）：
 * - **只 gate 埋点发送**（`/api/events`）；访问日志（IP）与匿名凭证是服务所必需，不在本开关范围内。
 * - **默认关**：没有任何存储标记 = 不同意 → `trackEvent` 直接不入队。用户点了页脚开关才写 `allow`。
 * - **不碰 anon token**：匿名凭证同时被参考图上传与下单归属复用（关掉它上传直接 400），
 *   所以本模块只读自己的一把键，绝不读写 `huiyue_anon_token`。
 * - **撤回 = 本地标记 + 停发**：已入库的匿名事件无法按人删除（events 表只有 anon_id），
 *   政策如实写「联系管理员删除」，这里不承诺「关闭即删除已收集」。
 *
 * 存储键取值：'allow' | 'deny'（缺失/损坏一律按 deny 处理）；只写一个键，便于用户清站点数据。
 */
import { safeGetItem, safeRemoveItem, safeSetItem } from './storage'

export const STATS_CONSENT_KEY = 'huiyue_stats_consent'
/** 同意状态变化事件：track.ts 监听它做「关闭即停发」（不依赖 Vue 响应式） */
export const STATS_CONSENT_EVENT = 'huiyue:stats-consent'

export type StatsConsent = 'allow' | 'deny'

/** 当前是否允许发送匿名统计（默认关；未知取值一律视为不同意） */
export function isStatsAllowed(): boolean {
  return safeGetItem(STATS_CONSENT_KEY) === 'allow'
}

/** 当前存储态（未表态时返回 'deny'，供 UI 显示关着的开关） */
export function getStatsConsent(): StatsConsent {
  return isStatsAllowed() ? 'allow' : 'deny'
}

/**
 * 写入统计同意（true = 允许匿名统计）。
 * 关闭时写 'deny' 并广播事件：真实停发由 track.ts 清空未发队列完成。
 */
export function setStatsConsent(allowed: boolean): void {
  safeSetItem(STATS_CONSENT_KEY, allowed ? 'allow' : 'deny')
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(STATS_CONSENT_EVENT, { detail: { allowed } }))
  }
}

/** 清空选择（回到「未表态 = 不同意」；清除站点数据后同此口径） */
export function clearStatsConsent(): void {
  safeRemoveItem(STATS_CONSENT_KEY)
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(STATS_CONSENT_EVENT, { detail: { allowed: false } }))
  }
}
