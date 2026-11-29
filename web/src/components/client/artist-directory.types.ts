// 全部画师页（B5）内部共享类型：工具栏 chip 与视图两侧共用，避免 .vue 之间互相导出类型。
import type { ArtistStatus } from '../../api/types'

/** 筛选口径：all + 三种自述状态。hidden 不在其中（隐藏画师不进列表，也不能被 URL 绕过） */
export type DirectoryFilter = 'all' | Extract<ArtistStatus, 'open' | 'full' | 'break'>

export interface StatusChip {
  id: DirectoryFilter
  label: string
  n: number
  active: boolean
}
