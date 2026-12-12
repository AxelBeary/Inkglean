import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { ElInput, ElRadioButton, ElRadioGroup } from 'element-plus'
import OrderList from '../OrderList.vue'

const { getOrders, route } = vi.hoisted(() => ({
  getOrders: vi.fn(),
  route: { query: {} as { status?: string } }
}))
vi.mock('../../../api/index', () => ({ artistApi: { getOrders } }))
vi.mock('vue-router', () => ({ useRoute: () => route, useRouter: () => ({}) }))

const memoryKey = 'orderlist_filter_memory'
const rows = [
  { id: 1, order_no: 'A01', client_name: 'Alice', status: 'wip' },
  { id: 2, order_no: 'B02', client_name: 'Bob', status: 'wip' },
  { id: 3, order_no: 'C03', client_name: 'Cara', status: 'delivered' }
].map(row => ({ ...row, priority: 'medium', created_at: '2026-12-01 10:00' }))
const all = { items: rows, total: rows.length }

function pendingPage() {
  let resolve!: (page: typeof all) => void
  const promise = new Promise<typeof all>(done => { resolve = done })
  return { promise, resolve }
}

function mountList() {
  // 原生单选需连接 document，才能复现点击已选项时不发 change 的行为。
  const wrapper = mount(OrderList, {
    attachTo: document.body,
    global: {
      components: { ElInput, ElRadioButton, ElRadioGroup },
      mocks: { $t: (key: string) => key },
      stubs: {
        'router-link': { template: '<a><slot /></a>' },
        'el-table': true, 'el-table-column': true, 'el-pagination': true,
        'el-button': true, 'el-progress': true, 'el-image': true, 'el-tag': true,
        InkEmpty: true, HySkeleton: true, Search: true
      }
    }
  })
  return {
    wrapper,
    input: wrapper.get('input.el-input__inner'),
    orderNos: () => wrapper.findAll('.order-card-no').map(card => card.text()),
    hasProgress: () => wrapper.find('.fetch-progress').exists(),
    async select(status: string) {
      wrapper.get<HTMLInputElement>(`input[type="radio"][value="${status}"]`).element.click()
      await flushPromises()
    }
  }
}

enableAutoUnmount(afterEach)
beforeEach(() => {
  route.query = { status: 'active' }
  getOrders.mockReset().mockResolvedValue(all)
})
afterEach(() => {
  vi.useRealTimers()
  localStorage.removeItem(memoryKey)
})

describe('OrderList 复合筛选与请求切换', () => {
  it('输入等待期旧请求完成时，仍按新词请求并只显示匹配订单', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const first = pendingPage()
    getOrders.mockResolvedValue({ items: [rows[1]], total: 1 }).mockReturnValueOnce(first.promise)
    const list = mountList()
    await list.input.setValue('Bob')
    first.resolve(all)
    await flushPromises()
    expect(getOrders).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(300)
    expect(getOrders).toHaveBeenLastCalledWith(undefined, expect.objectContaining({ q: 'Bob', page: 1 }))
    expect(list.orderNos()).toEqual(['B02'])
  })

  it('切到待确认后，过期首屏不能重建进度或请求第二页', async () => {
    const first = pendingPage()
    getOrders.mockReturnValueOnce(first.promise).mockResolvedValue({ items: [], total: 0 })
    const list = mountList()
    await list.select('pending')
    expect(getOrders).toHaveBeenLastCalledWith('pending', expect.objectContaining({ page: 1 }))
    first.resolve({ items: rows, total: 201 })
    await flushPromises()
    expect(list.hasProgress()).toBe(false)
    expect(getOrders).toHaveBeenCalledTimes(2)
    expect(list.orderNos()).toEqual([])
  })

  it('输入新词立即撤下旧进度，迟到的第二页不能续拉第三页', async () => {
    const second = pendingPage()
    getOrders.mockResolvedValueOnce({ items: rows, total: 401 }).mockReturnValueOnce(second.promise)
    const list = mountList()
    await flushPromises()
    expect(list.hasProgress()).toBe(true)
    await list.input.setValue('Bob')
    expect(list.hasProgress()).toBe(false)
    second.resolve({ items: rows, total: 401 })
    await flushPromises()
    expect(getOrders).toHaveBeenCalledTimes(2)
  })

  it('卸载后不再续拉', async () => {
    const first = pendingPage()
    getOrders.mockReturnValueOnce(first.promise)
    const list = mountList()
    list.wrapper.unmount()
    first.resolve({ items: rows, total: 201 })
    await flushPromises()
    expect(getOrders).toHaveBeenCalledTimes(1)
  })

  it.each(['active', 'completed', 'memory'])('%s 复合筛选单击全部即清除记忆并显示所有状态', async source => {
    if (source === 'memory') {
      route.query = {}
      localStorage.setItem(memoryKey, JSON.stringify({ filter: '', composite: 'active' }))
    } else route.query.status = source
    const list = mountList()
    await flushPromises()
    expect(list.orderNos()).toEqual(source === 'completed' ? ['C03'] : ['A01', 'B02'])
    await list.select('')
    expect(list.orderNos()).toEqual(['A01', 'B02', 'C03'])
    expect(getOrders).toHaveBeenCalledTimes(2)
    expect(getOrders).toHaveBeenLastCalledWith(undefined, expect.objectContaining({ page: 1 }))
    expect(JSON.parse(localStorage.getItem(memoryKey)!)).toEqual({ filter: '', composite: '' })
  })
})
