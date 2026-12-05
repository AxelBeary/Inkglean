/**
 * 过程稿（迁移 v81）纯逻辑：排序口径 + 双版对比的比例计算。
 *
 * 排序口径（原 TrackOrder.vue 的 sortedPreviews 注释，D2 拆卡时随实现整段搬来，勿删）：
 * 迁移 v81: 过程稿时间倒序——契约只约定「时间倒序」而未钉服务端排序，这里兜住；
 * 同刻（并发上传）按 id 倒序，保证渲染顺序稳定不跳。
 *
 * 为什么单独成文件：客户查单卡（TrackPreviewsCard）、双版对比（PreviewCompare）与画师面板
 * （PreviewPanel）必须共用同一口径，避免三处各写一份排序后在「最新两版」上打架。
 */

/** 过程稿行（客户侧 ClientOrderPreview / 画师侧 ArtistOrderPreview 的公共下界） */
export interface PreviewRowLike {
  id: number
  url: string
  caption?: string | null
  createdAt: string
}

/** 时间倒序；同刻按 id 倒序。不可变：返回新数组，不排序调用方数据 */
export function sortPreviews<T extends PreviewRowLike>(list: readonly T[] | null | undefined): T[] {
  return [...(list || [])].sort((a, b) => {
    const ta = Date.parse(a.createdAt) || 0
    const tb = Date.parse(b.createdAt) || 0
    return tb - ta || b.id - a.id
  })
}

/** 双版对比的默认两版（最新两版，顺序与时间倒序一致：A 最新、B 次新）；不足两张返回空数组 */
export function pickLatestTwo<T extends PreviewRowLike>(list: readonly T[] | null | undefined): T[] {
  return sortPreviews(list).slice(0, 2)
}

/**
 * 卷帘分割比例：钳制到 0..100（百分比）。
 * - 数字：正常钳制（0 / 100 / 超界 / 负数）；
 * - 数字字符串（range input 的 value 是字符串）：转数后同样钳制；
 * - 非数字（undefined / null / NaN / Infinity / 对象）：回落中位 50，绝不把 NaN 灌进 clip-path。
 */
export function clampSplitPct(value: unknown): number {
  if (typeof value !== 'number' && typeof value !== 'string') return 50
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return 50
  return Math.min(100, Math.max(0, n))
}

/** 从 <img> 的 error 事件取失败的 src（灯箱/对比/缩略图共用；取 attribute 原值，浏览器补全的绝对 URL 不算） */
export function failingImageSrc(event: Event): string {
  const target = event.target as HTMLImageElement | null
  return target?.getAttribute?.('src') || ''
}
