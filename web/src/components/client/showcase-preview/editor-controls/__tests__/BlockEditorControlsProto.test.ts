// REQ-045 I10：橱窗积木编辑器原型（T15/T18）单元测试。
// 覆盖两块：
//  1. blockEditorModel 纯函数：插入 / 上移下移边界 / 占宽切换 / 隐藏 / 移除 / undo·redo 不可变栈；
//  2. BlockEditorControlsProto 组件：按钮点击与 Alt+↑/↓ 键盘调序产生完全一致的顺序结果、
//     aria-label 完备、aria-live 播报更新、边界空操作不入撤销栈。
// 词条走真实 zh-CN 词典（键名透传 mock 证明不了用户看到的是译后文案）。
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import zhCN from '../../../../../locales/zh-CN'
import BlockEditorControlsProto from '../BlockEditorControlsProto.vue'
import {
  BLOCK_TYPES,
  commitBlocks,
  createBlockHistory,
  createDefaultBlocks,
  insertBlock,
  moveBlock,
  redoBlocks,
  removeBlock,
  resetBlockIdSeed,
  toggleHidden,
  toggleSpan,
  undoBlocks
} from '../blockEditorModel'
import type { EditorBlock } from '../blockEditorModel'

const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  fallbackLocale: 'zh-CN',
  messages: { 'zh-CN': zhCN }
})

function mountEditor(initialBlocks?: readonly EditorBlock[]) {
  return mount(BlockEditorControlsProto, {
    props: initialBlocks ? { initialBlocks } : {},
    global: { plugins: [i18n] },
    attachTo: document.body
  })
}

const ids = (blocks: readonly EditorBlock[]): string[] => blocks.map(b => b.id)

function fixedBlocks(): EditorBlock[] {
  // 绕开 id 种子：直接手工钉 id，键盘/按钮一致性比对只关心顺序
  return BLOCK_TYPES.slice(0, 3).map((spec, i) => ({
    id: `fx-${i + 1}`,
    type: spec.type,
    titleKey: spec.titleKey,
    span: i === 0 ? 'full' : 'half',
    hidden: false
  }))
}

/* ══════════════ 纯函数状态引擎 ══════════════ */

describe('blockEditorModel 纯函数（REQ-045 I10）', () => {
  it('createDefaultBlocks：块数与注册表一致，首块全宽、其余半宽、全可见', () => {
    const blocks = createDefaultBlocks()
    expect(blocks).toHaveLength(BLOCK_TYPES.length)
    expect(blocks[0].span).toBe('full')
    expect(blocks.slice(1).every(b => b.span === 'half')).toBe(true)
    expect(blocks.every(b => !b.hidden)).toBe(true)
  })

  it('insertBlock：插到 afterIndex 之后；未知 type / 越界钳制不炸', () => {
    resetBlockIdSeed()
    const blocks = fixedBlocks()
    const inserted = insertBlock(blocks, 'guestbook', 1)
    expect(inserted).toHaveLength(4)
    expect(inserted[2].type).toBe('guestbook')
    expect(inserted[2].span).toBe('full')
    expect(ids(inserted)).toEqual(['fx-1', 'fx-2', expect.any(String), 'fx-3'])
    // 未知 type → 原引用（无操作）
    expect(insertBlock(blocks, 'nope', 1)).toBe(blocks)
    // afterIndex=-1 插最前；超大值追加到最后
    expect(insertBlock(blocks, 'intro', -1)[0].type).toBe('intro')
    expect(insertBlock(blocks, 'intro', 99).at(-1)?.type).toBe('intro')
    // 原数组不被原地修改
    expect(blocks).toHaveLength(3)
  })

  it('moveBlock：正常上移/下移；首块上移与末块下移均返回原引用', () => {
    const blocks = fixedBlocks()
    expect(ids(moveBlock(blocks, 2, -1))).toEqual(['fx-1', 'fx-3', 'fx-2'])
    expect(ids(moveBlock(blocks, 0, 1))).toEqual(['fx-2', 'fx-1', 'fx-3'])
    expect(moveBlock(blocks, 0, -1)).toBe(blocks)
    expect(moveBlock(blocks, 2, 1)).toBe(blocks)
    expect(moveBlock(blocks, -1, 1)).toBe(blocks)
    expect(moveBlock(blocks, 1, 0)).toBe(blocks)
    expect(blocks).toHaveLength(3)
  })

  it('toggleSpan / toggleHidden / removeBlock：命中目标块且不伤邻块，越界返回原引用', () => {
    const blocks = fixedBlocks()
    const span = toggleSpan(blocks, 1)
    expect(span[1].span).toBe('full')
    expect(span[0].span).toBe('full')
    expect(blocks[1].span).toBe('half')
    const hidden = toggleHidden(blocks, 0)
    expect(hidden[0].hidden).toBe(true)
    expect(hidden[1].hidden).toBe(false)
    const removed = removeBlock(blocks, 1)
    expect(ids(removed)).toEqual(['fx-1', 'fx-3'])
    expect(toggleSpan(blocks, 3)).toBe(blocks)
    expect(toggleHidden(blocks, -1)).toBe(blocks)
    expect(removeBlock(blocks, 3)).toBe(blocks)
    expect(blocks).toHaveLength(3)
  })

  it('undo / redo 历史栈：不可变、空栈返回原引用、新提交清空 redo', () => {
    resetBlockIdSeed()
    const h0 = createBlockHistory(fixedBlocks())
    expect(undoBlocks(h0)).toBe(h0)
    expect(redoBlocks(h0)).toBe(h0)

    const h1 = commitBlocks(h0, moveBlock(h0.present, 2, -1))
    expect(h0.past).toHaveLength(0) // 旧栈对象不被原地修改
    const h2 = undoBlocks(h1)
    expect(ids(h2.present)).toEqual(ids(h0.present))
    const h3 = redoBlocks(h2)
    expect(ids(h3.present)).toEqual(['fx-1', 'fx-3', 'fx-2'])

    // 撤销后产生新改动 → 旧 redo 分支作废
    const h4 = commitBlocks(h2, insertBlock(h2.present, 'gallery', 0))
    expect(h4.future).toHaveLength(0)
    expect(redoBlocks(h4)).toBe(h4)

    // 同引用空操作不入栈（边界空操作不污染撤销历史）
    expect(commitBlocks(h4, h4.present)).toBe(h4)
  })
})

/* ══════════════ 组件交互 / 键盘 / aria ══════════════ */

describe('BlockEditorControlsProto 组件（REQ-045 I10）', () => {
  it('aria 基线：区域与每张卡片均有可读 label，操作按钮 aria-label 完备', () => {
    const w = mountEditor(fixedBlocks())
    expect(w.get('section').attributes('aria-label')).toBe(zhCN.editorControlsProto.label)
    const cards = w.findAll('.be-card')
    expect(cards).toHaveLength(3)
    expect(cards[0].attributes('aria-label')).toBe('第 1 位：门面简介')
    // 每张卡 6 个操作按钮，全部带非空 aria-label
    for (const card of cards) {
      const btns = card.findAll('button')
      expect(btns).toHaveLength(6)
      for (const btn of btns) {
        const label = btn.attributes('aria-label')
        expect(typeof label).toBe('string')
        expect((label ?? '').length).toBeGreaterThan(0)
      }
    }
    const upAria = w.findAll('.be-btn--up')[1].attributes('aria-label')
    expect(upAria).toBe('上移「作品墙」')
    w.unmount()
  })

  it('按钮点击调序与 Alt+↑/↓ 键盘调序产生完全一致的顺序结果', async () => {
    const wBtn = mountEditor(fixedBlocks())
    const wKey = mountEditor(fixedBlocks())
    const order = (w: ReturnType<typeof mountEditor>) => w.findAll('.be-card-title').map(c => c.text())

    // 路径 A：按钮点击「第 3 块上移」+「第 1 块下移」
    await wBtn.findAll('.be-btn--up')[2].trigger('click')
    await wBtn.findAll('.be-btn--down')[0].trigger('click')
    const byButtons = order(wBtn)

    // 路径 B：卡片聚焦后 Alt+↑ / Alt+↓，各做一次
    const keyCards = wKey.findAll('.be-card')
    ;(keyCards[2].element as HTMLElement).focus()
    await keyCards[2].trigger('keydown', { key: 'ArrowUp', altKey: true })
    const afterFirst = order(wKey)
    expect(afterFirst).toEqual(['门面简介', '价目表', '作品墙'])
    const keyCards2 = wKey.findAll('.be-card')
    ;(keyCards2[0].element as HTMLElement).focus()
    await keyCards2[0].trigger('keydown', { key: 'ArrowDown', altKey: true })
    expect(order(wKey)).toEqual(byButtons)
    wBtn.unmount()
    wKey.unmount()
  })

  it('键盘调序后焦点保留在原卡片上，aria-live 播报最新位置', async () => {
    const w = mountEditor(fixedBlocks())
    const card = w.findAll('.be-card')[2]
    ;(card.element as HTMLElement).focus()
    await card.trigger('keydown', { key: 'ArrowUp', altKey: true })
    await nextTick()
    await nextTick()
    const live = w.get('[aria-live="polite"]')
    expect(live.text()).toBe('「价目表」已上移到第 2 位')
    expect(document.activeElement?.className).toContain('be-card')
    expect((document.activeElement as HTMLElement).getAttribute('aria-label')).toBe('第 2 位：价目表')
    w.unmount()
  })

  it('非 Alt 组合（Ctrl+↑）与非方向键不触发调序；边界播报 top/bottom 且不入撤销栈', async () => {
    const w = mountEditor(fixedBlocks())
    const first = w.findAll('.be-card')[0]
    await first.trigger('keydown', { key: 'ArrowUp', altKey: true, ctrlKey: true })
    await first.trigger('keydown', { key: 'Enter', altKey: true })
    expect(w.findAll('.be-card-title').map(c => c.text())[0]).toBe('门面简介')
    // 首块 Alt+↑：空操作 → 播报「已在最上方」且撤销仍禁用
    await first.trigger('keydown', { key: 'ArrowUp', altKey: true })
    expect(w.get('[aria-live="polite"]').text()).toBe('「门面简介」已在最上方')
    expect(w.get('.be-btn--undo').attributes('disabled')).toBeDefined()
    w.unmount()
  })

  it('插入 / 占宽 / 隐藏 / 移除按钮：播报与状态徽章同步更新', async () => {
    resetBlockIdSeed()
    const w = mountEditor(fixedBlocks())
    // 占宽切换：第 2 块 half → full，徽章文案与播报同步
    await w.findAll('.be-btn--span')[1].trigger('click')
    expect(w.get('[aria-live="polite"]').text()).toBe('「作品墙」已切换为全宽')
    expect(w.findAll('.be-badge')[1].text()).toBe('全宽')
    // 隐藏 → 显示徽章 + 播报
    await w.findAll('.be-btn--hidden')[0].trigger('click')
    expect(w.get('[aria-live="polite"]').text()).toBe('「门面简介」已隐藏')
    expect(w.findAll('.be-badge')[0].text()).toBe('已隐藏')
    // 在第 1 块下方插入默认类型
    await w.findAll('.be-btn--insert')[0].trigger('click')
    expect(w.findAll('.be-card')).toHaveLength(4)
    expect(w.get('[aria-live="polite"]').text()).toBe('「门面简介」已插入到第 2 位')
    // 移除新插入的第 2 块
    await w.findAll('.be-btn--remove')[1].trigger('click')
    expect(w.findAll('.be-card')).toHaveLength(3)
    expect(w.get('[aria-live="polite"]').text()).toBe('「门面简介」已移除')
    w.unmount()
  })

  it('撤销 / 重做：按钮禁用态随历史栈翻转，播报块数', async () => {
    resetBlockIdSeed()
    const w = mountEditor(fixedBlocks())
    const undoBtn = w.get('.be-btn--undo')
    const redoBtn = w.get('.be-btn--redo')
    expect(undoBtn.attributes('disabled')).toBeDefined()
    await w.findAll('.be-btn--up')[2].trigger('click')
    expect(undoBtn.attributes('disabled')).toBeUndefined()
    await undoBtn.trigger('click')
    expect(w.get('[aria-live="polite"]').text()).toBe('已撤销，当前共 3 块积木')
    expect(redoBtn.attributes('disabled')).toBeUndefined()
    expect(w.findAll('.be-card-title').map(c => c.text())[2]).toBe('价目表')
    await redoBtn.trigger('click')
    expect(w.findAll('.be-card-title').map(c => c.text())[1]).toBe('价目表')
    expect(redoBtn.attributes('disabled')).toBeDefined()
    w.unmount()
  })

  it('按钮可读文案与键盘提示均来自词典（模板零硬编码中文）', () => {
    const w = mountEditor(fixedBlocks())
    const p = zhCN.editorControlsProto
    expect(w.get('.be-hint').text()).toBe(p.keyboardHint)
    expect(w.get('.be-insert-label').text()).toBe(p.insertTypeLabel)
    expect(w.get('.be-btn--undo').text()).toBe(p.undo)
    expect(w.get('.be-btn--redo').text()).toBe(p.redo)
    expect(w.findAll('.be-btn--up')[0].text()).toContain(p.moveUp)
    expect(w.findAll('.be-btn--down')[0].text()).toContain(p.moveDown)
    expect(w.findAll('.be-btn--remove')[0].text()).toBe(p.remove)
    w.unmount()
  })

  it('拖拽卡片调序与按钮/键盘共用同一撤销栈与顺序引擎', async () => {
    const w = mountEditor(fixedBlocks())
    const cards = w.findAll('.be-card')
    expect(w.findAll('.be-card-title').map(c => c.text())).toEqual(['门面简介', '作品墙', '价目表'])

    await cards[2].trigger('dragstart')
    await cards[0].trigger('dragover')
    await cards[0].trigger('drop')
    expect(w.findAll('.be-card-title').map(c => c.text())).toEqual(['价目表', '门面简介', '作品墙'])

    await w.get('.be-btn--undo').trigger('click')
    expect(w.findAll('.be-card-title').map(c => c.text())).toEqual(['门面简介', '作品墙', '价目表'])
    w.unmount()
  })
})
