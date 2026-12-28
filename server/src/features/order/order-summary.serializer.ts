// ============================================
// REQ-045（I23 · T21）：脱敏订单摘要白名单序列化器
// 零侵入纯函数模块：不碰数据库迁移、不改既有路由——调用方自行组装 OrderSummaryInput
// （getOrder/列表行等任意来源），本模块只按白名单构造新对象，天然屏蔽敏感键。
//
// 平台规则（已拍板，REQ-045 订单时区）：
//   1) 每笔订单按该单明确记录的时区计算和显示日历日；缺失或无法确认时只呈现原始
//      日期事实并标明时区未确认，不做倒计/逾期判断、不生成日历提醒，
//      不得从服务器/设备时区推断。
//   2) 订单摘要绝不泄露 track_token、client_qq、artist_note、私密交付直链，
//      或任何官方背书/违约/欠款/责任判词。
// ============================================

import { AppError, E } from '../../shared/errors.js'
import { isValidIanaTimezone, stripControlChars } from './order-date-events.service.js'

/** 摘要格式标识（消费端按此识别结构版本） */
export const ORDER_SUMMARY_FORMAT = 'inkglean-order-summary-v1'

/** 记录来源标识：仅本站留存记录事实 */
export const ORDER_SUMMARY_RECORD_SOURCE = 'site_recorded_facts_only'

/** 支持的摘要语言（缺省与未知值回落 zh-CN） */
export type OrderSummaryLocale = 'zh-CN' | 'en'

/** 规范化摘要语言参数（支持单标签与带权重的 Accept-Language 列表，首选 en / en-* → 'en'，其余回落 'zh-CN'） */
export function resolveOrderSummaryLocale(raw: unknown): OrderSummaryLocale {
  if (typeof raw !== 'string') return 'zh-CN'
  const entries = raw
    .split(',')
    .map((part, index) => {
      const [rawTag, ...params] = part.trim().toLowerCase().split(';')
      const tag = rawTag?.trim() ?? ''
      let q = 1
      for (const p of params) {
        const m = p.trim().match(/^q=([0-9.]+)$/)
        if (m) {
          const parsed = Number(m[1])
          if (Number.isFinite(parsed)) q = Math.max(0, Math.min(1, parsed))
        }
      }
      return { tag, q, index }
    })
    .filter(e => e.tag.length > 0 && e.q > 0)
    .sort((a, b) => (b.q - a.q) || (a.index - b.index))

  const primary = entries[0]?.tag
  if (primary === 'en' || primary?.startsWith('en-')) return 'en'
  return 'zh-CN'
}

/**
 * 固定中性免责声明：仅反映本站留存记录，不构成任何背书/证明/责任认定。
 * 固定常量而非入参，防止调用方夹带判词。
 */
export const ORDER_SUMMARY_DISCLAIMER =
  '本摘要仅反映本站留存的记录事实，不构成官方背书、付款证明、送达确认或责任认定。'

/** 英文版固定中性免责声明 */
export const ORDER_SUMMARY_DISCLAIMER_EN =
  'This summary reflects only the records stored on this site and does not constitute official endorsement, proof of payment, confirmation of delivery, or determination of liability.'

/** 时区确认时：日历日按该单明确记录的时区计算与显示 */
function calendarNoteConfirmed(timezone: string, locale: OrderSummaryLocale): string {
  if (locale === 'en') {
    return `Calendar dates are calculated and displayed in the order's recorded timezone (${timezone}).`
  }
  return `日历日按该单明确记录的时区（${timezone}）计算与显示。`
}

/** 时区缺失/无法确认时：只呈现原始日期事实，不做逾期/倒计判断 */
const CALENDAR_NOTE_UNCONFIRMED =
  '订单时区未确认，仅呈现原始记录日期；不作逾期或剩余天数判断。'

const CALENDAR_NOTE_UNCONFIRMED_EN =
  'Order timezone is not confirmed; only raw recorded dates are shown, with no overdue or remaining-day assessment.'

/** 日期变更事件 → 单方记录说明（支持中/英与空时间戳保底，避免事件被静默丢弃） */
export function formatDateEventStatement(
  event: {
    actorRole: string
    field: string
    oldValue: string | null
    newValue: string | null
    note: string | null
    createdAt: string | null
  },
  locale: OrderSummaryLocale = 'zh-CN'
): OrderSummaryStatementInput {
  const isEn = locale === 'en'
  const emptyVal = isEn ? 'Not recorded' : '未记录'
  const recordedAt = typeof event.createdAt === 'string' && event.createdAt.trim() !== ''
    ? event.createdAt.trim()
    : (isEn ? 'Time not recorded' : '时间未记录')

  let content: string
  if (isEn) {
    const base = event.oldValue === event.newValue
      ? `Date field ${event.field} kept at ${event.newValue ?? emptyVal}`
      : `Date field ${event.field} changed from ${event.oldValue ?? emptyVal} to ${event.newValue ?? emptyVal}`
    content = event.note ? `${base} (Note: ${event.note})` : base
  } else {
    const base = event.oldValue === event.newValue
      ? `日期字段 ${event.field} 维持 ${event.newValue ?? emptyVal}`
      : `日期字段 ${event.field} 由 ${event.oldValue ?? emptyVal} 改为 ${event.newValue ?? emptyVal}`
    content = event.note ? `${base}（附言：${event.note}）` : base
  }

  return {
    actor: event.actorRole,
    content,
    recordedAt
  }
}

// ─── 入参类型（调用方组装；键名 camelCase，与 OrderDetail/track 视图同轨） ───

/** 附加工作项输入（description 等一律不入白名单） */
export interface OrderSummaryExtraItemInput {
  name: string
  priceCents: number | null
}

/** 单方记录说明输入：必须带 actor 与 recordedAt，内容须为中性记录事实 */
export interface OrderSummaryStatementInput {
  actor: string
  content: string
  recordedAt: string
}

/**
 * 摘要入参。注意：这是「允许读取」的白名单类型——调用方手上的行对象
 * （含 track_token / client_qq / artist_note / deliverable_url / admin_ip 等敏感键）
 * 可直接传入，序列化器只逐字段取以下键，其余 100% 不输出。
 */
export interface OrderSummaryInput {
  siteName: string
  orderNo: string
  status: string
  tierName: string | null
  artistName: string
  createdAt: string
  updatedAt: string
  currentStageName: string | null
  finalPriceCents: number | null
  paidTotalCents: number | null
  extraItems?: ReadonlyArray<OrderSummaryExtraItemInput>
  rawDeadline: string | null
  rawStartDate: string | null
  /** 该单明确记录的时区；null / 缺失 / 无法识别 = 未确认，绝不从服务器时区推断 */
  orderTimezone: string | null
  statements?: ReadonlyArray<OrderSummaryStatementInput>
}

// ─── 输出类型（严格白名单：多余键在类型层即不存在） ───

export interface DesensitizedOrderSummaryV1 {
  format: typeof ORDER_SUMMARY_FORMAT
  siteName: string
  recordSource: typeof ORDER_SUMMARY_RECORD_SOURCE
  /** ISO 8601 UTC（toISOString） */
  generatedAt: string
  disclaimer: string
  order: {
    orderNo: string
    status: string
    tierName: string | null
    artistName: string
    createdAt: string
    updatedAt: string
    currentStageName: string | null
    pricing: {
      /** finalPriceCents 为 null（含缺失）即无偿单，绝不伪造 0 元 */
      isFreeOrder: boolean
      finalPriceCents: number | null
      paidTotalCents: number | null
      extraItems: Array<{ name: string; priceCents: number | null }>
    }
    dateFact: {
      rawDeadline: string | null
      rawStartDate: string | null
      orderTimezone: string | null
      timezoneConfirmed: boolean
      /** 时区确认：按该单时区；缺失：仅原始记录日期且不作逾期/倒计判断 */
      calendarDayNote: string
    }
    statements: Array<{ actor: string; content: string; recordedAt: string }>
  }
}

// ─── 防御工具 ───

/** 必填文本：非字符串或空白即 VALIDATION（不静默捏造占位值） */
function requireText(value: string | null | undefined, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new AppError(E.VALIDATION, 400, { field })
  }
  return value.trim()
}

/** 可选文本：非字符串或空白归一为 null（事实缺失 ≠ 捏造空串） */
function normalizeOptionalText(value: string | null | undefined): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

/**
 * 金额防御：null/undefined → null（未记录，不代表 0 元）；
 * 数字必须是安全整数，仅附加工作项允许负数（减价）；
 * 核心金额字段损坏应响亮失败，绝不静默改写成 null 或 0。
 */
function normalizeCents(
  value: number | null | undefined,
  field: 'finalPriceCents' | 'paidTotalCents' | 'extraItems.priceCents'
): number | null {
  if (value === null || value === undefined) return null
  if (!Number.isSafeInteger(value) || (value < 0 && field !== 'extraItems.priceCents')) {
    throw new AppError(E.VALIDATION, 400, { field, value: String(value) })
  }
  return value
}

/**
 * 时区防御：仅接受 Intl.DateTimeFormat 可解析的合法 IANA 时区（与前端 I21 买家日历同口径），
 * 长度钳 64；其余一律视为「无法确认」→ null（不猜、不从服务器时区推断）。
 */
function normalizeTimezone(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const tz = value.trim()
  return isValidIanaTimezone(tz) ? tz : null
}

// ─── 核心序列化 ───

/**
 * 构建脱敏订单摘要（inkglean-order-summary-v1）。
 * 严格白名单构造：新对象逐字段赋值，入参携带的 trackToken / clientQq /
 * clientContact / artistNote / deliverableUrl / adminIp 等敏感键在类型与运行时
 * 两侧都无通路，输出 JSON 0 出现。
 * options.now 仅测试注入时间用，生产缺省取当前时刻（ISO UTC）。
 */
export function buildDesensitizedOrderSummary(
  input: OrderSummaryInput,
  options?: { now?: Date; locale?: OrderSummaryLocale }
): DesensitizedOrderSummaryV1 {
  const locale = resolveOrderSummaryLocale(options?.locale)
  const siteName = requireText(input.siteName, 'siteName')
  const orderNo = requireText(input.orderNo, 'orderNo')
  const artistName = requireText(input.artistName, 'artistName')
  const status = requireText(input.status, 'status')
  const createdAt = requireText(input.createdAt, 'createdAt')
  const updatedAt = requireText(input.updatedAt, 'updatedAt')

  // 金额：旧单价格回退后仍为 null 的无偿单不落 0 元
  const finalPriceCents = normalizeCents(input.finalPriceCents, 'finalPriceCents')
  const paidTotalCents = normalizeCents(input.paidTotalCents, 'paidTotalCents')

  // 附加工作项：仅取 name + priceCents（description 等一律丢弃）；缺名的残项跳过
  const extraItems: Array<{ name: string; priceCents: number | null }> = []
  for (const item of input.extraItems ?? []) {
    const name = normalizeOptionalText(item?.name)
    if (name === null) continue
    extraItems.push({ name, priceCents: normalizeCents(item.priceCents, 'extraItems.priceCents') })
  }

  // 时区：只认该单明确记录的值；缺失/无法识别 = 未确认，绝不做逾期/倒计判断
  const orderTimezone = normalizeTimezone(input.orderTimezone)
  const timezoneConfirmed = orderTimezone !== null

  // 单方记录说明：三字段齐全才收录，逐条带 actor 与 recordedAt
  const statements: Array<{ actor: string; content: string; recordedAt: string }> = []
  for (const s of input.statements ?? []) {
    const actor = normalizeOptionalText(s?.actor)
    const content = typeof s?.content === 'string' ? stripControlChars(s.content).trim() : ''
    const recordedAt = normalizeOptionalText(s?.recordedAt)
    if (actor === null || content === '' || recordedAt === null) continue
    statements.push({ actor, content, recordedAt })
  }

  return {
    format: ORDER_SUMMARY_FORMAT,
    siteName,
    recordSource: ORDER_SUMMARY_RECORD_SOURCE,
    generatedAt: (options?.now ?? new Date()).toISOString(),
    disclaimer: locale === 'en' ? ORDER_SUMMARY_DISCLAIMER_EN : ORDER_SUMMARY_DISCLAIMER,
    order: {
      orderNo,
      status,
      tierName: normalizeOptionalText(input.tierName),
      artistName,
      createdAt,
      updatedAt,
      currentStageName: normalizeOptionalText(input.currentStageName),
      pricing: {
        isFreeOrder: finalPriceCents === null,
        finalPriceCents,
        paidTotalCents,
        extraItems
      },
      dateFact: {
        rawDeadline: normalizeOptionalText(input.rawDeadline),
        rawStartDate: normalizeOptionalText(input.rawStartDate),
        orderTimezone,
        timezoneConfirmed,
        calendarDayNote: orderTimezone !== null
          ? calendarNoteConfirmed(orderTimezone, locale)
          : (locale === 'en' ? CALENDAR_NOTE_UNCONFIRMED_EN : CALENDAR_NOTE_UNCONFIRMED)
      },
      statements
    }
  }
}

// ─── 纯文本渲染（可直接供用户查看/下载） ───

/** 分 → 「¥xx.xx」，减价项的负号在货币符号前。 */
function formatCents(cents: number): string {
  return `${cents < 0 ? '-' : ''}¥${(Math.abs(cents) / 100).toFixed(2)}`
}

/**
 * 将脱敏摘要渲染为纯文本（查看/下载两用）。
 * 仅消费 DesensitizedOrderSummaryV1 白名单字段；免责声明与记录来源固定呈现，
 * 时区未确认时同样不做任何逾期/剩余天数计算。
 */
export function formatOrderSummaryText(
  summary: DesensitizedOrderSummaryV1,
  options?: { locale?: OrderSummaryLocale }
): string {
  const locale = resolveOrderSummaryLocale(options?.locale)
  const o = summary.order
  if (locale === 'en') {
    const lines: string[] = [
      `[${summary.siteName} Order Record Summary]`,
      `Generated At: ${summary.generatedAt}`,
      `Record Source: Site-recorded facts only (${summary.recordSource})`,
      '',
      `Disclaimer: ${summary.disclaimer}`,
      '',
      '-- Order Facts --',
      `Order No.: ${o.orderNo}`,
      `Status: ${o.status}`,
      `Tier: ${o.tierName ?? 'Not recorded'}`,
      `Artist: ${o.artistName}`,
      `Created At: ${o.createdAt}`,
      `Last Updated: ${o.updatedAt}`,
      `Current Stage: ${o.currentStageName ?? 'Not recorded'}`,
      '',
      '-- Pricing Records --'
    ]

    const finalPriceCents = o.pricing.finalPriceCents
    lines.push(
      finalPriceCents === null
        ? 'Final Price: Not recorded (free order, not zero-priced)'
        : `Final Price: ${formatCents(finalPriceCents)}`
    )
    lines.push(
      o.pricing.paidTotalCents === null
        ? 'Amount Paid: Not recorded'
        : `Amount Paid: ${formatCents(o.pricing.paidTotalCents)}`
    )
    if (o.pricing.extraItems.length === 0) {
      lines.push('Extra Items: None recorded')
    } else {
      o.pricing.extraItems.forEach((item, i) => {
        lines.push(
          `Extra Item ${i + 1}: ${item.name} · ${
            item.priceCents === null ? 'Unpriced' : formatCents(item.priceCents)
          }`
        )
      })
    }

    lines.push('', '-- Date Facts --')
    lines.push(`Deadline (raw record): ${o.dateFact.rawDeadline ?? 'Not recorded'}`)
    lines.push(`Start Date (raw record): ${o.dateFact.rawStartDate ?? 'Not recorded'}`)
    lines.push(
      o.dateFact.timezoneConfirmed
        ? `Order Timezone: ${o.dateFact.orderTimezone} (recorded on this order)`
        : 'Order Timezone: Not confirmed'
    )
    lines.push(`Calendar Day Note: ${o.dateFact.calendarDayNote}`)

    lines.push('', '-- Recorded Statements --')
    if (o.statements.length === 0) {
      lines.push('None')
    } else {
      for (const s of o.statements) {
        lines.push(`[${s.recordedAt}] ${s.actor}: ${s.content}`)
      }
    }

    return lines.join('\n')
  }

  const lines: string[] = [
    `【${summary.siteName} 订单记录摘要】`,
    `生成时间：${summary.generatedAt}`,
    `记录来源：仅本站留存记录（${summary.recordSource}）`,
    '',
    `免责声明：${summary.disclaimer}`,
    '',
    '── 订单事实 ──',
    `订单号：${o.orderNo}`,
    `状态：${o.status}`,
    `档位：${o.tierName ?? '未记录'}`,
    `画师：${o.artistName}`,
    `创建时间：${o.createdAt}`,
    `最后更新：${o.updatedAt}`,
    `当前节点：${o.currentStageName ?? '未记录'}`,
    '',
    '── 金额记录 ──'
  ]

  const finalPriceCents = o.pricing.finalPriceCents
  lines.push(
    finalPriceCents === null
      ? '最终价格：未记录（无偿单，不代表 0 元）'
      : `最终价格：${formatCents(finalPriceCents)}`
  )
  lines.push(
    o.pricing.paidTotalCents === null
      ? '已收金额：未记录'
      : `已收金额：${formatCents(o.pricing.paidTotalCents)}`
  )
  if (o.pricing.extraItems.length === 0) {
    lines.push('附加工作项：无记录')
  } else {
    o.pricing.extraItems.forEach((item, i) => {
      lines.push(
        `附加工作项 ${i + 1}：${item.name} · ${
          item.priceCents === null ? '未计价' : formatCents(item.priceCents)
        }`
      )
    })
  }

  lines.push('', '── 日期事实 ──')
  lines.push(`截稿日（原始记录）：${o.dateFact.rawDeadline ?? '未记录'}`)
  lines.push(`开工日（原始记录）：${o.dateFact.rawStartDate ?? '未记录'}`)
  lines.push(
    o.dateFact.timezoneConfirmed
      ? `订单时区：${o.dateFact.orderTimezone}（该单已明确记录）`
      : '订单时区：未确认'
  )
  lines.push(`日历日说明：${o.dateFact.calendarDayNote}`)

  lines.push('', '── 单方记录说明 ──')
  if (o.statements.length === 0) {
    lines.push('无')
  } else {
    for (const s of o.statements) {
      lines.push(`[${s.recordedAt}] ${s.actor}：${s.content}`)
    }
  }

  return lines.join('\n')
}
