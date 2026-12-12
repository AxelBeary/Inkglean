// F4 小票哑组件挂载测试（shared-824 搬家批）
// 口径对齐 web 既有挂载测试：happy-dom + canvas Proxy stub；t 桩 (k)=>k；initialDraft=null
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import ReceiptPrinter from '../components/ReceiptPrinter.vue'
import type { ReceiptDraft } from '../index'

// F0173: canvas stub 已收敛到 src/test-setup.ts（vitest setupFiles 全局注入），此处不再逐字复制

const t = (key: string) => key

function mountReceipt(props: Record<string, unknown> = {}) {
  return mount(ReceiptPrinter, { props: { t, initialDraft: null, ...props } })
}

/** 取最后一次 draft-change 的 payload */
function lastDraft(wrapper: ReturnType<typeof mountReceipt>): ReceiptDraft {
  const evts = wrapper.emitted('draft-change')
  expect(evts, 'draft-change 应已发出').toBeTruthy()
  return evts![evts!.length - 1][0] as ReceiptDraft
}

function lastNotify(wrapper: ReturnType<typeof mountReceipt>): { kind: string; text: string } {
  const evts = wrapper.emitted('notify')
  expect(evts, 'notify 应已发出').toBeTruthy()
  return evts![evts!.length - 1][0] as { kind: string; text: string }
}

describe('ReceiptPrinter 小票哑组件（shared）', () => {
  it('挂载渲染标题与默认 2 行制品', () => {
    const wrapper = mountReceipt()
    expect(wrapper.find('.od-page-title').text()).toBe('receipt.title')
    expect(wrapper.findAll('.rc-item')).toHaveLength(2)
  })

  it('制品行可加至 10 行、减至 1 行钳制', async () => {
    const wrapper = mountReceipt()
    const addBtn = wrapper.find('.rc-btn--ghost')
    for (let i = 0; i < 8; i++) await addBtn.trigger('click')
    expect(wrapper.findAll('.rc-item')).toHaveLength(10)
    expect(wrapper.find('.rc-btn--ghost').attributes('disabled')).toBeDefined()
    await wrapper.find('.rc-btn--ghost').trigger('click')
    expect(wrapper.findAll('.rc-item')).toHaveLength(10) // 上限钳制

    for (let i = 0; i < 9; i++) await wrapper.find('.rc-mini-btn').trigger('click')
    expect(wrapper.findAll('.rc-item')).toHaveLength(1)
    await wrapper.find('.rc-mini-btn').trigger('click')
    expect(wrapper.findAll('.rc-item')).toHaveLength(1) // 下限钳制
  })

  it('表单改动产出 draft-change（含 title/items/style）', async () => {
    const wrapper = mountReceipt()
    await wrapper.find('#rc-title').setValue('星野的小铺')
    const draft = lastDraft(wrapper)
    expect(draft.title).toBe('星野的小铺')
    expect(draft.items).toHaveLength(2)
    expect(draft.style).toBe('retro')
    expect(draft.discountType).toBe('none')
  })

  it.each([
    ['1', '', '100.00'],
    ['1', '0', '0.00'],
    ['0', '100', '20.00'],
    ['', '100', '20.00'],
    ['0.8', '100', '20.00'],
    ['2', '90', '162.00']
  ])('数量「%s」、百分比「%s」连续恢复两次后应收仍为 %s', async (qty, percent, expected) => {
    let wrapper = mountReceipt()
    for (const [i, name] of ['头像', '表情'].entries()) {
      await wrapper.findAll('.rc-item-name')[i].setValue(name)
      await wrapper.findAll('.rc-item-price')[i].setValue(i === 0 ? '80' : '20')
    }
    await wrapper.find('.rc-item-qty').setValue(qty)
    await wrapper.find('.rc-seg').findAll('button')[1].trigger('click')
    await wrapper.find('.rc-money-input').setValue(percent)
    for (let round = 0; round <= 2; round++) {
      if (round > 0) {
        const initialDraft = JSON.parse(JSON.stringify(lastDraft(wrapper)))
        wrapper.unmount()
        wrapper = mountReceipt({ initialDraft })
        await wrapper.vm.$nextTick()
      }
      await wrapper.findAll('.rc-actions button')[1].trigger('click')
      const { text } = wrapper.emitted('copy-text')![0][0] as { text: string }
      expect(text).toContain(`receipt.totalLine ¥${expected}`)
    }
    wrapper.unmount()
  })

  it('样式分段切换（retro → hand）走自绘分段控件', async () => {
    const wrapper = mountReceipt()
    // 第一组 .rc-seg 是折扣，第二组是样式
    const styleSeg = wrapper.findAll('.rc-seg')[1]
    const handBtn = styleSeg.findAll('.rc-seg-btn')[2]
    expect(styleSeg.findAll('.rc-seg-btn')[0].attributes('aria-pressed')).toBe('true')
    await handBtn.trigger('click')
    expect(wrapper.findAll('.rc-seg')[1].findAll('.rc-seg-btn')[2].attributes('aria-pressed')).toBe('true')
    expect(lastDraft(wrapper).style).toBe('hand')
  })

  it('复制产出 copy-text，文本含金额格式（¥）与分隔线', async () => {
    const wrapper = mountReceipt()
    await wrapper.findAll('.rc-item-name')[0].setValue('头像')
    await wrapper.findAll('.rc-item-price')[0].setValue('100')
    await wrapper.findAll('.rc-actions button')[1].trigger('click') // 第二枚 = 复制纯文字版
    const evts = wrapper.emitted('copy-text')
    expect(evts).toBeTruthy()
    const { text } = evts![0][0] as { text: string }
    expect(text).toContain('¥100.00')
    expect(text).toContain('────────────')
    expect(wrapper.emitted('notify')).toBeFalsy() // 成功/失败提示归宿主，组件不发
  })

  it('制品为空导出 → notify warning，不出 export-png', async () => {
    const wrapper = mountReceipt()
    await wrapper.findAll('.rc-actions button')[0].trigger('click') // 第一枚 = 导出
    expect(lastNotify(wrapper)).toEqual({ kind: 'warning', text: 'receipt.itemsRequired' })
    expect(wrapper.emitted('export-png')).toBeFalsy()
  })

  it('initialDraft 挂载消费：标题/制品/样式回显', async () => {
    const draft: ReceiptDraft = {
      title: '星野的小铺',
      items: [{ name: '头像', qty: 2, priceYuan: 80, gift: false }],
      discountType: 'none',
      discountValue: 0,
      depositYuan: null,
      bottomNote: '',
      style: 'hand'
    }
    const wrapper = mountReceipt({ initialDraft: draft })
    await wrapper.vm.$nextTick()
    expect((wrapper.find('#rc-title').element as HTMLInputElement).value).toBe('星野的小铺')
    expect(wrapper.findAll('.rc-item')).toHaveLength(1)
    expect(wrapper.findAll('.rc-seg')[1].findAll('.rc-seg-btn')[2].attributes('aria-pressed')).toBe('true')
  })
})

// ─── issue 51-4（拍3-A）：0 元非赠品行被 validItems 排除——排除行为不变，编辑区行内明示 ───
describe('issue 51-4: 不进导出行的行内提示', () => {
  it('单价 0 的非赠品行出提示；勾赠或改价 >0 后消失', async () => {
    const wrapper = mountReceipt()
    expect(wrapper.findAll('.rc-item-excluded')).toHaveLength(0) // 空单价 = 未填，不告警
    await wrapper.findAll('.rc-item-name')[0].setValue('头像')
    await wrapper.findAll('.rc-item-price')[0].setValue('0')
    expect(wrapper.findAll('.rc-item-excluded')).toHaveLength(1)
    expect(wrapper.find('.rc-item-excluded').text()).toBe('receipt.exportExcludedHint')

    // 勾「赠」→ 赠品行合法，提示消失
    await wrapper.findAll('.rc-gift input')[0].setValue(true)
    expect(wrapper.findAll('.rc-item-excluded')).toHaveLength(0)

    // 取消赠品 + 单价 >0 → 合法行，无提示
    await wrapper.findAll('.rc-gift input')[0].setValue(false)
    await wrapper.findAll('.rc-item-price')[0].setValue('80')
    expect(wrapper.findAll('.rc-item-excluded')).toHaveLength(0)
  })

  it('排除行为维持不变：0 元行不进 copy-text 输出', async () => {
    const wrapper = mountReceipt()
    await wrapper.findAll('.rc-item-name')[0].setValue('免费行')
    await wrapper.findAll('.rc-item-price')[0].setValue('0')
    await wrapper.findAll('.rc-item-name')[1].setValue('付费行')
    await wrapper.findAll('.rc-item-price')[1].setValue('100')
    await wrapper.findAll('.rc-actions button')[1].trigger('click') // 复制纯文字版

    const evts = wrapper.emitted('copy-text')
    expect(evts).toBeTruthy()
    const { text } = evts![0][0] as { text: string }
    expect(text).toContain('付费行')
    expect(text).toContain('¥100.00')
    expect(text).not.toContain('免费行') // validItems 排除口径未动
  })
})

// ─── M-4（PR114 审计回归）：小票文本行金额与合计不得出现 1 分差 ───
describe('M-4 小票文本行额/合计 parity', () => {
  it('三行同价 0.145：行额 ¥0.15 ×3，合计 ¥0.45（旧口径合计 ¥0.42）', async () => {
    const draft: ReceiptDraft = {
      title: 'parity',
      items: [
        { name: 'A', qty: 1, priceYuan: 0.145, gift: false },
        { name: 'B', qty: 1, priceYuan: 0.145, gift: false },
        { name: 'C', qty: 1, priceYuan: 0.145, gift: false }
      ],
      discountType: 'none',
      discountValue: 0,
      depositYuan: null,
      bottomNote: '',
      style: 'retro'
    }
    const wrapper = mountReceipt({ initialDraft: draft })
    await wrapper.vm.$nextTick()
    await wrapper.findAll('.rc-actions button')[1].trigger('click') // 复制纯文字版
    const { text } = wrapper.emitted('copy-text')![0][0] as { text: string }
    expect(text.match(/¥0\.15/g)).toHaveLength(3) // 三行行额
    expect(text).toContain('¥0.45') // 合计 = Σ行额
    expect(text).not.toContain('¥0.42') // 旧 Math.round(*100) 口径不得回潮
  })

  it('单价 1.005：行额与合计同为 ¥1.01（旧口径合计 ¥1.00）', async () => {
    const draft: ReceiptDraft = {
      title: 'parity',
      items: [{ name: '立绘', qty: 1, priceYuan: 1.005, gift: false }],
      discountType: 'none',
      discountValue: 0,
      depositYuan: null,
      bottomNote: '',
      style: 'retro'
    }
    const wrapper = mountReceipt({ initialDraft: draft })
    await wrapper.vm.$nextTick()
    await wrapper.findAll('.rc-actions button')[1].trigger('click')
    const { text } = wrapper.emitted('copy-text')![0][0] as { text: string }
    expect(text.match(/¥1\.01/g)).toHaveLength(2) // 行额 + 合计
    expect(text).not.toContain('¥1.00')
  })
})
