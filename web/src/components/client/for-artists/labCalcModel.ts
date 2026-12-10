/**
 * /for-artists 试用台「算价器」数据模型 + 纯计算（2026-12-08 P2，自 LabCalcPanel 拆出）
 *
 * 演示即真相：
 *   - 公式（styleManage.previewFormula / SPEC-PRICE-2）：(基础价 + 固定增项 + 百分比增项[只按基础价]) × 用途 × 加急，Math.round
 *   - 尺寸三态（styleManage.sizeStatus*）：open 可约 / show 展示（客户可见不可约）/ off 关闭（客户不可见）
 *   - 增项价优先级（styleManage.addonPricePriority）：本尺寸差异价 > 画风价 > 增项库本身价
 * 客户侧与画师侧共享同一份 CalcState（provide/inject），两个视角看的是同一套配置。
 */
import { reactive, type InjectionKey } from 'vue'

export type StyleId = 'cel' | 'thick' | 'chibi'
export type SizeState = 'open' | 'show' | 'off'
export type AddonId = 'costume' | 'bg' | 'extra'

export interface DemoSize { id: string; nameKey: string; price: number }
export interface DemoStyle { id: StyleId; nameKey: string; sizes: DemoSize[] }

export const STYLES: DemoStyle[] = [
  {
    id: 'cel',
    nameKey: 'forArtists.lab.styleCel',
    sizes: [
      { id: 'cel-head', nameKey: 'forArtists.lab.sizeHead', price: 220 },
      { id: 'cel-half', nameKey: 'forArtists.lab.sizeHalf', price: 420 },
      { id: 'cel-full', nameKey: 'forArtists.lab.sizeFull', price: 780 }
    ]
  },
  {
    id: 'thick',
    nameKey: 'forArtists.lab.styleThick',
    sizes: [
      { id: 'thick-head', nameKey: 'forArtists.lab.sizeHead', price: 340 },
      { id: 'thick-half', nameKey: 'forArtists.lab.sizeHalf', price: 660 },
      { id: 'thick-illust', nameKey: 'forArtists.lab.sizeIllust', price: 1280 }
    ]
  },
  {
    id: 'chibi',
    nameKey: 'forArtists.lab.styleChibi',
    sizes: [
      { id: 'chibi-1', nameKey: 'forArtists.lab.sizeChibi1', price: 120 },
      { id: 'chibi-2', nameKey: 'forArtists.lab.sizeChibi2', price: 220 },
      { id: 'chibi-emote', nameKey: 'forArtists.lab.sizeEmote', price: 360 }
    ]
  }
]

/** 增项库（本身价）：固定 / 百分比（按基础价）/ 数量 */
export const ADDONS: Array<{ id: AddonId; shortKey: string; kind: 'fixed' | 'percent' | 'qty'; value: number; max?: number }> = [
  { id: 'costume', shortKey: 'forArtists.lab.addonCostumeShort', kind: 'fixed', value: 80 },
  { id: 'bg', shortKey: 'forArtists.lab.addonBgShort', kind: 'percent', value: 20 },
  { id: 'extra', shortKey: 'forArtists.lab.addonExtraPool', kind: 'qty', value: 180, max: 5 }
]
export const ADDON_IDS: AddonId[] = ADDONS.map((a) => a.id)
/** 差异价演示：头像尺寸上把「复杂服饰」设成本尺寸价 ¥50 */
export const DIFF_DEMO = { addon: 'costume' as AddonId, price: 50 }

export interface CalcState {
  view: 'client' | 'artist'
  style: StyleId
  sizeId: string
  costume: boolean
  bg: boolean
  extraQty: number
  usage: 1 | 2
  rush: 1 | 1.5
  /** 画师侧配置 */
  sizeState: Record<string, SizeState>
  enabled: Record<string, AddonId[]>
  /** key = sizeId:addonId → 本尺寸差异价 */
  override: Record<string, number>
  notice: string
}

export function createCalcState(): CalcState {
  const sizeState: Record<string, SizeState> = {}
  const enabled: Record<string, AddonId[]> = {}
  for (const st of STYLES) for (const sz of st.sizes) {
    sizeState[sz.id] = 'open'
    enabled[sz.id] = ADDON_IDS.slice()
  }
  return reactive<CalcState>({
    view: 'client', style: 'cel', sizeId: 'cel-half',
    costume: false, bg: false, extraQty: 0, usage: 1, rush: 1,
    sizeState, enabled, override: {}, notice: ''
  })
}

export const CALC_KEY: InjectionKey<CalcState> = Symbol('lab-calc-state')

export function styleOf(id: StyleId): DemoStyle {
  return STYLES.find((s) => s.id === id) ?? STYLES[0]
}

/** 客户可见的尺寸（关闭的不出现；展示的可见不可约） */
export function visibleSizes(state: CalcState): DemoSize[] {
  return styleOf(state.style).sizes.filter((s) => state.sizeState[s.id] !== 'off')
}

export function firstOpenSize(state: CalcState): DemoSize | undefined {
  return styleOf(state.style).sizes.find((s) => state.sizeState[s.id] === 'open')
}

export function isEnabled(state: CalcState, sizeId: string, addon: AddonId): boolean {
  return (state.enabled[sizeId] ?? []).includes(addon)
}

/** 本尺寸差异价 > 画风价（演示未单设）> 增项库本身价 */
export function addonPrice(state: CalcState, sizeId: string, addon: AddonId): number {
  const o = state.override[`${sizeId}:${addon}`]
  if (o != null) return o
  return ADDONS.find((a) => a.id === addon)?.value ?? 0
}

export interface QuoteInput { base: number; fixed: number[]; percents: number[]; usage: number; rush: number }
export interface QuoteResult { base: number; fixed: number; percent: number; finalPrice: number }

/**
 * 真公式：百分比增项只按基础价；用途、加急**逐个取整**（与 server applyMultipliersAndDiscount
 * 同序：先 `round(S×用途)`，再 `round(结果×加急)`），不是乘完一次取整。
 * 现行 UI 的用途只有 ×1/×2、加急 ×1/×1.5，两种写法多数情况同值；但只要倍率出现半档
 * （如 ×1.5 × ×1.5），一次取整会比后台少 1 分——演示不许比真后台更「简化」。
 * 口径边界：演示以「整元」为单位，后台以「分」为单位，跨单位的分值不可能逐分一致；
 * 本函数保证的是取整顺序与后台相同。
 */
export function quote(q: QuoteInput): QuoteResult {
  const fixed = q.fixed.reduce((s, n) => s + n, 0)
  const percent = q.percents.reduce((s, p) => s + Math.round((q.base * p) / 100), 0)
  const afterUsage = Math.round((q.base + fixed + percent) * q.usage)
  const finalPrice = Math.round(afterUsage * q.rush)
  return { base: q.base, fixed, percent, finalPrice }
}

/** 当前客户选择 → 报价明细（只计入本尺寸已启用的增项，差异价生效） */
export function currentQuote(state: CalcState): QuoteResult & { costume: number; extra: number; bgAmt: number } {
  const size = styleOf(state.style).sizes.find((s) => s.id === state.sizeId) ?? styleOf(state.style).sizes[0]
  const costume = state.costume && isEnabled(state, size.id, 'costume') ? addonPrice(state, size.id, 'costume') : 0
  const extra = isEnabled(state, size.id, 'extra') ? state.extraQty * addonPrice(state, size.id, 'extra') : 0
  const bgPct = state.bg && isEnabled(state, size.id, 'bg') ? addonPrice(state, size.id, 'bg') : 0
  const r = quote({ base: size.price, fixed: [costume, extra], percents: bgPct ? [bgPct] : [], usage: state.usage, rush: state.rush })
  return { ...r, costume, extra, bgAmt: r.percent }
}
