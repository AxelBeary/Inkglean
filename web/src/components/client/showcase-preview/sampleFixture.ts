/**
 * sampleFixture — REQ-045 I08 / T14 门面骨架试样的脱敏示例素材
 *
 * 定位（红线）：本文件只服务 showcase-preview/ 下的三种门面骨架原型，
 * 与正式公开模板（ArtistHome.vue / views/client/templates/*）零关联，不接任何真实接口。
 * 脱敏承诺：不含真实账号、真实联系方式、私密查单链接；所有文案走 i18n 键
 * （showcasePreview.sample.* 命名空间，中文实体在 locales/zh-CN.ts），图片为内联 SVG 占位。
 * 三种骨架（画廊 / 品牌 / 橱窗）消费同一份 ShowcaseSampleData，作品与报价数值严格一致。
 */

/** 骨架 id（与切换器 TABS 一一对应） */
export type SkeletonId = 'gallery' | 'brand' | 'shop'

/** 商品橱窗分类（筛选 chip 用） */
export type SampleCategory = 'portrait' | 'scene' | 'emote'

/** 示例作品行（image 为内联 SVG data URL 占位） */
export interface SampleArtwork {
  id: string
  titleKey: string
  image: string
  category: SampleCategory
  /** 关联报价套餐 id（画廊骨架：点作品高亮关联报价） */
  tierId: string
}

/** 示例报价套餐行（priceCents 为分，三种骨架严格一致渲染） */
export interface SampleTier {
  id: string
  nameKey: string
  noteKey: string
  priceCents: number
  /** 参考工期（天） */
  workDays: number
  category: SampleCategory
}

/** 委托流程步骤 */
export interface SampleStep {
  id: string
  nameKey: string
  noteKey: string
}

/** 门面骨架统一消费的脱敏素材形状 */
export interface ShowcaseSampleData {
  nicknameKey: string
  bioKey: string
  /** 营业状态（原型固定 open，渲染口径与真实主页一致由键翻译） */
  status: 'open'
  statusKey: string
  scheduleKey: string
  artworks: SampleArtwork[]
  tiers: SampleTier[]
  steps: SampleStep[]
  ruleKeys: string[]
}

/** 分类 → 筛选 chip 的 i18n 键（橱窗骨架） */
export const SAMPLE_CATEGORY_KEYS: Readonly<Record<SampleCategory, string>> = {
  portrait: 'showcasePreview.shop.catPortrait',
  scene: 'showcasePreview.shop.catScene',
  emote: 'showcasePreview.shop.catEmote'
}

/** 分类枚举顺序（橱窗筛选行展示顺序） */
export const SAMPLE_CATEGORIES: readonly SampleCategory[] = ['portrait', 'scene', 'emote']

/** 内联 SVG data URL 占位图（无外部请求、无文字依赖，标记用罗马数字保持语言中立） */
function sampleArtSvg(top: string, bottom: string, mark: string): string {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="800" viewBox="0 0 640 800">' +
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
    `<stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/>` +
    '</linearGradient></defs>' +
    '<rect width="640" height="800" fill="url(#g)"/>' +
    '<circle cx="320" cy="286" r="132" fill="rgba(255,255,255,.20)"/>' +
    '<path d="M0 618 Q 320 486 640 646 L 640 800 L 0 800 Z" fill="rgba(22,20,16,.26)"/>' +
    '<path d="M96 96 L 168 96 L 96 168 Z" fill="rgba(255,255,255,.28)"/>' +
    `<text x="48" y="746" font-family="Georgia, serif" font-size="44" fill="rgba(255,255,255,.86)">${mark}</text>` +
    '</svg>'
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

/** i18n 命名空间前缀缩写（仅本文件内部拼键用） */
const K = 'showcasePreview.sample'

/** 脱敏示例素材（唯一事实源：三种骨架的作品数、套餐价格数值以此为口径） */
export const SHOWCASE_SAMPLE: ShowcaseSampleData = {
  nicknameKey: `${K}.nickname`,
  bioKey: `${K}.bio`,
  status: 'open',
  statusKey: `${K}.status`,
  scheduleKey: `${K}.schedule`,
  artworks: [
    {
      id: 'w1',
      titleKey: `${K}.works.w1`,
      image: sampleArtSvg('#31555a', '#9db8a4', 'I'),
      category: 'portrait',
      tierId: 't1'
    },
    {
      id: 'w2',
      titleKey: `${K}.works.w2`,
      image: sampleArtSvg('#23324d', '#7e6f95', 'II'),
      category: 'scene',
      tierId: 't2'
    },
    {
      id: 'w3',
      titleKey: `${K}.works.w3`,
      image: sampleArtSvg('#5c4a33', '#c2a272', 'III'),
      category: 'emote',
      tierId: 't3'
    },
    {
      id: 'w4',
      titleKey: `${K}.works.w4`,
      image: sampleArtSvg('#59323c', '#b3778a', 'IV'),
      category: 'portrait',
      tierId: 't1'
    }
  ],
  tiers: [
    {
      id: 't1',
      nameKey: `${K}.tiers.t1`,
      noteKey: `${K}.tierNotes.t1`,
      priceCents: 12800,
      workDays: 5,
      category: 'portrait'
    },
    {
      id: 't2',
      nameKey: `${K}.tiers.t2`,
      noteKey: `${K}.tierNotes.t2`,
      priceCents: 48000,
      workDays: 15,
      category: 'scene'
    },
    {
      id: 't3',
      nameKey: `${K}.tiers.t3`,
      noteKey: `${K}.tierNotes.t3`,
      priceCents: 25600,
      workDays: 10,
      category: 'emote'
    }
  ],
  steps: [
    { id: 's1', nameKey: `${K}.steps.s1`, noteKey: `${K}.stepNotes.s1` },
    { id: 's2', nameKey: `${K}.steps.s2`, noteKey: `${K}.stepNotes.s2` },
    { id: 's3', nameKey: `${K}.steps.s3`, noteKey: `${K}.stepNotes.s3` },
    { id: 's4', nameKey: `${K}.steps.s4`, noteKey: `${K}.stepNotes.s4` }
  ],
  ruleKeys: [`${K}.rules.r1`, `${K}.rules.r2`, `${K}.rules.r3`]
}
