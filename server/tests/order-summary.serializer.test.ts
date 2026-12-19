// ============================================
// REQ-045（I23 · T21）：脱敏订单摘要白名单序列化器测试
// 纯函数单测——不建库、不起 HTTP，直测白名单构造、敏感键零泄露、
// 时区缺失边界（不倒计/不逾期）与无偿单不落 0 元四条红线。
// ============================================
import { describe, it, expect } from 'vitest'
import {
  buildDesensitizedOrderSummary,
  formatOrderSummaryText,
  ORDER_SUMMARY_DISCLAIMER,
  ORDER_SUMMARY_FORMAT,
  ORDER_SUMMARY_RECORD_SOURCE,
  type OrderSummaryInput
} from '../src/features/order/order-summary.serializer.js'

/** 合法基线入参（覆盖全部白名单键） */
function baseInput(): OrderSummaryInput {
  return {
    siteName: '拾绘',
    orderNo: 'CODE-20260101-ABCD',
    status: 'wip',
    tierName: '可爱风 / A5',
    artistName: '测试画师',
    createdAt: '2026-01-01 10:00:00',
    updatedAt: '2026-01-05 12:30:00',
    currentStageName: '线稿',
    finalPriceCents: 15000,
    paidTotalCents: 6000,
    extraItems: [{ name: '加急', priceCents: 1000 }],
    rawDeadline: '2026-01-30 00:00:00',
    rawStartDate: '2026-01-10',
    orderTimezone: 'Asia/Shanghai',
    statements: [{ actor: '画师', content: '已收到需求说明。', recordedAt: '2026-01-02 09:00:00' }]
  }
}

/** 注入敏感键的 widened 入参：TS 结构类型允许携带额外键，模拟真实行对象直传 */
interface PoisonedInput extends OrderSummaryInput {
  trackToken: string
  clientQq: string
  clientContact: string
  artistNote: string
  deliverableUrl: string
  adminIp: string
}

function poisonedInput(): PoisonedInput {
  return {
    ...baseInput(),
    trackToken: 'TOKEN-SECRET-144bit',
    clientQq: '8841088410',
    clientContact: '客户 QQ 8841088410 微信 leak-me',
    artistNote: '内部备注：客户很难缠，注意违约风险',
    deliverableUrl: 'https://cdn.example.com/deliverables/1/secret.png',
    adminIp: '10.0.0.1'
  }
}

describe('REQ-045 I23 脱敏订单摘要序列化器', () => {

  it('TC-I23-01: 白名单字段准确输出 + 固定免责声明与格式标识', () => {
    const summary = buildDesensitizedOrderSummary(baseInput(), { now: new Date('2026-01-06T08:00:00Z') })

    expect(summary.format).toBe(ORDER_SUMMARY_FORMAT)
    expect(summary.format).toBe('inkglean-order-summary-v1')
    expect(summary.recordSource).toBe(ORDER_SUMMARY_RECORD_SOURCE)
    expect(summary.siteName).toBe('拾绘')
    expect(summary.generatedAt).toBe('2026-01-06T08:00:00.000Z')
    expect(summary.disclaimer).toBe(ORDER_SUMMARY_DISCLAIMER)
    expect(summary.disclaimer).toContain('不构成官方背书')

    // 顶层与 order 层键集逐一对齐白名单（多一个键即失败）
    expect(Object.keys(summary).sort()).toEqual(
      ['disclaimer', 'format', 'generatedAt', 'order', 'recordSource', 'siteName'].sort()
    )
    expect(Object.keys(summary.order).sort()).toEqual(
      ['artistName', 'createdAt', 'currentStageName', 'dateFact', 'orderNo', 'pricing', 'statements', 'status', 'tierName', 'updatedAt'].sort()
    )
    expect(Object.keys(summary.order.pricing).sort()).toEqual(
      ['extraItems', 'finalPriceCents', 'isFreeOrder', 'paidTotalCents'].sort()
    )
    expect(Object.keys(summary.order.dateFact).sort()).toEqual(
      ['calendarDayNote', 'orderTimezone', 'rawDeadline', 'rawStartDate', 'timezoneConfirmed'].sort()
    )

    expect(summary.order.orderNo).toBe('CODE-20260101-ABCD')
    expect(summary.order.status).toBe('wip')
    expect(summary.order.tierName).toBe('可爱风 / A5')
    expect(summary.order.artistName).toBe('测试画师')
    expect(summary.order.currentStageName).toBe('线稿')
    expect(summary.order.pricing).toEqual({
      isFreeOrder: false,
      finalPriceCents: 15000,
      paidTotalCents: 6000,
      extraItems: [{ name: '加急', priceCents: 1000 }]
    })
    expect(summary.order.dateFact).toEqual({
      rawDeadline: '2026-01-30 00:00:00',
      rawStartDate: '2026-01-10',
      orderTimezone: 'Asia/Shanghai',
      timezoneConfirmed: true,
      calendarDayNote: '日历日按该单明确记录的时区（Asia/Shanghai）计算与显示。'
    })
    expect(summary.order.statements).toEqual([
      { actor: '画师', content: '已收到需求说明。', recordedAt: '2026-01-02 09:00:00' }
    ])
  })

  it('TC-I23-02: 敏感键注入 → JSON 与纯文本零出现', () => {
    const summary = buildDesensitizedOrderSummary(poisonedInput())
    const json = JSON.stringify(summary)
    const text = formatOrderSummaryText(summary)

    for (const secret of ['TOKEN-SECRET-144bit', '8841088410', 'leak-me', '客户很难缠', 'secret.png', '10.0.0.1', '违约风险']) {
      expect(json).not.toContain(secret)
      expect(text).not.toContain(secret)
    }
    for (const key of ['trackToken', 'track_token', 'clientQq', 'client_qq', 'clientContact', 'artistNote', 'artist_note', 'deliverableUrl', 'deliverable_url', 'adminIp', 'admin_ip']) {
      expect(json).not.toContain(`"${key}"`)
      expect(text).not.toContain(key)
    }
  })

  it('TC-I23-03: 时区缺失 → 未确认标记 + 无任何逾期/剩余天数计算', () => {
    const input = baseInput()
    input.orderTimezone = null
    const summary = buildDesensitizedOrderSummary(input)
    const json = JSON.stringify(summary)
    const text = formatOrderSummaryText(summary)

    expect(summary.order.dateFact.orderTimezone).toBeNull()
    expect(summary.order.dateFact.timezoneConfirmed).toBe(false)
    expect(summary.order.dateFact.calendarDayNote).toContain('时区未确认')
    expect(summary.order.dateFact.calendarDayNote).toContain('不作逾期或剩余天数判断')
    expect(text).toContain('订单时区：未确认')

    // 无倒计/逾期计算产物：不出现剩余天数字段或数值化判词
    expect(json).not.toContain('remainingDays')
    expect(json).not.toContain('overdue')
    expect(text).not.toMatch(/剩余\s*\d+\s*天/)
    expect(text).not.toMatch(/逾期\s*\d+/)
    expect(text).not.toMatch(/还差\s*\d+/)
    // 原始日期事实照常呈现，且明确标注仅原始记录
    expect(summary.order.dateFact.rawDeadline).toBe('2026-01-30 00:00:00')
    expect(summary.order.dateFact.rawStartDate).toBe('2026-01-10')
  })

  it('TC-I23-04: 时区无法识别（垃圾值）同样按未确认处理，不推断', () => {
    const input = baseInput()
    input.orderTimezone = 'not a valid /// zone!'
    const summary = buildDesensitizedOrderSummary(input)
    expect(summary.order.dateFact.orderTimezone).toBeNull()
    expect(summary.order.dateFact.timezoneConfirmed).toBe(false)
  })

  it('新版 Intl 可识别的固定偏移也不能代替命名时区', () => {
    const summary = buildDesensitizedOrderSummary({ ...baseInput(), orderTimezone: '+08' })
    expect(summary.order.dateFact.orderTimezone).toBeNull()
    expect(summary.order.dateFact.timezoneConfirmed).toBe(false)
  })

  it('TC-I23-05: 时区确认时正常附带该单时区', () => {
    const summary = buildDesensitizedOrderSummary(baseInput())
    expect(summary.order.dateFact.orderTimezone).toBe('Asia/Shanghai')
    expect(summary.order.dateFact.timezoneConfirmed).toBe(true)
    expect(summary.order.dateFact.calendarDayNote).toContain('Asia/Shanghai')
  })

  it('TC-I23-06: 无偿单（finalPriceCents: null）→ isFreeOrder 且绝不落 0 元', () => {
    const input = baseInput()
    input.finalPriceCents = null
    input.paidTotalCents = null
    const summary = buildDesensitizedOrderSummary(input)
    const json = JSON.stringify(summary)
    const text = formatOrderSummaryText(summary)

    expect(summary.order.pricing.isFreeOrder).toBe(true)
    expect(summary.order.pricing.finalPriceCents).toBeNull()
    expect(json).not.toContain('"finalPriceCents":0')
    expect(text).not.toContain('¥0.00')
    expect(text).toContain('无偿单')
    expect(text).toContain('不代表 0 元')
  })

  it('TC-I23-07: 纯文本摘要含站点/生成时间/记录来源/免责声明与订单事实', () => {
    const summary = buildDesensitizedOrderSummary(baseInput(), { now: new Date('2026-01-06T08:00:00Z') })
    const text = formatOrderSummaryText(summary)

    expect(text).toContain('【拾绘 订单记录摘要】')
    expect(text).toContain('生成时间：2026-01-06T08:00:00.000Z')
    expect(text).toContain(`记录来源：仅本站留存记录（${ORDER_SUMMARY_RECORD_SOURCE}）`)
    expect(text).toContain(`免责声明：${ORDER_SUMMARY_DISCLAIMER}`)
    expect(text).toContain('订单号：CODE-20260101-ABCD')
    expect(text).toContain('状态：wip')
    expect(text).toContain('最终价格：¥150.00')
    expect(text).toContain('已收金额：¥60.00')
    expect(text).toContain('附加工作项 1：加急 · ¥10.00')
    expect(text).toContain('[2026-01-02 09:00:00] 画师：已收到需求说明。')
  })

  it('TC-I23-08: 附加工作项仅输出 name + priceCents（description 等额外键丢弃）', () => {
    // 模拟行对象直传：额外键对具名类型合法（TS 结构类型不检查非新鲜字面量的多余键）
    interface ExtraItemWithDescription {
      name: string
      priceCents: number | null
      description: string
    }
    const items: ExtraItemWithDescription[] = [{ name: '加急', priceCents: 1000, description: '内部计价备注' }]
    const input = baseInput()
    input.extraItems = items
    const summary = buildDesensitizedOrderSummary(input)
    expect(summary.order.pricing.extraItems).toEqual([{ name: '加急', priceCents: 1000 }])
    expect(JSON.stringify(summary)).not.toContain('内部计价备注')
  })

  it('TC-I23-09: 残缺语句（缺 actor/recordedAt）不收录；控制字符被剥离', () => {
    // 序列化器对残缺输入做运行时防御；测试用宽松类型模拟脏数据直传（非 any，字段全可选）
    interface LooseStatement { actor?: string; content?: string; recordedAt?: string }
    const loose: LooseStatement[] = [
      { content: '缺 actor', recordedAt: '2026-01-02 09:00:00' },
      { actor: '画师', content: '缺时间' },
      { actor: '画师', content: '带\x00控制符\x1B的说明', recordedAt: '2026-01-03 09:00:00' }
    ]
    const input = baseInput()
    input.statements = loose as unknown as OrderSummaryInput['statements']
    const summary = buildDesensitizedOrderSummary(input)
    expect(summary.order.statements).toEqual([
      { actor: '画师', content: '带控制符的说明', recordedAt: '2026-01-03 09:00:00' }
    ])
  })

  it('TC-I23-10: 金额防御：NaN/负数/小数响亮拒绝，不静默改写', () => {
    for (const bad of [Number.NaN, -1, 12.5]) {
      const input = baseInput()
      input.finalPriceCents = bad
      expect(() => buildDesensitizedOrderSummary(input)).toThrow('VALIDATION')
    }
    const input = baseInput()
    input.paidTotalCents = Number.POSITIVE_INFINITY
    expect(() => buildDesensitizedOrderSummary(input)).toThrow('VALIDATION')
  })

  it('减价项保留有符号整数分，中英文文本都将负号放在货币符号前', () => {
    const extraItems = [{ name: '抵扣', priceCents: -5000 }, { name: '抹零', priceCents: -1 }]
    const summary = buildDesensitizedOrderSummary({ ...baseInput(), extraItems })
    expect(summary.order.pricing.extraItems).toEqual(extraItems)
    for (const locale of ['zh-CN', 'en'] as const) {
      const text = formatOrderSummaryText(summary, { locale })
      expect(text).toContain('抵扣 · -¥50.00')
      expect(text).toContain('抹零 · -¥0.01')
    }
  })

  it('减价只允许安全整数分，最终价和已收金额仍拒绝负数', () => {
    const invalid = expect.objectContaining({ code: 'VALIDATION', statusCode: 400 })
    for (const priceCents of [NaN, Infinity, -0.5, Number.MIN_SAFE_INTEGER - 1]) {
      const extraItems = [{ name: '抵扣', priceCents }]
      expect(() => buildDesensitizedOrderSummary({ ...baseInput(), extraItems })).toThrow(invalid)
    }
    for (const field of ['finalPriceCents', 'paidTotalCents']) {
      expect(() => buildDesensitizedOrderSummary({ ...baseInput(), [field]: -1 })).toThrow(invalid)
    }
  })

  it('TC-I23-11: 必填字段缺失/空白 → VALIDATION，不捏造占位值', () => {
    for (const key of ['siteName', 'orderNo', 'artistName', 'status', 'createdAt', 'updatedAt'] as const) {
      const input = baseInput()
      input[key] = '  '
      expect(() => buildDesensitizedOrderSummary(input)).toThrow('VALIDATION')
    }
  })

  it('TC-I23-12: generatedAt 缺省取当前时刻且为 ISO UTC 形态', () => {
    const before = new Date()
    const summary = buildDesensitizedOrderSummary(baseInput())
    const after = new Date()
    const parsed = new Date(summary.generatedAt)
    expect(parsed.getTime()).toBeGreaterThanOrEqual(before.getTime())
    expect(parsed.getTime()).toBeLessThanOrEqual(after.getTime())
    expect(summary.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  })
})
