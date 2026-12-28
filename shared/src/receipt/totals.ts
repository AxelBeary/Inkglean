/**
 * 小票打印机计算口径（oimimo 吸纳批五）——纯函数抽离，单测不碰 canvas
 * 对标 oimimo 小票计算链的简化版：赠品恒 0 → 小计 → 整单折扣 → 应收 → 减定金 = 尾款
 *
 * shared-824 搬家批：自 web/src/utils/receipt.ts 整件迁入，作为小票计算唯一事实源
 *
 * M-4（PR114 审计）：元→分统一走 ../utils/money 的 yuanToCents（十进制指数移位），
 * 与 ReceiptPrinter 行金额同源；不再用本地 Math.round(yuan*100)（0.145→14 / 1.005→100
 * 与行额 15 / 101 差 1 分）。相对导入，无循环依赖。
 */
import { yuanToCents } from '../utils/money'

/** 小票制品行（priceYuan 单位元；gift=赠品划线计 0） */
export interface ReceiptItemLike {
  name: string
  qty: number
  priceYuan: number | null
  gift: boolean
}

/** 整单折扣形态：无 / 百分比（如 90 = 九折）/ 直减金额（元） */
export type ReceiptDiscountType = 'none' | 'percent' | 'amount'

export interface ReceiptTotals {
  /** 小计（赠品计 0），分 */
  subtotalCents: number
  /** 折扣金额（正数 = 减掉的钱），分 */
  discountCents: number
  /** 应收 = 小计 - 折扣，分（下限 0） */
  totalCents: number
  /** 定金，分 */
  depositCents: number
  /** 尾款 = 应收 - 定金（下限 0），分 */
  balanceCents: number
}

/** 单行数量上限：输入框可键入更大值，超限会让「保存草稿→回灌」前后金额跳变（X1） */
export const MAX_ITEM_QTY = 99

/** 数量取整并钳到 [0, MAX_ITEM_QTY]，计算/展示/回灌三处共用同一口径 */
export function clampQty(qty: unknown): number {
  const n = typeof qty === 'number' && Number.isFinite(qty) ? qty : 0
  return Math.min(MAX_ITEM_QTY, Math.floor(Math.max(0, n)))
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, Number.isFinite(value) ? value : 100))
}

/** 有效行：名称非空且（数量>0；赠品行不要求价格） */
export function validItems(items: ReceiptItemLike[]): ReceiptItemLike[] {
  return items.filter(i =>
    i.name.trim() && clampQty(i.qty) > 0 && (i.gift || (i.priceYuan != null && i.priceYuan > 0))
  )
}

/**
 * 计算小票合计。折扣钳制：percent 0〜100，amount 0〜小计（不让应收变负）。
 */
export function computeReceiptTotals(
  items: ReceiptItemLike[],
  discountType: ReceiptDiscountType,
  discountValue: number,
  depositYuan: number | null
): ReceiptTotals {
  // 数量按整数计：输入框 step=1 仍可键入 1.5，不取整会算出半分，且与 ReceiptPrinter 载入草稿时的 floor 不一致 → 同票金额跳变
  const subtotalCents = validItems(items).reduce(
    (sum, i) => sum + (i.gift ? 0 : clampQty(i.qty) * yuanToCents(i.priceYuan)),
    0
  )

  let discountCents = 0
  if (discountType === 'percent') {
    // 兜底取 100（原价）：清空输入框时 v-model.number 会得到 ''，若兜底成 0 会静默把整单打成全免（X2）
    const pct = clampPercent(discountValue)
    // SRV-17：小票 percent 四舍五入。注意 server 折扣码 discount.service.ts 用 Math.floor，两者口径不同属有意
    //（小票是画师手动对账单、折扣码是下单计价，独立子系统），差 ≤1 分无资金损坏，勿顺手统一。
    // 按十进制缩放做精确整数运算再半入（P3-4）：同时规避 1 - 90/100（505×9折）与 100 - 84.7（500×84.7%）的二进制浮点半分偏移
    const str = Number(pct.toFixed(6)).toString()
    const dotIdx = str.indexOf('.')
    const decimals = dotIdx >= 0 ? str.length - dotIdx - 1 : 0
    const scale = 10n ** BigInt(decimals)
    const scaledPct = BigInt(dotIdx >= 0 ? str.replace('.', '') : str)
    const full = 100n * scale
    const numerator = BigInt(subtotalCents) * (full - scaledPct)
    discountCents = Number((numerator * 2n + full) / (full * 2n))
  } else if (discountType === 'amount') {
    discountCents = Math.min(subtotalCents, Math.max(0, yuanToCents(discountValue)))
  }

  const totalCents = Math.max(0, subtotalCents - discountCents)
  const depositCents = Math.max(0, yuanToCents(depositYuan))
  const balanceCents = Math.max(0, totalCents - depositCents)
  return { subtotalCents, discountCents, totalCents, depositCents, balanceCents }
}

/** 折扣展示文案：percent → '9 折'（zh）/ '10% off'（en）；amount → '-¥xx.xx'；none → '' */
export function discountLabel(type: ReceiptDiscountType, value: number, locale: string, clampedCents?: number): string {
  if (type === 'percent') {
    const pct = clampPercent(value)
    return locale === 'zh-CN'
      ? `${(pct / 10).toLocaleString('zh-CN', { maximumFractionDigits: 1 })} 折`
      : `${Math.round(100 - pct)}% off`
  }
  if (type === 'amount') {
    // 文案数字与实扣同源：直减 999 / 小计 100 时按原值会渲染成「-999.00 -¥100.00」两行对不上
    const cents = Number.isFinite(clampedCents as number) ? Math.max(0, clampedCents as number) : yuanToCents(value)
    return `-${(cents / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  }
  return ''
}
