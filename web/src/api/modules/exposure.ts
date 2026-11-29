// 端点方法 · 展示位曝光与画师「悄悄话」（B7/v89）
// 由 api/index.ts（barrel）再导出，与既有 modules 同形（getJson/postJson + 类型化 DTO）
//
// 两个端点：
//   POST /portal/exposure            公开曝光上报（前端由 composables/useExposure.ts 走裸 sendBeacon，
//                                    不经本模块——埋点不能依赖请求拦截器/超时逻辑）；
//   POST /studio/:slug/quiet-note    画师后台一天一句（登录态，后端强制 slug === 自己）

import { postJson } from './http'
import type { QuietNoteResult } from '../types'

export const exposureApi = {
  /**
   * 取今天的「悄悄话」。
   *
   * 注意这是 **POST**：本接口有副作用（会说掉今天那句，写 artists.quiet_note_day）。
   * 挂在 GET 上会被缓存/预取/重放吞掉当天的话。
   *
   * 返回值 note === null 表示「今天不打扰」——不是错误，调用方**不要渲染任何东西**。
   */
  quietNote: (slug: string): Promise<QuietNoteResult> => postJson(`/studio/${encodeURIComponent(slug)}/quiet-note`)
}
