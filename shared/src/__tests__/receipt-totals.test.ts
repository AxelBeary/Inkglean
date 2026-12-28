// 小票计算口径纯函数测试（oimimo 吸纳批五）——shared-824 自 web 侧 receipt.test.ts 搬迁
// 断言口径不变：赠品计 0 / 折扣钳制 / 定金尾款 / 折与百分号文案
import { describe, it, expect } from 'vitest'
import { clampQty, computeReceiptTotals, discountLabel, validItems, MAX_ITEM_QTY } from '../receipt/totals'
import type { ReceiptItemLike } from '../receipt/totals'
import { yuanToCents } from '../utils/money'

function item(name: string, qty: number, priceYuan: number | null, gift = false): ReceiptItemLike {
  return { name, qty, priceYuan, gift }
}

describe('receipt 计算口径（shared 事实源）', () => {
  it('按整数数量筛选有效行，保留一件以上的小数输入', () => {
    const keep = item('头像', 1.5, 100)
    expect(validItems([item('贴纸', 0.8, 10), item('赠', 0.1, null, true), keep])).toEqual([keep])
  })

  it('非法折扣按原价展示，与实际应收一致', () => {
    expect(discountLabel('percent', NaN, 'zh-CN')).toBe('10 折')
    expect(discountLabel('percent', Infinity, 'en')).toBe('0% off')
    expect(computeReceiptTotals([item('头像', 1, 100)], 'percent', NaN, null).totalCents).toBe(10000)
  })

  it('小计 = 数量×单价，赠品计 0，无效行不进', () => {
    const items = [item('头像', 2, 100), item('贴纸', 1, null, true), item('', 1, 50), item('立绘', 0, 600)]
    const t = computeReceiptTotals(items, 'none', 0, null)
    expect(t.subtotalCents).toBe(20000) // 只有头像 2×100 有效
  })

  it('打折：90 = 九折（折扣金额 = 小计 10%）', () => {
    const t = computeReceiptTotals([item('头像', 1, 100)], 'percent', 90, null)
    expect(t.subtotalCents).toBe(10000)
    expect(t.discountCents).toBe(1000)
    expect(t.totalCents).toBe(9000)
  })

  it('直减钳制：不超过小计，应收不变负', () => {
    const t = computeReceiptTotals([item('头像', 1, 100)], 'amount', 999, null)
    expect(t.discountCents).toBe(10000)
    expect(t.totalCents).toBe(0)
  })

  it('定金 → 尾款 = 应收 - 定金（下限 0）', () => {
    const t = computeReceiptTotals([item('头像', 1, 100)], 'none', 0, 30)
    expect(t.depositCents).toBe(3000)
    expect(t.balanceCents).toBe(7000)
    const over = computeReceiptTotals([item('头像', 1, 100)], 'none', 0, 200)
    expect(over.balanceCents).toBe(0)
  })

  it('百分比越界钳制：>100 按 100（原价），负数按 0（全免）', () => {
    expect(computeReceiptTotals([item('a', 1, 100)], 'percent', 150, null).totalCents).toBe(10000)
    expect(computeReceiptTotals([item('a', 1, 100)], 'percent', -20, null).totalCents).toBe(0)
  })

  it('validItems：赠品无需价格，非赠品需正价', () => {
    expect(validItems([item('赠', 1, null, true)])).toHaveLength(1)
    expect(validItems([item('无价', 1, null)])).toHaveLength(0)
    expect(validItems([item('零价', 1, 0)])).toHaveLength(0)
  })

  it('discountLabel 中英形态（折 / 百分号文案）', () => {
    expect(discountLabel('percent', 90, 'zh-CN')).toBe('9 折')
    expect(discountLabel('percent', 90, 'en')).toBe('10% off')
    expect(discountLabel('amount', 50, 'zh-CN')).toContain('-')
    expect(discountLabel('none', 0, 'zh-CN')).toBe('')
  })

  // GHSA Wave2 issue #51-1：数量未取整会算出半分（100.01 元 × 1.5 = 15001.5 分），
  // 而 ReceiptPrinter 载入草稿时又会 floor 成 1 → 同一张票刷新前后金额跳变
  it('数量按整数计：1.5 件按 1 件算，小计不出现半分', () => {
    expect(computeReceiptTotals([item('a', 1.5, 100.01)], 'none', 0, null).subtotalCents).toBe(10001)
    expect(computeReceiptTotals([item('a', 0.5, 100)], 'none', 0, null).subtotalCents).toBe(0)
  })

  // issue #51-2：直减超过小计时实扣已钳到小计，文案仍写原值 → 同一行出现「-999.00 -¥100.00」
  it('discountLabel amount 形态与实扣同源（钳制后的分）', () => {
    const t = computeReceiptTotals([item('a', 1, 100)], 'amount', 999, null)
    expect(t.discountCents).toBe(10000)
    expect(discountLabel('amount', 999, 'zh-CN', t.discountCents)).toBe('-100.00')
    expect(discountLabel('amount', 50, 'zh-CN', 5000)).toBe('-50.00')
  })

  // X1：输入框可键入 150，而载入草稿原先钳到 99 → 刷新前后金额跳变。上限收敛到 MAX_ITEM_QTY 后两处同值
  it('数量上限 99：超限按 99 计，与草稿回灌口径一致', () => {
    expect(computeReceiptTotals([item('a', 150, 100)], 'none', 0, null).subtotalCents).toBe(990000)
    expect(clampQty(150)).toBe(MAX_ITEM_QTY)
    expect(clampQty(99)).toBe(99)
  })

  // X2：清空折扣输入框时 v-model.number 得到 '' → 兜底必须按原价，否则整单静默变 ¥0
  it('percent 非有限值（含清空）兜底按原价，不得把整单打成 0 元', () => {
    const t = computeReceiptTotals([item('a', 1, 100)], 'percent', Number.NaN, null)
    expect(t.totalCents).toBe(10000)
    expect(t.discountCents).toBe(0)
  })

  // P3-4：5.05 元（505 分）× 9 折（90%）→ 减 50.5 分四舍五入应为 51 分；5.00 元 × 84.7% → 减 76.5 分四舍五入应为 77 分
  it('P3-4: 5.05 元九折与 5.00 元 84.7% 均按精确十进制半分四舍五入（消除二进制浮点误差）', () => {
    const t = computeReceiptTotals([item('a', 1, 5.05)], 'percent', 90, null)
    expect(t.subtotalCents).toBe(505)
    expect(t.discountCents).toBe(51)
    expect(t.totalCents).toBe(454)

    const dec = computeReceiptTotals([item('a', 1, 5)], 'percent', 84.7, null)
    expect(dec.subtotalCents).toBe(500)
    expect(dec.discountCents).toBe(77)
    expect(dec.totalCents).toBe(423)
  })
})

// ─── M-4（PR114 审计回归）：行金额与合计必须同走 yuanToCents，不再差 1 分 ───
// 行额公式逐字复刻 ReceiptPrinter.vue:265/:408：formatYuan(yuanToCents(priceYuan) * floor(qty))。
function rowCents(i: ReceiptItemLike): number {
  return i.gift ? 0 : yuanToCents(i.priceYuan) * Math.floor(Math.max(0, i.qty))
}

describe('receipt 行额/合计 parity（M-4：统一 yuanToCents，旧 Math.round 差 1 分）', () => {
  it('单价 0.145：行额 15 分，小计/合计同为 15 分（旧口径小计 14 分）', () => {
    expect(yuanToCents(0.145)).toBe(15)
    const items = [item('头像', 1, 0.145)]
    const t = computeReceiptTotals(items, 'none', 0, null)
    expect(items.map(rowCents)).toEqual([15])
    expect(items.reduce((s, i) => s + rowCents(i), 0)).toBe(t.subtotalCents)
    expect(t.subtotalCents).toBe(15)
    expect(t.totalCents).toBe(15)
  })

  it('单价 1.005：行额 101 分，小计/合计同为 101 分（旧口径小计 100 分）', () => {
    expect(yuanToCents(1.005)).toBe(101)
    const items = [item('立绘', 1, 1.005)]
    const t = computeReceiptTotals(items, 'none', 0, null)
    expect(items.map(rowCents)).toEqual([101])
    expect(items.reduce((s, i) => s + rowCents(i), 0)).toBe(t.subtotalCents)
    expect(t.subtotalCents).toBe(101)
    expect(t.totalCents).toBe(101)
  })

  it('三行同价 0.145：Σ行额 = 小计 = 合计 = 45 分（旧口径 0.42 vs 行额 0.45）', () => {
    const items = [item('A', 1, 0.145), item('B', 1, 0.145), item('C', 1, 0.145)]
    const t = computeReceiptTotals(items, 'none', 0, null)
    expect(items.map(rowCents)).toEqual([15, 15, 15])
    expect(items.reduce((s, i) => s + rowCents(i), 0)).toBe(45)
    expect(t.subtotalCents).toBe(45)
    expect(t.totalCents).toBe(45)
  })

  it('折扣/定金同样收口：0.145 直减与定金均按 15 分，尾款 = 合计 - 定金', () => {
    const items = [item('A', 1, 1.005), item('B', 1, 1.005)]
    const discounted = computeReceiptTotals(items, 'amount', 0.145, null)
    expect(discounted.subtotalCents).toBe(202)
    expect(discounted.discountCents).toBe(15)
    expect(discounted.totalCents).toBe(187)
    const deposited = computeReceiptTotals(items, 'none', 0, 0.145)
    expect(deposited.depositCents).toBe(15)
    expect(deposited.balanceCents).toBe(187)
    expect(discountLabel('amount', 0.145, 'zh-CN', discounted.discountCents)).toBe('-0.15')
  })
})
