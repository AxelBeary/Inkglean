/**
 * 画师可约状态：门户侧单一事实源（B2 / t-mwzxgnvm-o3sbix）
 *
 * 一处定义、四处消费（门户卡片状态点 / 状态文字 / 筛选器 / 读屏可访问名），
 * 禁止在组件里再写一份 `status === 'open' ? '可约稿' : …` 的映射。
 *
 * ── 三条硬口径 ───────────────────────────────────────────────────────
 * 1) **枚举是这四个**：open / full / break / hidden。
 *    唯一权威是 server/src/db/schema.ts:15 的 CHECK(status IN ('open','full','break','hidden'))。
 *    ⛔ 视觉稿（AGENTS/homepage-20261128/design/preview/styles.css）里叫 `rest`，
 *      那是原型的命名，**不照抄**——我们叫 break，变量也随枚举叫 --st-break。
 *
 * 2) **文案不新造**：labelKey 全部指向既有 i18n 词条 `common.status.*`
 *    （zh-CN.ts:260 / en.ts:260，中英已齐）。新写一份文案会和中英文案各存两份，
 *    改一处忘一处就是双语漂移。
 *
 * 3) **颜色只给变量名，不给色值**：dotVar 指向 portal-tokens.css 里
 *    `--st-open / --st-full / --st-break / --st-hidden`，而那几个又 var() 引用
 *    theme.css 的 --color-success/warning/info（亮暗两套由 theme.css:97-100 自带）。
 *    组件写 color: var(--st-open) 就自动跟随亮暗，不需要任何 html.dark 分支。
 *
 * ── 为什么不复用 constants/order.ts 的 ARTIST_STATUS_TYPE ──────────────
 * 那个是「状态 → Element Plus el-tag 的 type」（success/warning/danger/info），
 * 服务于带底色的 tag 徽章；门户首屏是**小圆点 + 文字**（设计稿 .dot），
 * 需要的是 CSS 变量名与文案 key。两者语义不同，不合并——合并会把 EP 的色彩语义
 * 绑到门户的 paper/ink 调色板上，又回到「改一处崩两处」。
 */

/** 画师可约状态枚举（与 server/src/db/schema.ts:15 的 CHECK 约束逐字一致） */
export const ARTIST_STATUSES = ['open', 'full', 'break', 'hidden'] as const

/** 单个状态的类型：字面量联合，写错字符串在编译期就红 */
export type ArtistStatus = (typeof ARTIST_STATUSES)[number]

/** 一条状态的全部展示事实：文案 key（既有 i18n 词条）+ 状态点 CSS 变量名 */
export interface ArtistStatusMeta {
  /** i18n 词条 key，指向 common.status.<status>（zh/en 均存在） */
  labelKey: `common.status.${ArtistStatus}`
  /** 短文案 key，指向 common.statusShort.<status>（后台/密集列表用） */
  shortLabelKey: `common.statusShort.${ArtistStatus}`
  /** 状态点的 CSS 变量名，色值宿在 portal-tokens.css（亮暗各一套） */
  dotVar: `--st-${ArtistStatus}`
  /** Element Plus tag type：门户里带底色徽章的场景（非圆点）用，与 constants/order.ts 同口径 */
  tagType: 'success' | 'warning' | 'danger' | 'info'
}

/**
 * 单一事实源表。
 * 类型是 Record<ArtistStatus, …> 而不是 Record<string, …>：
 * 少写一个状态（比如漏了 hidden）会直接编译失败，不会静默回落到 undefined。
 * 未登记的值（脏数据/后端新增枚举）一律走 artistStatusMeta() 的兜底。
 */
export const ARTIST_STATUS_META: Record<ArtistStatus, ArtistStatusMeta> = {
  open: {
    labelKey: 'common.status.open',
    shortLabelKey: 'common.statusShort.open',
    dotVar: '--st-open',
    tagType: 'success'
  },
  full: {
    labelKey: 'common.status.full',
    shortLabelKey: 'common.statusShort.full',
    dotVar: '--st-full',
    tagType: 'warning'
  },
  // 原型叫 rest，我们是 break（枚举权威见 server/src/db/schema.ts:15）
  break: {
    labelKey: 'common.status.break',
    shortLabelKey: 'common.statusShort.break',
    dotVar: '--st-break',
    tagType: 'danger'
  },
  hidden: {
    labelKey: 'common.status.hidden',
    shortLabelKey: 'common.statusShort.hidden',
    dotVar: '--st-hidden',
    tagType: 'info'
  }
}

/** 兜底：未知/缺失值按「隐藏」呈现（宁可视作不可约，也不能把脏数据画成「可约稿」） */
const FALLBACK: ArtistStatusMeta = ARTIST_STATUS_META.hidden

/** 运行时判定：任意字符串是否属于本枚举（类型守卫） */
export function isArtistStatus(value: unknown): value is ArtistStatus {
  return typeof value === 'string' && (ARTIST_STATUSES as readonly string[]).includes(value)
}

/**
 * 取一条展示事实。入参放宽到 string | null | undefined —— 后端字段是 TEXT，
 * 前端类型标注挡不住脏数据；未知值回落 hidden，保证 UI 永远有东西可画。
 */
export function artistStatusMeta(status: string | null | undefined): ArtistStatusMeta {
  return isArtistStatus(status) ? ARTIST_STATUS_META[status] : FALLBACK
}
