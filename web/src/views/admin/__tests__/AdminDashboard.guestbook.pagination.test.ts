// #188-1：AdminDashboard 留言删除后分页回收（回归）
// 缺陷形态：停在第 2 页删掉最后一条 → messagesPage 仍为 2，slice(10,20) 为空；
//           且分页条 v-if(>10) 变假整块消失 → 列表区域空白、无回第 1 页的控件。
// 修复后：删除后按剩余条数夹紧页码（至少 1 页），刚好一页也保留分页条。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import AdminDashboard from '../AdminDashboard.vue'

const h = vi.hoisted(() => ({
  getStats: vi.fn(),
  getArtists: vi.fn(),
  getMessages: vi.fn(),
  deleteMessage: vi.fn(),
  msgSuccess: vi.fn(),
  msgError: vi.fn(),
  confirm: vi.fn()
}))

vi.mock('../../../api/index.js', () => ({
  adminApi: {
    getStats: h.getStats,
    getArtists: h.getArtists,
    getMessages: h.getMessages,
    deleteMessage: h.deleteMessage
  }
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

vi.mock('../../../i18n/index.js', () => ({
  i18n: { global: { t: (key: string) => key } },
  setLocale: vi.fn()
}))

vi.mock('element-plus', () => ({
  ElMessage: { success: h.msgSuccess, error: h.msgError, warning: vi.fn() },
  ElMessageBox: { confirm: h.confirm }
}))

// el-pagination 必须是可驱动替身：现有 AdminDashboard.guestbook.test.ts 里它是未解析组件，
// v-model:current-page 永远不会回传事件，分页路径零覆盖。
const EP_STUBS = {
  'el-card': { template: '<div class="card-stub"><slot /><slot name="header" /></div>' },
  'el-table': { template: '<div class="table-stub"><slot /></div>' },
  'el-table-column': { template: '<div />' },
  'el-button': {
    inheritAttrs: false,
    template: '<button type="button" @click="$emit(\'click\')"><slot /></button>'
  },
  'el-tag': { template: '<span><slot /></span>' },
  'el-empty': { name: 'ElEmpty', template: '<div class="empty-stub" />' },
  'el-select': {
    name: 'ElSelect',
    props: ['modelValue'],
    emits: ['update:modelValue', 'change'],
    template: '<div class="select-stub"><slot /></div>'
  },
  'el-option': { template: '<div />' },
  'el-pagination': {
    name: 'ElPagination',
    props: ['currentPage', 'pageSize', 'total'],
    emits: ['update:current-page', 'current-change'],
    template: '<div class="pager-stub" :data-page="currentPage" :data-total="total" />'
  }
}

const mountedWrappers: ReturnType<typeof mount>[] = []

function mountPage() {
  const wrapper = mount(AdminDashboard, {
    global: {
      mocks: { $t: (key: string) => key },
      stubs: EP_STUBS,
      directives: { loading: { mounted() {}, updated() {} } }
    }
  })
  mountedWrappers.push(wrapper)
  return wrapper
}

function messageRow(id: number) {
  return {
    id,
    artist_id: 1,
    artist_name: 'Alice',
    nickname: '访客',
    content: `留言-${id}`,
    status: 'pending',
    created_at: '2026-08-01 10:00'
  }
}

beforeEach(() => {
  h.getStats.mockReset().mockResolvedValue({ artistCount: 1, orderCount: 0, activeOrders: 0 })
  h.getArtists.mockReset().mockResolvedValue([{ id: 1, name: 'Alice', subdomain: 'alice' }])
  h.getMessages.mockReset().mockResolvedValue(Array.from({ length: 11 }, (_, i) => messageRow(i + 1)))
  h.deleteMessage.mockReset().mockResolvedValue({})
  h.confirm.mockReset().mockResolvedValue('confirm')
  h.msgSuccess.mockReset()
  h.msgError.mockReset()
})

afterEach(() => {
  for (const wrapper of mountedWrappers.splice(0)) wrapper.unmount()
  vi.restoreAllMocks()
})

describe('#188-1 留言删除后分页回收', () => {
  it('11 条停第 2 页删唯一一条 → 回第 1 页、渲染 10 条、分页条仍在', async () => {
    const wrapper = mountPage()
    await flushPromises()

    // 默认第 1 页：10 行
    expect(wrapper.findAll('.gb-row')).toHaveLength(10)
    const pager = wrapper.getComponent({ name: 'ElPagination' })
    expect(pager.attributes('data-page')).toBe('1')
    expect(pager.attributes('data-total')).toBe('11')

    // 真实驱动页码到第 2 页（不是直接改内部状态）：第 11 条
    pager.vm.$emit('update:current-page', 2)
    await flushPromises()
    expect(wrapper.findAll('.gb-row')).toHaveLength(1)
    expect(wrapper.find('.pager-stub').attributes('data-page')).toBe('2')

    // 删掉第 2 页唯一一条
    await wrapper.find('.gb-row .gb-col--actions button').trigger('click')
    await flushPromises()

    expect(h.deleteMessage).toHaveBeenCalledWith(11)
    // 回第 1 页并渲染剩余 10 条（缺陷形态：0 行）
    expect(wrapper.find('.pager-stub').attributes('data-page')).toBe('1')
    expect(wrapper.findAll('.gb-row')).toHaveLength(10)
    // 分页条仍在且可继续点击（缺陷形态：>10 的 v-if 让整块消失）
    expect(wrapper.find('.pager').exists()).toBe(true)
    const totalAfter = Number(wrapper.find('.pager-stub').attributes('data-total'))
    expect(totalAfter).toBe(10)
  })
})
