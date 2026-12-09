// #145-11 回归：清账提示的显示条件与复位时机
// 覆盖：① 撕页 820ms 后沉底区清空，「已清账」提示必须真的显示（旧实现提示写在沉底模板内，
//          同一回调先清空 sunkRows → 条件立即变假，提示永远不出现）；
//        ② 之后又有新行沉底 → 旧提示必须复位，不得错误地挂在新沉底行下面。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

interface TodoTestItem {
  id: number
  orderNo: string
  clientName: string
  status: string
  deadline: string | null
  tag: string
  version?: number | null
}

const h = vi.hoisted(() => ({
  getDashboardTodo: vi.fn(),
  updateStatus: vi.fn(),
  push: vi.fn()
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: h.push })
}))

vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
}))

vi.mock('../../../../api/index.js', () => ({
  artistApi: {
    getDashboardTodo: h.getDashboardTodo,
    updateStatus: h.updateStatus
  }
}))

vi.mock('../../../../utils/datetime.js', () => ({
  formatDateTime: (s: string) => s || ''
}))

vi.mock('../../../../utils/money.js', () => ({
  formatCents: (c: number) => String(c)
}))

import LedgerTodo from '../LedgerTodo.vue'

/** 一段足以跑完 820ms 撕页动画的真实等待（本文件不用假定时器：fake timers 与 flushPromises 混用易互相卡住） */
function wait(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function makeItem(id: number): TodoTestItem {
  return {
    id,
    orderNo: `A-${id}`,
    clientName: `客户${id}`,
    status: 'wip',
    deadline: null,
    tag: '进行中',
    version: 1
  }
}

async function mountLedger(items: TodoTestItem[]) {
  h.getDashboardTodo.mockResolvedValue({ items })
  const wrapper = mount(LedgerTodo, { props: { monthCents: null } })
  await flushPromises()
  await wrapper.vm.$nextTick()
  return wrapper
}

beforeEach(() => {
  h.getDashboardTodo.mockReset()
  h.updateStatus.mockReset()
  h.updateStatus.mockResolvedValue({})
  h.push.mockReset()
})

describe('#145-11 清账提示', () => {
  it('撕页后沉底区清空，「已清账」提示仍然显示', async () => {
    const wrapper = await mountLedger([makeItem(1)])

    // 完成一行 → 沉底
    await wrapper.find('.r-btn').trigger('click')
    await flushPromises()
    expect(wrapper.find('.row.sunk').exists()).toBe(true)
    expect(wrapper.find('.settled-note').exists()).toBe(false)

    // 撕页
    await wrapper.find('.settle-btn').trigger('click')
    await wait(900)
    await wrapper.vm.$nextTick()

    expect(wrapper.find('.row.sunk').exists()).toBe(false)
    expect(wrapper.find('.settled-note').exists()).toBe(true)
    expect(wrapper.find('.settled-note').text()).toBe('dashboard.ledgerSettled')

    wrapper.unmount()
  })

  it('新一轮有行沉底 → 旧的「已清账」提示复位，不挂在新沉底行下', async () => {
    const wrapper = await mountLedger([makeItem(1), makeItem(2)])

    await wrapper.find('.r-btn').trigger('click')
    await flushPromises()
    await wrapper.find('.settle-btn').trigger('click')
    await wait(900)
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.settled-note').exists()).toBe(true)

    // 再完成一行 → 又攒了一叠待撕的纸，上一轮的提示必须消失
    await wrapper.find('.r-btn').trigger('click')
    await flushPromises()
    expect(wrapper.find('.row.sunk').exists()).toBe(true)
    expect(wrapper.find('.settled-note').exists()).toBe(false)

    wrapper.unmount()
  })
})
