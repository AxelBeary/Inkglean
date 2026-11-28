// API 边界 DTO · 展示位曝光与画师「悄悄话」（B7/v89）
// 形状以 server/src/features/exposure/ 为唯一事实源；
// 本文件经 api/types.ts（barrel）再导出，下游 import 路径与既有域文件同形。

/** POST /studio/:slug/quiet-note 响应 */
export interface QuietNoteResult {
  /** 今天该说的那一句；null = 今天不打扰（没内容 / 今天已说过 / 昨天 0 曝光） */
  note: string | null
}
