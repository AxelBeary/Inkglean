// 门户首屏与作品墙共用的公开数据，展示位封面可为空。

import type { CustomLink, ArtistStatus } from './artist'

/**
 * 展示位条目：= 画师公开列表项 + `rank`（管理员手工编排顺序，0 起）。
 * rank 是**运营排序位**，与 `artists.status`（画师自述接稿态）正交，不得复用。
 */
export interface ShowcaseItem {
  id: number
  subdomain: string
  name: string
  avatar: string | null
  bio: string | null
  status: ArtistStatus
  customLinks: CustomLink[]
  /** 管理员手工排序位，升序即展示顺序（0 起，无并列） */
  rank: number
  /** 代表作（画师封面优先，平台下架的不参与）；null = 暂无可公开作品 → 前端回落渐变占位 */
  cover: ShowcaseCover | null
}

/** 展示位代表作（后端 showcase.service.ShowcaseCover） */
export interface ShowcaseCover {
  id: number
  /** uploads 根下的相对路径（拼 /uploads/ 前缀即可访问） */
  imagePath: string
  title: string | null
  width: number | null
  height: number | null
}

/** GET /api/public/showcase 响应 */
export interface ShowcaseResult {
  items: ShowcaseItem[]
}

/**
 * GET /api/public/github-version 响应。
 * `live:false` = 服务端没拉到 GitHub（超时/限流/离线）：**四个字段全 null，不是 500**。
 * 前端据此显示「—」，绝不硬编码版本号（制作人 2026-11-28 拍板：防止以后部署方式变了还要回来维护）。
 */
export interface GithubVersionResult {
  live: boolean
  tag: string | null
  publishedAt: string | null
  url: string | null
}
