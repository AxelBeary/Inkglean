/**
 * /for-artists 试用台「自由收款节点」纯计算（2026-12-08 P1）
 *
 * 演示即真相：口径逐条对齐真实后台——
 *   - 拖拽 / 弹性 / 脱离：web/src/components/artist/PaymentBar.vue（onPointerMove / onPointerUp / onKeydown）
 *   - 开关收款：web/src/components/artist/WorkflowPaymentEditor.vue onTogglePay（开启从尾款切 NEW_BP，关闭并入尾款）
 *   - 常量一律 import 真常量，不抄数字
 * 后台本体零改动；DETACH_BP 与 PaymentBar 的 ELASTIC_THRESHOLD 同值，由测试做源码对账防漂移。
 */
import { MIN_BP, TOTAL_BP, SNAP, NEW_BP, MAX_INSTALLMENTS } from '../../../constants/workflow'

/** 低于此基点松手 = 脱离（关闭该节点收款并入尾款）；= PaymentBar.ELASTIC_THRESHOLD */
export const DETACH_BP = 150

/** 每个节点的收款基点；null = 该节点不收款。最后一个非 null 即尾款。 */
export type NodeBps = Array<number | null>

export type DragSide = 'left' | 'right' | null
export interface DragResult { left: number; right: number; elastic: DragSide; detach: DragSide }

/** 尾款 = 最后一个收款节点的下标；无收款节点时 -1 */
export function finalIndex(bps: NodeBps): number {
  for (let i = bps.length - 1; i >= 0; i -= 1) if (bps[i] != null) return i
  return -1
}

/** 像素位移 → 吸附到 SNAP 的基点位移 */
export function pxToBp(dx: number, trackW: number): number {
  return Math.round((dx / (trackW || 1)) * TOTAL_BP / SNAP) * SNAP
}

/** 拖动相邻两期的手柄（同 PaymentBar.onPointerMove）：两段之和恒定；<MIN_BP 进弹性区，<DETACH_BP 标记脱离；尾款硬底线 MIN_BP */
export function dragPair(startL: number, startR: number, deltaBp: number, rightIsFinal: boolean): DragResult {
  const sum = startL + startR
  let left = startL + deltaBp
  let right = startR - deltaBp
  let elastic: DragSide = null
  let detach: DragSide = null
  if (left < MIN_BP) {
    elastic = 'left'
    detach = left < DETACH_BP ? 'left' : null
    left = Math.max(0, left)
    right = sum - left
  } else if (right < MIN_BP && !rightIsFinal) {
    elastic = 'right'
    detach = right < DETACH_BP ? 'right' : null
    right = Math.max(0, right)
    left = sum - right
  }
  if (right < MIN_BP && rightIsFinal) {
    right = MIN_BP
    left = sum - right
    elastic = null
    detach = null
  }
  return { left, right, elastic, detach }
}

/** 松手时在弹性区（未到脱离线）：Q 弹回 MIN_BP，差额给另一侧（同 PaymentBar.onPointerUp） */
export function settleElastic(left: number, right: number, side: 'left' | 'right'): [number, number] {
  const total = left + right
  return side === 'left'
    ? [MIN_BP, Math.max(MIN_BP, total - MIN_BP)]
    : [Math.max(MIN_BP, total - MIN_BP), MIN_BP]
}

/** 键盘微调（同 PaymentBar.onKeydown）：← 左段减、→ 右段减；被减的一段不低于 MIN_BP */
export function keyStep(left: number, right: number, dir: 'left' | 'right', step: number): [number, number] {
  if (dir === 'left') {
    const nl = Math.max(MIN_BP, left - step)
    return [nl, right + (left - nl)]
  }
  const nr = Math.max(MIN_BP, right - step)
  return [left + (right - nr), nr]
}

export type ToggleError = 'finalTooLow' | 'finalLocked' | 'maxInstallments'
export interface ToggleResult { bps: NodeBps; error: ToggleError | null }

/**
 * 开关某节点收款（同 WorkflowPaymentEditor.onTogglePay）：
 *   开：从尾款切 NEW_BP；尾款扣完不足 MIN_BP 时只切到尾款剩 MIN_BP；切出量 < MIN_BP 则拒绝（finalTooLow）
 *   关：比例并入尾款；尾款本身不可关（finalLocked）
 * 演示约定：最后一个节点（成图交付）恒为尾款，故被开启的节点总在尾款之前。
 */
export function toggleNode(bps: NodeBps, idx: number, on: boolean): ToggleResult {
  const next = bps.slice()
  const fi = finalIndex(next)
  if (on) {
    if (next[idx] != null) return { bps: next, error: null }
    const pays = next.filter((b) => b != null).length
    if (pays >= MAX_INSTALLMENTS) return { bps: next, error: 'maxInstallments' }
    const finalBp = fi >= 0 ? (next[fi] as number) : 0
    let newBp = NEW_BP
    if (fi >= 0 && finalBp - newBp < MIN_BP) newBp = finalBp - MIN_BP
    if (newBp < MIN_BP) return { bps: next, error: 'finalTooLow' }
    next[idx] = newBp
    if (fi >= 0) next[fi] = finalBp - newBp
    return { bps: next, error: null }
  }
  if (next[idx] == null) return { bps: next, error: null }
  if (idx === fi) return { bps: next, error: 'finalLocked' }
  next[fi] = (next[fi] as number) + (next[idx] as number)
  next[idx] = null
  return { bps: next, error: null }
}

/** 按基点拆金额：前几期四舍五入到元，最后一期吃掉取整差，保证合计恰好等于总价 */
export function splitAmounts(total: number, bps: number[]): number[] {
  if (bps.length === 0) return []
  const out = bps.map((bp) => Math.round((total * bp) / TOTAL_BP))
  const head = out.slice(0, -1).reduce((s, n) => s + n, 0)
  out[out.length - 1] = total - head
  return out
}
