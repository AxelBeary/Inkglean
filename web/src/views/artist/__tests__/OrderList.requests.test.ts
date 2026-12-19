import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { ElInput, ElRadioButton, ElRadioGroup, ElTable, ElTableColumn } from 'element-plus'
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

function mountList(realTable = false) {
  // 原生单选需连接 document，才能复现点击已选项时不发 change 的行为。
  const wrapper = mount(OrderList, {
    attachTo: document.body,
    global: {
      components: { ElInput, ElRadioButton, ElRadioGroup },
      mocks: { $t: (key: string) => key },
      stubs: {
        'router-link': { template: '<a><slot /></a>' },
        'el-table': realTable ? ElTable : true, 'el-table-column': realTable ? ElTableColumn : true, 'el-pagination': true,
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
  it('复合筛选正确选中，切换时保留旧行直到请求完成', async () => {
    const list = mountList()
    await flushPromises()
    expect(list.wrapper.get<HTMLInputElement>('input[value="active"]').element.checked).toBe(true)
    const request = pendingPage()
    getOrders.mockReturnValueOnce(request.promise)
    await list.select('pending')
    expect(list.orderNos()).toEqual(['A01', 'B02'])
    expect(list.wrapper.find('.order-skeleton-rows').exists()).toBe(false)
    request.resolve({ items: [], total: 0 })
    await flushPromises()
    expect(list.wrapper.find('.ol-empty').exists()).toBe(true)
  })

  it('清空后只发起一次查询，输入事件不会再次刷新', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const list = mountList()
    await list.input.setValue('Bob')
    await vi.advanceTimersByTimeAsync(300)
    getOrders.mockClear()
    await list.input.trigger('focus')
    await list.wrapper.get('.el-input__clear').trigger('click')
    await vi.advanceTimersByTimeAsync(350)
    expect(getOrders).toHaveBeenCalledTimes(1)
    expect(getOrders).toHaveBeenCalledWith(undefined, expect.objectContaining({ q: undefined }))
  })

  it('筛选失败隐藏旧行和分页，原条件可直接重试', async () => {
    const list = mountList()
    await flushPromises()
    getOrders.mockRejectedValueOnce(new Error('offline'))
    await list.select('pending')
    expect(list.orderNos()).toEqual([])
    expect(list.wrapper.find('el-pagination-stub').exists()).toBe(false)
    getOrders.mockResolvedValueOnce({ items: [], total: 0 })
    await list.wrapper.get('.ol-retry').trigger('click')
    await flushPromises()
    expect(getOrders).toHaveBeenCalledTimes(3)
    expect(getOrders).toHaveBeenLastCalledWith('pending', expect.objectContaining({ page: 1 }))
    expect(list.wrapper.find('.ol-retry').exists()).toBe(false)
  })

  it('优先级只支持高到低，再次点击恢复时间排序并清除箭头', async () => {
    route.query = {}
    const list = mountList(true)
    await flushPromises()
    const heading = () => list.wrapper.findAll('th').find(th => th.text().includes('orderList.colPriority'))!
    await heading().trigger('click')
    await flushPromises()
    expect(getOrders).toHaveBeenLastCalledWith(undefined, expect.objectContaining({ sort: 'priority' }))
    expect(heading().classes()).toContain('descending')
    await heading().trigger('click')
    await flushPromises()
    expect(getOrders).toHaveBeenLastCalledWith(undefined, expect.objectContaining({ sort: undefined }))
    expect(heading().classes()).not.toContain('descending')
    expect(heading().classes()).not.toContain('ascending')
  })

  it('两次点击创建时间表头，先升序后降序且方向可见', async () => {
    route.query = {}
    const list = mountList(true)
    await flushPromises()
    const heading = () => list.wrapper.findAll('th').find(th => th.text().includes('orderList.colTime'))!
    await heading().trigger('click')
    await flushPromises()
    expect(getOrders).toHaveBeenLastCalledWith(undefined, expect.objectContaining({ sort: 'time_asc' }))
    expect(heading().classes()).toContain('ascending')
    await heading().trigger('click')
    await flushPromises()
    expect(getOrders).toHaveBeenLastCalledWith(undefined, expect.objectContaining({ sort: undefined }))
    expect(heading().classes()).toContain('descending')
  })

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
