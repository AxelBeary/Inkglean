/**
 * 门户 token 作用域开关（B2 / t-mwzxgnvm-o3sbix）
 *
 * portal-tokens.css 的全部变量写在 html[data-portal] 上（与 artist-tokens.css 的
 * html[data-artist-theme] 同一套隔离办法）。本 composable 负责在门户页挂载期间
 * 把该属性挂到 <html>，离开时摘掉 —— 后台（data-artist-theme）与公开画师页
 * （--pal-*）在门户之外运行时拿不到门户的任何 token 值。
 *
 * 为什么在 setup 里同步设、而不是 onMounted：
 * 门户首屏背景就吃 --paper/--night，onMounted 在首次绘制之后才跑，会先闪一帧
 * 无 token 的兜底色。setup 是同步的，attribute 在首帧前就位。
 *
 * 为什么用计数器而不是直接 remove：
 * 门户未来会有多级页面（t-mwzr5o39）与页面间过渡，out-in 过渡期间新旧两个组件
 * 会在同一帧里经历 unmount→mount，简单 remove 会让接缝闪一下。计数器保证
 * 「最后一个离开的人」才摘属性。
 */
import { onScopeDispose } from 'vue'

/** <html> 上的门户作用域属性名（portal-tokens.css 的选择器依据，改这里必须同步改那边） */
export const PORTAL_ATTR = 'data-portal'

/** 当前持有作用域的组件计数（模块级，跨组件共享） */
let holders = 0

/** 进入门户作用域；返回 {@link exitPortalScope} 供 onScopeDispose 使用 */
export function enterPortalScope(): void {
  holders += 1
  document.documentElement.setAttribute(PORTAL_ATTR, '')
}

/** 离开门户作用域；计数归零时才真正摘属性 */
export function exitPortalScope(): void {
  holders = Math.max(0, holders - 1)
  if (holders === 0) document.documentElement.removeAttribute(PORTAL_ATTR)
}

/**
 * 季节皮肤接口（只留接线，不填任何具体节日）。
 * 皮肤卡由门户布局调用：usePortalScope({ season: 'xxx' }) → <html data-season="xxx">，
 * 具体覆盖值写在 portal-tokens.css 末尾的「季节皮肤」占位处（亮暗必须成对）。
 */
export interface PortalScopeOptions {
  /** 季节皮肤 key；不传表示默认皮肤（不挂 data-season） */
  season?: string
}

/** 门户页 setup 里调用一次即可；随组件作用域自动解绑 */
export function usePortalScope(options: PortalScopeOptions = {}): void {
  enterPortalScope()
  if (options.season) document.documentElement.setAttribute('data-season', options.season)

  onScopeDispose(() => {
    document.documentElement.removeAttribute('data-season')
    exitPortalScope()
  })
}
