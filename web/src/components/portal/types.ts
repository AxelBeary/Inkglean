/** 门户两侧的身份。字符串值同时用于 CSS 属性选择器（data-mem / data-active / data-hover）。 */
export type PortalSide = 'artist' | 'client'

/** 记忆键：存「上次选了哪一侧」，只影响接缝默认偏移，不影响是否展示选择页。 */
export const PORTAL_MEMORY_KEY = 'inkglean-portal-choice'

/**
 * 首屏右栏画师卡所需的最小字段。
 * 展示位条目（api 层 ShowcaseItem）结构上满足它；首屏组件只认这个窄类型、不 import api 层，
 * 保持「首屏零数据层依赖」（portalSplit.test 以源码里不出现 /api/ 锁这条）。
 */
export interface PortalHeroCard {
  subdomain: string
  name: string
  cover: { imagePath: string } | null
}

/**
 * 客户面板「先看看作品」的滚动落点 id。
 * 与冻结视觉稿（design/preview/home.html:60）和 B4 作品墙（PortalShowcaseWall.vue:6）同一个 id。
 * 目标区属 B4 管辖，故不在本卡渲染；找不到时 scrollToEl 静默返回。
 */
export const PORTAL_SHOWCASE_ID = 'showcase'