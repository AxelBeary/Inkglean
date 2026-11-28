// 端点方法 · 门户公开数据（展示位 + GitHub 版本号）
// ⚠ B1 后端卡（t-mwzxgd9c-6w0kr6）尚未落地这两个端点，当前由
//    web/src/composables/usePortalShowcase.ts 的 mock 层顶替。
//    接口落地后**只需把该 composable 里的 `MOCK_SHOWCASE` / `USE_MOCK` 关掉**，
//    本文件的 URL 与方法已按卡面写定，无需再动。

import { getJson } from './http'
import type { ShowcaseResult, GithubVersionResult } from '../types'

export const portalApi = {
  /** GET /api/public/showcase — 编辑精选展示位（管理员手工排序，rank 升序） */
  getShowcase: (): Promise<ShowcaseResult> => getJson('/public/showcase'),
  /**
   * GET /api/public/github-version — 最新发行版号。
   * 服务端拉不到 GitHub 时返回 `{ live: false, tag: null, ... }`，**不是 500**：
   * 首页不能因为 GitHub 挂了而挂（卡面「④ GitHub 版本代理」明确要求）。
   */
  getGithubVersion: (): Promise<GithubVersionResult> => getJson('/public/github-version')
}
