// PaymentPanel 撤销按钮防连击测试（R-4）
// 覆盖：撤销在途（revokeSubmitting=true）时按钮 loading+disabled，恢复后重新可点；
//       负数（退款）流水不显示撤销按钮；点击撤销按钮向父级 emit revoke
import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

import PaymentPanel from '../PaymentPanel.vue'

function makeProps(overrides: Record<string, unknown> = {}) {
  return {
    payments: [
      { id: 1, created_at: '2026-08-01 10:00', amount_cents: 5000, note: '定金' },
      { id: 2, created_at: '2026-08-02 10:00', amount_cents: -1000, note: '撤销' }
    ],
    paymentsLoading: false,
    poolPaidCents: 4000,
    poolFinalCents: 10000,
    poolRemainingCents: 6000,
    poolOverpaidCents: 0,
    poolPercent: 40,
    installmentRefs: [],
    isTerminal: false,
    revokeSubmitting: false,
    ...overrides
  }
}

function mountPanel(overrides: Record<string, unknown> = {}) {
  return mount(PaymentPanel, {
    props: makeProps(overrides),
    global: {
      mocks: {
        $t: (key: string, params?: unknown) => (params ? `${key}:${JSON.stringify(params)}` : key),
        $tm: (key: string) => [key]
      },
      stubs: {
        'el-card': { template: '<div><slot /><slot name="header" /></div>' },
        'el-button': {
          name: 'ElButtonStub',
          props: ['disabled', 'loading'],
          template: '<button :disabled="disabled" :loading="loading" v-bind="$attrs"><slot /></button>'
        },
        'el-progress': { template: '<div />' },
        'el-tag': { template: '<span><slot /></span>' }
      }
    }
  })
}

describe('PaymentPanel 撤销防连击（R-4）', () => {
  it('撤销按钮默认可点（无 loading/disabled）', () => {
    const wrapper = mountPanel()
    const buttons = wrapper.findAllComponents({ name: 'ElButtonStub' })
    const btn = buttons.find(b => b.text() === 'orderDetail.payRevoke')
    expect(btn!.exists()).toBe(true)
    expect(btn!.props('disabled')).toBe(false)
    expect(btn!.props('loading')).toBe(false)
  })

  it('revokeSubmitting=true → 撤销按钮 loading+disabled', () => {
    const wrapper = mountPanel({ revokeSubmitting: true })
    const btn = wrapper.findAllComponents({ name: 'ElButtonStub' }).find(b => b.text() === 'orderDetail.payRevoke')
    expect(btn!.props('disabled')).toBe(true)
    expect(btn!.props('loading')).toBe(true)
  })

  it('请求完成后（revokeSubmitting=false）→ 按钮恢复可点', async () => {
    const wrapper = mountPanel({ revokeSubmitting: true })
    await wrapper.setProps({ revokeSubmitting: false })
    const btn = wrapper.findAllComponents({ name: 'ElButtonStub' }).find(b => b.text() === 'orderDetail.payRevoke')
    expect(btn!.props('disabled')).toBe(false)
    expect(btn!.props('loading')).toBe(false)
  })

  it('负数（退款）流水不显示撤销按钮', () => {
    const wrapper = mountPanel()
    const revokeBtns = wrapper.findAllComponents({ name: 'ElButtonStub' }).filter(b => b.text() === 'orderDetail.payRevoke')
    expect(revokeBtns).toHaveLength(1) // 只有正数 5000 那笔
  })

  it('点击撤销按钮 → 向父级 emit revoke 并携带该笔流水', async () => {
    const wrapper = mountPanel()
    const btn = wrapper.findAllComponents({ name: 'ElButtonStub' }).find(b => b.text() === 'orderDetail.payRevoke')
    await btn!.find('button').trigger('click')
    const emitted = wrapper.emitted('revoke')
    expect(emitted).toHaveLength(1)
    expect(emitted![0][0]).toMatchObject({ id: 1, amount_cents: 5000 })
  })
})

// PR #26 跟进：节点待收改走 forwardFill 后，负尾款带内场景（Σ含负 < paid < Σ正）
// 节点级差额会大于订单级待收。快捷收款只看节点差额就会在已收足的订单上递超收默认值。
describe('PaymentPanel 节点快捷收款按钮门控', () => {
  const NODE = [{ id: 7, name: '线稿', amountCents: 15000, paidCents: 12000, remainingCents: 3000, status: 'partial' }]

  function collectBtns(wrapper: ReturnType<typeof mountPanel>) {
    return wrapper.findAllComponents({ name: 'ElButtonStub' })
      .filter(b => b.text() === 'orderDetail.payNodeCollect')
  }

  it('订单级仍有待收 → 显示快捷收款', () => {
    const wrapper = mountPanel({ installmentRefs: NODE, poolRemainingCents: 1000 })
    expect(collectBtns(wrapper)).toHaveLength(1)
  })

  it('订单级已收足 → 不显示快捷收款（哪怕节点差额仍 > 0）', () => {
    const wrapper = mountPanel({
      installmentRefs: NODE,
      poolPaidCents: 12000,
      poolFinalCents: 10000,
      poolRemainingCents: 0,
      poolOverpaidCents: 2000
    })
    expect(collectBtns(wrapper)).toHaveLength(0)
  })

  // issue #54-2：差额行的括号收进词条（英文态才是半角），模板不许再硬编码全角括号
  it('差额行标点走词条，模板无全角括号', () => {
    const wrapper = mountPanel({ installmentRefs: NODE })
    const remain = wrapper.find('.pool-ref-remain')
    expect(remain.exists()).toBe(true)
    expect(remain.text()).toContain('orderDetail.payNodeRemainInParens')
    expect(remain.text()).not.toMatch(/[（）：]/)
  })
})

// issue #188-9：无偿订单（finalPriceCents == null）——画师端详情收款卡显示「无偿订单 / 无需收款」徽标，
// 不再把 null 当 0 显示成「已收 ¥0.00 / 应收 ¥0.00」+ 0% 进度条（看起来像漏收款）。
describe('PaymentPanel 无偿订单徽标（#188-9）', () => {
  it('freeOrder=true → 显示无偿徽标，金额汇总与进度条不渲染，也不出现 ¥0 金额', () => {
    const wrapper = mountPanel({ freeOrder: true, poolFinalCents: 0 })
    expect(wrapper.find('.pool-free-order').exists()).toBe(true)
    expect(wrapper.text()).toContain('orderDetail.freeOrder')
    expect(wrapper.text()).toContain('orderDetail.freeOrderHint')
    expect(wrapper.find('.pool-summary').exists()).toBe(false)
    // 徽标行本身不带金额（不显示 ¥0）
    expect(wrapper.find('.pool-free-order').text()).not.toContain('¥')
  })

  it('有价单（未传 freeOrder）→ 不显示无偿徽标，金额汇总照旧', () => {
    const wrapper = mountPanel()
    expect(wrapper.find('.pool-free-order').exists()).toBe(false)
    expect(wrapper.find('.pool-summary').exists()).toBe(true)
    expect(wrapper.text()).toContain('¥100.00')
  })
})
