import db from '../../db/connection.js'
import { parseSqliteUtcDate } from '../../utils/date.js'
import { toOrderCalendarDate } from './order-date-events.service.js'
import { AppError, E } from '../../shared/errors.js'
import { getOrder, refreshInstallmentLocks, assertStatusTransition, updateOrderChecked } from './order.service.js'
import { logActivity } from './activity-log.service.js'
import type { WorkflowStage, OrderDetail } from '../../types/entities.js'

// ============================================
// 订单流程服务（从 order.service.js 拆出，v0.16）
// 流程节点推进、回退、跟踪启用、进度查询
// ============================================

/**
 * 根据节点位置映射订单状态
 * 规则（SPEC-002 用户确认）：
 *   第 1 个节点 → pending
 *   第 2 个节点且为收款节点 → confirmed
 *   中间节点 → wip
 *   最后一个节点 → done
 */
export function mapStageToStatus(stages: WorkflowStage[], stageId: number): string {
  const idx = stages.findIndex(s => s.id === stageId)
  if (idx === -1) return 'wip'
  // F0143: 先判末节点再判首节点——单节点工作流（length===1）时 idx===0 同时是末节点，
  // 原顺序先命中 pending 使其永远无法映射到 done；调整后多节点行为不变，单节点正确落 done。
  if (idx === stages.length - 1) return 'done'
  if (idx === 0) return 'pending'
  if (idx === 1 && stages[idx].takes_payment) return 'confirmed'
  return 'wip'
}

/**
 * 推进流程节点（只能前进）
 * stageId=null 时关闭流程跟踪（回退旧模式）
 */
// P0-1 (2026-08-05): 多步写事务包裹——orders 更新 + 节点锁刷新 + 操作日志 + completed_at
// 原子提交。REQ-025 守恒逻辑不容中间态：中间步骤抛错会留 orders 已更新但锁/日志未写的半态。
// refreshInstallmentLocks / logActivity 均走同一 db 单例，无嵌套事务，随事务一起提交/回滚。
const advanceStageTx = db.transaction((
  orderId: number,
  stageId: number,
  newStatus: string,
  stageName: string,
  expectedVersion?: number
): void => {
  // D-1: 事务内 orders 更新带版本守卫（防双标签页旧快照推进/回退）
  updateOrderChecked(orderId, expectedVersion, 'current_stage_id = ?, status = ?', stageId, newStatus)

  // REQ-025 R4: 完成即锁——推进越过收款节点时，刷新节点锁定状态（只锁不解锁，回退不解锁由 prevLocked 保证）
  refreshInstallmentLocks(orderId)

  // v0.31 REQ-021 F1: 操作日志
  logActivity(orderId, 'stage_advance', 'artist', { action: 'advance', stageName, stageId })

  if (newStatus === 'done') {
    db.prepare('UPDATE orders SET completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP) WHERE id = ?')
      .run(orderId)
  }
})

export function advanceStage(orderId: number, stageId: number | null, expectedVersion?: number): OrderDetail {
  const order = getOrder(orderId)
  if (!order) throw new AppError(E.ORDER_NOT_FOUND)

  // 关闭流程跟踪（单步写，无事务必要；只清 current_stage_id，不动状态，行为保持不变）
  if (stageId === null) {
    // 审计 #21 补充 A：终态订单不得通过「关跟踪」改动节点状态（原实现早退绕过了下方终态守卫）
    if (['delivered', 'cancelled'].includes(order.status)) {
      throw new AppError(E.INVALID_TRANSITION, 400, { from: order.status, to: null })
    }
    updateOrderChecked(orderId, expectedVersion, 'current_stage_id = NULL')
    return getOrder(orderId)!
  }

  // 校验目标节点属于该画师
  const stages = db.prepare(
    'SELECT * FROM artist_workflow_stages WHERE artist_id = ? ORDER BY sort_order ASC'
  ).all(order.artist_id) as WorkflowStage[]
  const targetIdx = stages.findIndex(s => s.id === stageId)
  if (targetIdx === -1) throw new AppError(E.STAGE_NOT_FOUND)

  // 校验只能前进（当前节点在目标之前）
  if (order.current_stage_id !== null) {
    const currentIdx = stages.findIndex(s => s.id === order.current_stage_id)
    if (currentIdx >= targetIdx) {
      throw new AppError(E.INVALID_TRANSITION, 400, { from: stages[currentIdx]?.name, to: stages[targetIdx].name })
    }
  }

  // 不允许从终态推进
  if (['delivered', 'cancelled'].includes(order.status)) {
    throw new AppError(E.INVALID_TRANSITION, 400, { from: order.status, to: stages[targetIdx].name })
  }

  // 提前开工后推进到收款的第二节点，只移动节点，保留开工状态。
  const mappedStatus = mapStageToStatus(stages, stageId)
  const newStatus = order.status === 'wip' && mappedStatus === 'confirmed' ? 'wip' : mappedStatus

  // audit-b F1: 状态机统一断言——mapStageToStatus 结果必须落在 STATUS_TRANSITIONS 合法路径内。
  // 两节点工作流 pending→done、关跟踪后 current_stage_id=null 直推末节点等机器外跳转一律拒绝
  // （current_stage_id=null 只跳过"只能前进"校验，不绕过状态机）。
  assertStatusTransition(order.status, newStatus)

  // 多步写在事务内原子提交；校验抛错均发生在事务外（读操作）
  advanceStageTx(orderId, stageId, newStatus, stages[targetIdx].name, expectedVersion)

  return getOrder(orderId)!
}

/**
 * 回退流程节点（打回修改）
 * 状态映射为 revision，记录系统备注
 */
// P0-1 (2026-08-05): 多步写事务包裹——orders 更新 + 系统备注 + 操作日志原子提交，
// 防中间步骤抛错留半态（orders 已回退但备注/日志缺失）
const rollbackStageTx = db.transaction((
  orderId: number,
  stageId: number,
  fromName: string,
  toName: string,
  expectedVersion?: number
): void => {
  // D-1: 事务内 orders 更新带版本守卫（与 advanceStageTx 同款）
  updateOrderChecked(orderId, expectedVersion, 'current_stage_id = ?, status = ?', stageId, 'revision')

  // 系统备注（用户确认：客户有知情权）
  db.prepare("INSERT INTO order_notes (order_id, content, created_by) VALUES (?, ?, 'system')")
    .run(orderId, `↩ 从「${fromName}」打回到「${toName}」`)

  // v0.31 REQ-021 F1: 操作日志
  logActivity(orderId, 'stage_advance', 'artist', { action: 'rollback', from: fromName, to: toName, stageId })
})

export function rollbackStage(orderId: number, stageId: number, expectedVersion?: number): OrderDetail {
  const order = getOrder(orderId)
  if (!order) throw new AppError(E.ORDER_NOT_FOUND)

  // REQ-025 R13（用户拍板）：done 后禁止工作流回退——返工需求用新条目表达
  if (order.status === 'done') {
    throw new AppError(E.INVALID_TRANSITION, 400, { from: order.status, to: 'revision' })
  }

  if (order.current_stage_id === null) {
    throw new AppError(E.INVALID_TRANSITION, 400, { from: '无流程', to: '回退' })
  }

  const stages = db.prepare(
    'SELECT * FROM artist_workflow_stages WHERE artist_id = ? ORDER BY sort_order ASC'
  ).all(order.artist_id) as WorkflowStage[]
  const targetIdx = stages.findIndex(s => s.id === stageId)
  const currentIdx = stages.findIndex(s => s.id === order.current_stage_id)

  if (targetIdx === -1) throw new AppError(E.STAGE_NOT_FOUND)
  if (targetIdx >= currentIdx) {
    throw new AppError(E.INVALID_TRANSITION, 400, { from: stages[currentIdx]?.name, to: stages[targetIdx].name })
  }

  // 不允许从终态回退
  if (['delivered', 'cancelled'].includes(order.status)) {
    throw new AppError(E.INVALID_TRANSITION, 400, { from: order.status, to: stages[targetIdx].name })
  }

  // audit-b F2: 回退写 revision 前过统一状态机断言——confirmed→revision 等非法组合直接拒绝
  assertStatusTransition(order.status, 'revision')

  const fromName = stages[currentIdx]?.name || '未知'
  const toName = stages[targetIdx].name

  // 多步写在事务内原子提交；校验抛错均发生在事务外（读操作）
  rollbackStageTx(orderId, stageId, fromName, toName, expectedVersion)

  return getOrder(orderId)!
}

/**
 * 启用流程跟踪（v0.14）
 * 对无工作流订单设 current_stage_id = 画师工作流第一节点，status 保持不变
 * 为什么不能复用 advanceStage：advanceStage 对无跟踪订单会把 status 重置为 pending（状态倒退）
 */
export function enableTracking(orderId: number, expectedVersion?: number): OrderDetail {
  const order = getOrder(orderId)
  if (!order) throw new AppError(E.ORDER_NOT_FOUND)

  // audit-a P3-5 + A03-04: 已完成/终态（done/delivered/cancelled）订单不允许开启跟踪——
  // done 已到达工作流终点且禁止回退，关跟踪后重开会被挂回首节点导致状态与节点矛盾卡死
  if (['done', 'delivered', 'cancelled'].includes(order.status)) {
    throw new AppError(E.INVALID_TRANSITION, 400, { from: order.status, to: 'tracking' })
  }

  // 已有跟踪 → 409
  if (order.current_stage_id !== null) {
    throw new AppError(E.TRACK_ALREADY_ON, 409)
  }

  // 画师无工作流模板 → 400
  const firstStage = db.prepare(
    'SELECT id FROM artist_workflow_stages WHERE artist_id = ? ORDER BY sort_order ASC LIMIT 1'
  ).get(order.artist_id) as { id: number } | undefined
  if (!firstStage) {
    throw new AppError(E.NO_WORKFLOW_TEMPLATE)
  }

  // 只设 current_stage_id，不动 status
  updateOrderChecked(orderId, expectedVersion, 'current_stage_id = ?', firstStage.id)

  return getOrder(orderId)!
}

/**
 * 获取订单的流程进度信息（供路由层拼装响应）
 */
export function getStageInfo(order: OrderDetail, artistId?: number): { currentStageId: number; currentStageName: string; stageProgress: { current: number; total: number } } | null {
  if (!order.current_stage_id) return null

  // L-4（审计 三#10）: 归属过滤纵深防御——调用方显式传 artistId（路由层 request.artist.id），
  // 缺省回落 order.artist_id，杜绝按 stage id 直查跨画师节点
  const ownerId = artistId ?? order.artist_id
  const stages = db.prepare(
    'SELECT * FROM artist_workflow_stages WHERE artist_id = ? ORDER BY sort_order ASC'
  ).all(ownerId) as WorkflowStage[]
  const currentIdx = stages.findIndex(s => s.id === order.current_stage_id)
  if (currentIdx === -1) return null

  return {
    currentStageId: order.current_stage_id,
    currentStageName: stages[currentIdx].name,
    stageProgress: { current: currentIdx + 1, total: stages.length }
  }
}

// ─── plan-node-speech: 话术变量替换 + 客户沟通数据 ───

/** 缺少时区的 UTC 时间戳保留原始事实，不擅自替换成服务器日历日。 */
function formatDeadline(deadline: string | null, orderTimezone: string | null | undefined): string {
  if (!deadline) return ''
  const day = toOrderCalendarDate(deadline, orderTimezone)
  if (!day) {
    if (Number.isFinite(parseSqliteUtcDate(deadline).getTime())) return deadline + ' UTC'
    return /(?:Z|[+-]\d{2}:\d{2})$/.test(deadline) && Number.isFinite(Date.parse(deadline)) ? deadline : ''
  }
  return Number(day.slice(5, 7)) + '月' + Number(day.slice(8)) + '日'
}

/** 金额格式化（分 → ¥X 或 ¥X.XX） */
function formatCentsYuan(cents: number | null): string {
  if (cents == null) return ''
  const yuan = cents / 100
  return Number.isInteger(yuan) ? `¥${yuan}` : `¥${yuan.toFixed(2)}`
}

// 允许 500 字模板在现有字段长度内展开，同时约束历史数据产生的响应大小（UTF-16）。
const MAX_SPEECH_LENGTH = 32_768
const SPEECH_VAR_PATTERN = /\{(?:客户名|客户QQ|订单号|档位名|节点名|截稿日|总价|已付|待付)\}/g

/**
 * 替换话术模板中的 9 个变量
 * 无对应数据时替换为空字符串；展开超限时返回 null
 */
export function replaceSpeechVars(template: string | null, order: OrderDetail, stageName: string | null): string | null {
  if (!template) return ''

  // B7: 已付金额改读 paid_total_cents（修复 T3 BUG：旧实现 SUM status='paid' 永远返回 0）
  const paidCents = order.paid_total_cents ?? 0

  const totalCents = order.final_price_cents ?? order.total_price_cents ?? null
  const unpaidCents = totalCents != null ? Math.max(0, totalCents - paidCents) : null

  const vars: Record<string, string> = {
    '{客户名}': order.client_name || '',
    '{客户QQ}': order.client_qq || '',
    '{订单号}': order.order_no || '',
    '{档位名}': order.tier_name || '',
    '{节点名}': stageName || '',
    '{截稿日}': formatDeadline(order.deadline, order.order_timezone),
    '{总价}': formatCentsYuan(totalCents),
    '{已付}': formatCentsYuan(paidCents),
    '{待付}': formatCentsYuan(unpaidCents)
  }

  // 仅扫描原模板，按字面拼接字段值，并在构建结果前检查长度。
  const parts: string[] = []
  let length = 0
  let cursor = 0
  for (const { 0: token, index } of template.matchAll(SPEECH_VAR_PATTERN)) {
    const value = vars[token]
    length += index - cursor + value.length
    if (length > MAX_SPEECH_LENGTH) return null
    parts.push(template.slice(cursor, index), value)
    cursor = index + token.length
  }
  if (length + (template.length - cursor) > MAX_SPEECH_LENGTH) return null
  parts.push(template.slice(cursor))
  return parts.join('')
}

/** 话术 + 客户沟通数据返回类型 */
interface SpeechInfoResult {
  clientQq: string | null
  totalPriceCents: number | null
  paidCents: number
  unpaidCents: number | null
  speechText: string | null
}

/**
 * 获取订单的话术 + 客户沟通数据（供订单详情路由拼装）
 * 返回：{ speechText, clientQq, totalPriceCents, paidCents, unpaidCents }
 * 无 current_stage_id 时 speechText 为 null
 */
export function getSpeechInfo(order: OrderDetail, artistId?: number): SpeechInfoResult {
  // B7: 已付金额改读 paid_total_cents
  const paidCents = order.paid_total_cents ?? 0

  const totalCents = order.final_price_cents ?? order.total_price_cents ?? null
  const unpaidCents = totalCents != null ? Math.max(0, totalCents - paidCents) : null

  const base = {
    clientQq: order.client_qq || null,
    totalPriceCents: totalCents,
    paidCents,
    unpaidCents
  }

  // 无流程节点 → 无话术
  if (!order.current_stage_id) {
    return { ...base, speechText: null }
  }

  // L-4（审计 三#10）: 归属过滤纵深防御——stage id 查询必须同时匹配画师归属
  const ownerId = artistId ?? order.artist_id
  const stage = db.prepare(
    'SELECT name, speech_template, random_template FROM artist_workflow_stages WHERE id = ? AND artist_id = ?'
  ).get(order.current_stage_id, ownerId) as { name: string; speech_template: string | null; random_template: number } | undefined
  if (!stage) {
    return { ...base, speechText: null }
  }

  // v0.25 #8: 多模板随机 — speech_template 以 \n 分隔多个模板
  let chosenTemplate = stage.speech_template
  if (stage.speech_template) {
    const templates = stage.speech_template.split('\n').map(t => t.trim()).filter(Boolean)
    if (templates.length > 1) {
      // random_template=1 → 随机选；=0 → 始终第一个
      chosenTemplate = stage.random_template
        ? templates[Math.floor(Math.random() * templates.length)]
        : templates[0]
    }
  }

  const speechText = replaceSpeechVars(chosenTemplate, order, stage.name)
  return { ...base, speechText }
}
