/**
 * REQ-045 I10：橱窗积木编辑器（键盘与触屏等价入口原型，T15/T18）纯函数状态引擎。
 *
 * 设计口径：
 * - 一切操作都是「blocks in → new blocks out」的纯函数，绝不原地改数组。
 *   配套的 undo/redo 历史栈同样不可变（新栈对象进出，旧栈引用永不变形）。
 * - 越界 / 未知类型等无效输入一律返回**原数组引用**（同引用 === 无操作），
 *   不抛错：按钮禁用与键盘可达性由组件层负责，引擎只保证「坏输入不坏状态」。
 *   commitBlocks 据此跳过入栈，边界空操作不会污染撤销历史。
 * - 模板不落死文案：块标题只带词条键路径，由组件层 t() 渲染。
 */

export type BlockSpan = 'half' | 'full'

export interface EditorBlock {
  id: string
  type: string
  /** 词条完整键路径（editorControlsProto.blockTypes.<type>） */
  titleKey: string
  span: BlockSpan
  hidden: boolean
}

export interface BlockTypeSpec {
  type: string
  titleKey: string
}

/** 原型档位的积木类型注册表：插入下拉按此顺序展示，未知 type 一律拒绝插入 */
export const BLOCK_TYPES: readonly BlockTypeSpec[] = [
  { type: 'intro', titleKey: 'editorControlsProto.blockTypes.intro' },
  { type: 'gallery', titleKey: 'editorControlsProto.blockTypes.gallery' },
  { type: 'pricing', titleKey: 'editorControlsProto.blockTypes.pricing' },
  { type: 'contact', titleKey: 'editorControlsProto.blockTypes.contact' },
  { type: 'guestbook', titleKey: 'editorControlsProto.blockTypes.guestbook' }
]

/** 原型默认积木：首块全宽，其余半宽，全部可见 */
export function createDefaultBlocks(): EditorBlock[] {
  return BLOCK_TYPES.map((spec, i) => ({
    id: `be-block-default-${i + 1}`,
    type: spec.type,
    titleKey: spec.titleKey,
    span: i === 0 ? 'full' : 'half',
    hidden: false
  }))
}

export interface SerializedShowcaseBlock {
  id: string
  type: string
  span: BlockSpan
  hidden: boolean
}

const TITLE_KEY_BY_TYPE = new Map(BLOCK_TYPES.map(b => [b.type, b.titleKey]))

/** 服务端存储块列表 → 编辑器内部块列表（补齐 titleKey） */
export function toEditorBlocksFromConfig(blocks: readonly SerializedShowcaseBlock[]): EditorBlock[] {
  return blocks.map(b => ({
    id: b.id,
    type: b.type,
    titleKey: TITLE_KEY_BY_TYPE.get(b.type) ?? BLOCK_TYPES[0].titleKey,
    span: b.span,
    hidden: b.hidden
  }))
}

/** 编辑器内部块列表 → 服务端存储块列表（剥离 UI 词条键） */
export function toShowcaseBlockConfigs(blocks: readonly EditorBlock[]): SerializedShowcaseBlock[] {
  return blocks.map(b => ({
    id: b.id,
    type: b.type,
    span: b.span,
    hidden: b.hidden
  }))
}

/** 比较两组积木序列的结构是否一致（用于保存草稿后保留未改变积木的撤销历史） */
export function sameBlockConfigs(
  a: readonly SerializedShowcaseBlock[],
  b: readonly SerializedShowcaseBlock[]
): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].id !== b[i].id || a[i].type !== b[i].type || a[i].span !== b[i].span || a[i].hidden !== b[i].hidden) {
      return false
    }
  }
  return true
}

let idSeed = 0

/** 生成块 id：单调递增，并跳过已有块 id，避免刷新后与持久化块重号。测试可用 resetBlockIdSeed 钉死起点 */
export function makeBlockId(existingIds?: ReadonlySet<string>): string {
  let id: string
  do {
    idSeed += 1
    id = `be-block-${idSeed}`
  } while (existingIds?.has(id))
  return id
}

/** 仅测试用：把 id 种子钉回给定值（默认 0），避免用例间串号 */
export function resetBlockIdSeed(seed = 0): void {
  idSeed = seed
}

const inRange = (blocks: readonly EditorBlock[], index: number): boolean =>
  Number.isInteger(index) && index >= 0 && index < blocks.length

/**
 * 在 afterIndex 之后插入指定类型的新积木。
 * afterIndex 被夹取到 [-1, len-1]：-1 = 插到最前，len-1 = 追加到最后。
 * 未知 type 返回原数组引用（不入撤销栈）。
 */
export function insertBlock(blocks: readonly EditorBlock[], type: string, afterIndex: number): readonly EditorBlock[] {
  const spec = BLOCK_TYPES.find(s => s.type === type)
  if (!spec) return blocks
  const at = Math.min(Math.max(afterIndex, -1), blocks.length - 1) + 1
  const existingIds = new Set(blocks.map(b => b.id))
  const block: EditorBlock = {
    id: makeBlockId(existingIds),
    type: spec.type,
    titleKey: spec.titleKey,
    span: 'full',
    hidden: false
  }
  return [...blocks.slice(0, at), block, ...blocks.slice(at)]
}

/**
 * 把第 index 块移动 delta 位（负数向上）。目标越界返回原数组引用。
 */
export function moveBlock(blocks: readonly EditorBlock[], index: number, delta: number): readonly EditorBlock[] {
  if (!Number.isInteger(delta) || delta === 0) return blocks
  if (!inRange(blocks, index)) return blocks
  const target = index + delta
  if (target < 0 || target >= blocks.length) return blocks
  const next = [...blocks]
  next.splice(target, 0, ...next.splice(index, 1))
  return next
}

/** 翻转第 index 块的占宽（half ↔ full）。越界返回原数组引用。 */
export function toggleSpan(blocks: readonly EditorBlock[], index: number): readonly EditorBlock[] {
  if (!inRange(blocks, index)) return blocks
  return blocks.map((b, i) => (i === index ? { ...b, span: b.span === 'full' ? 'half' : 'full' } : b))
}

/** 翻转第 index 块的可见性（hidden ↔ visible）。越界返回原数组引用。 */
export function toggleHidden(blocks: readonly EditorBlock[], index: number): readonly EditorBlock[] {
  if (!inRange(blocks, index)) return blocks
  return blocks.map((b, i) => (i === index ? { ...b, hidden: !b.hidden } : b))
}

/** 移除第 index 块。越界返回原数组引用。 */
export function removeBlock(blocks: readonly EditorBlock[], index: number): readonly EditorBlock[] {
  if (!inRange(blocks, index)) return blocks
  return blocks.filter((_, i) => i !== index)
}

/* ══════════════ 不可变 undo / redo 历史栈 ══════════════ */

export interface BlockHistory {
  readonly past: readonly (readonly EditorBlock[])[]
  readonly present: readonly EditorBlock[]
  readonly future: readonly (readonly EditorBlock[])[]
}

export function createBlockHistory(initial: readonly EditorBlock[]): BlockHistory {
  return { past: [], present: initial, future: [] }
}

export function canUndo(history: BlockHistory): boolean {
  return history.past.length > 0
}

export function canRedo(history: BlockHistory): boolean {
  return history.future.length > 0
}

/**
 * 提交新快照：next 与 present 同引用（操作无效果）时原样返回，不入栈；
 * 正常提交会清空 redo 栈（撤销后新改动使旧分支作废，与主流编辑器一致）。
 */
export function commitBlocks(history: BlockHistory, next: readonly EditorBlock[]): BlockHistory {
  if (next === history.present) return history
  return { past: [...history.past, history.present], present: next, future: [] }
}

/** 撤销：栈空返回原 history 引用（组件层据此保持按钮禁用态） */
export function undoBlocks(history: BlockHistory): BlockHistory {
  if (history.past.length === 0) return history
  return {
    past: history.past.slice(0, -1),
    present: history.past[history.past.length - 1],
    future: [history.present, ...history.future]
  }
}

/** 重做：栈空返回原 history 引用 */
export function redoBlocks(history: BlockHistory): BlockHistory {
  if (history.future.length === 0) return history
  return {
    past: [...history.past, history.present],
    present: history.future[0],
    future: history.future.slice(1)
  }
}
