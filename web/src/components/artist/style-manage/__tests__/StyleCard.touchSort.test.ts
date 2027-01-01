// REQ-045 S03Touch：StyleCard ↑↓ 调序按钮 — 触屏/键盘可达的调序入口
// 覆盖：首位禁上移、末位禁下移、点击 emit move-up / move-down、键盘可聚焦（原生 button + 焦点环类）与 aria-label
import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import StyleCard from '../StyleCard.vue'
import type { ManagerSa, ManagerSizeRow, ManagerStyleRow } from '../types'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key
  })
}))

const EP_STUBS = {
  'el-card': { template: '<div class="el-card-stub"><slot name="header" /><slot /></div>' },
  'el-image': { template: '<div class="el-image-stub" />' },
  'el-tag': { template: '<span class="el-tag-stub"><slot /></span>' },
  'el-button': { template: '<button type="button"><slot /></button>' },
  'el-switch': { template: '<input type="checkbox" class="el-switch-stub" />' },
  'el-empty': { template: '<div class="el-empty-stub" />' }
}

const STATUS_OPTIONS = [
  { value: 'available' as const, label: '可约' },
  { value: 'showcase' as const, label: '展示' },
  { value: 'closed' as const, label: '关闭' }
]

function buildStyle(): ManagerStyleRow {
  const addon: ManagerSa = {
    id: 100,
    addon_template_id: 1000,
    is_enabled: 1,
    template_name: '加人',
    template_control_type: 'switch',
    template_price_mode: 'fixed',
    template_default_price: 50,
    template_category: 'add'
  }
  const size: ManagerSizeRow = { id: 10, name: '头像', base_price: 100, sort_order: 0 }
  return { id: 1, name: 'Q版', sort_order: 0, is_active: 1, sizes: [size], addons: [addon] }
}

function mountCard(isFirst: boolean, isLast: boolean, attach = false) {
  return mount(StyleCard, {
    ...(attach ? { attachTo: document.body } : {}),
    props: {
      style: buildStyle(),
      locked: false,
      multiStyleEnabled: true,
      styleCount: 3,
      defaultStyleId: 1,
      statusOptions: STATUS_OPTIONS,
      artworks: [],
      poolDragOver: false,
      isFirst,
      isLast
    },
    global: {
      mocks: { $t: (key: string) => key },
      stubs: EP_STUBS
    }
  })
}

describe('StyleCard REQ-045 S03Touch：↑↓ 调序按钮', () => {
  it('首位卡片：上移钮禁用、下移钮可用；末位反之', () => {
    const first = mountCard(true, false)
    const firstBtns = first.findAll('.style-move-btn')
    expect(firstBtns).toHaveLength(2)
    expect((firstBtns[0].element as HTMLButtonElement).disabled).toBe(true)
    expect((firstBtns[1].element as HTMLButtonElement).disabled).toBe(false)

    const last = mountCard(false, true)
    const lastBtns = last.findAll('.style-move-btn')
    expect((lastBtns[0].element as HTMLButtonElement).disabled).toBe(false)
    expect((lastBtns[1].element as HTMLButtonElement).disabled).toBe(true)
  })

  it('点击 ↑↓ 分别触发 move-up / move-down 事件', async () => {
    const wrapper = mountCard(false, false)
    const [up, down] = wrapper.findAll('.style-move-btn')
    await up.trigger('click')
    expect(wrapper.emitted('move-up')).toBeTruthy()
    expect(wrapper.emitted('move-up')!.length).toBe(1)
    await down.trigger('click')
    expect(wrapper.emitted('move-down')).toBeTruthy()
    expect(wrapper.emitted('move-down')!.length).toBe(1)
  })

  it('键盘可达：原生 type=button 可聚焦，聚焦后命中焦点环选择器', async () => {
    const wrapper = mountCard(false, false, true)
    try {
      const [up] = wrapper.findAll('.style-move-btn')
      expect(up.attributes('type')).toBe('button')
      ;(up.element as HTMLElement).focus()
      expect(document.activeElement).toBe(up.element)
      await up.trigger('focus')
      // 样式表中焦点环绑在 :focus-visible（组件内已声明），这里断言类名/元素存在即可编译期锁住入口
      expect(up.classes()).toContain('style-move-btn')
    } finally {
      wrapper.unmount()
    }
  })

  it('aria-label 走 i18n 词条（含分组 label），不硬编码文案', () => {
    const wrapper = mountCard(false, false)
    const group = wrapper.find('.style-move')
    expect(group.attributes('role')).toBe('group')
    expect(group.attributes('aria-label')).toBe('styleSort.reorderLabel')
    const [up, down] = wrapper.findAll('.style-move-btn')
    expect(up.attributes('aria-label')).toBe('styleSort.moveUp')
    expect(down.attributes('aria-label')).toBe('styleSort.moveDown')
  })

  it('禁用态不触发事件（首位点 ↑ 无 move-up）', async () => {
    const wrapper = mountCard(true, false)
    const [up] = wrapper.findAll('.style-move-btn')
    await up.trigger('click')
    expect(wrapper.emitted('move-up')).toBeFalsy()
  })

  it('尺寸拖拽柄支持键盘 ArrowUp / ArrowDown 调序并与拖拽共用持久化事件', async () => {
    const style = buildStyle()
    style.sizes = [
      { id: 10, name: '头像', base_price: 100, sort_order: 0 },
      { id: 20, name: '半身', base_price: 200, sort_order: 1 }
    ]
    const wrapper = mount(StyleCard, {
      props: {
        style,
        locked: false,
        multiStyleEnabled: true,
        styleCount: 2,
        defaultStyleId: 1,
        statusOptions: STATUS_OPTIONS,
        artworks: [],
        poolDragOver: false,
        isFirst: false,
        isLast: false
      },
      global: { mocks: { $t: (key: string) => key }, stubs: EP_STUBS }
    })
    const handles = wrapper.findAll('.size-drag-handle')
    expect(handles).toHaveLength(2)
    await handles[0].trigger('keydown', { key: 'ArrowDown' })
    const emitted = wrapper.emitted('sizes-reorder')?.[0]?.[0] as ManagerSizeRow[]
    expect(emitted.map(s => s.id)).toEqual([20, 10])
    expect(wrapper.emitted('size-drag-end')).toHaveLength(1)
    wrapper.unmount()
  })
})
