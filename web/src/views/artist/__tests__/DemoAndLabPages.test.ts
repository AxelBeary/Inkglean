// REQ-045 W6-Tools：自助演练单页 + 本地试样实验室页
// 覆盖：两页正常挂载、「返回工作台」链接、实验室双页签切换（含 aria 状态）。
// 口径对齐 Dashboard.workbenchMode.test.ts：vue-i18n 打桩返回键名，子组件打桩为占位节点，
// router-link 打桩为锚点（只验证 to 指向，不引入真路由）。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const apiMock = vi.hoisted(() => ({
  getArtStyles: vi.fn(),
  getWorkflow: vi.fn(),
  getShowcase: vi.fn(),
  saveShowcaseDraft: vi.fn(),
  publishShowcase: vi.fn(),
  discardShowcaseDraft: vi.fn()
}))

vi.mock('../../../api/index', () => ({
  artistApi: apiMock
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

vi.mock('../../../components/artist/demo-order/SelfDemoOrderWalkthrough.vue', () => ({
  default: {
    name: 'SelfDemoOrderWalkthrough',
    props: ['customSizes', 'customStages'],
    template: '<section class="stub-walkthrough" />'
  }
}))

vi.mock('../../../components/client/showcase-preview/ShowcaseSkeletonComparator.vue', () => ({
  default: {
    name: 'ShowcaseSkeletonComparator',
    props: ['modelValue'],
    emits: ['update:modelValue'],
    template: '<section class="stub-comparator" />'
  }
}))

vi.mock('../../../components/client/showcase-preview/editor-controls/BlockEditorControlsProto.vue', () => ({
  default: {
    name: 'BlockEditorControlsProto',
    props: ['initialBlocks'],
    emits: ['change'],
    template: '<section class="stub-blockproto" />'
  }
}))

import DemoOrderPage from '../DemoOrderPage.vue'
import ShowcaseLabPage from '../ShowcaseLabPage.vue'

const ROUTER_LINK_STUB = {
  props: ['to'],
  template: '<a :href="typeof to === \'string\' ? to : to.path"><slot /></a>'
}

function mountPage(page: typeof DemoOrderPage | typeof ShowcaseLabPage) {
  return mount(page, {
    global: { stubs: { 'router-link': ROUTER_LINK_STUB } }
  })
}

describe('DemoOrderPage（自助演练单薄壳）', () => {
  beforeEach(() => {
    apiMock.getArtStyles.mockReset().mockResolvedValue([])
    apiMock.getWorkflow.mockReset().mockResolvedValue({ stages: [] })
    apiMock.getShowcase.mockReset().mockResolvedValue({ published: null, draft: null, hasDraft: false })
  })

  it('正常挂载：页面头 + 返回工作台 + 演练组件', async () => {
    const wrapper = mountPage(DemoOrderPage)
    await flushPromises()
    expect(wrapper.find('.stub-walkthrough').exists()).toBe(true)
    expect(wrapper.text()).toContain('menu.demoOrder')
  })

  it('「返回工作台」指向 /dashboard', () => {
    const wrapper = mountPage(DemoOrderPage)
    const links = wrapper.findAll('a')
    expect(links.some(a => a.attributes('href') === '/dashboard')).toBe(true)
    expect(wrapper.text()).toContain('showcaseLab.backToWorkbench')
  })

  it('只读加载画师真实档位与流程节点并透传给演练组件（跳过非 available 与停用画风）', async () => {
    apiMock.getArtStyles.mockResolvedValue([
      {
        id: 1, name: '厚涂', is_active: 1,
        sizes: [
          { id: 10, name: '胸像', base_price: 160, sort_order: 2, display_status: 'available' },
          { id: 11, name: '头像', base_price: 90, sort_order: 1, display_status: 'available' },
          { id: 12, name: '仅展示', base_price: 300, sort_order: 3, display_status: 'showcase' }
        ]
      },
      {
        id: 2, name: '停用画风', is_active: 0,
        sizes: [{ id: 20, name: '旧款', base_price: 50, sort_order: 1, display_status: 'available' }]
      }
    ])
    apiMock.getWorkflow.mockResolvedValue({
      stages: [
        { id: 2, name: '成图', sortOrder: 2 },
        { id: 1, name: '草图', sortOrder: 1 }
      ]
    })

    const wrapper = mountPage(DemoOrderPage)
    await flushPromises()
    const child = wrapper.findComponent({ name: 'SelfDemoOrderWalkthrough' })
    expect(child.props('customSizes')).toEqual([
      { id: 'size-11', label: '头像', price: 90 },
      { id: 'size-10', label: '胸像', price: 160 }
    ])
    expect(child.props('customStages')).toEqual([
      { id: 'stage-1', label: '草图' },
      { id: 'stage-2', label: '成图' }
    ])
  })
})

describe('ShowcaseLabPage（本地试样实验室）', () => {
  beforeEach(() => {
    apiMock.getShowcase.mockReset().mockResolvedValue({ published: null, draft: null, hasDraft: false })
    apiMock.saveShowcaseDraft.mockReset().mockResolvedValue({ published: null, draft: { v: 1, skeleton: 'brand', blocks: [] }, hasDraft: true })
    apiMock.publishShowcase.mockReset().mockResolvedValue({ published: { v: 1, skeleton: 'brand', blocks: [] }, draft: null, hasDraft: false })
    apiMock.discardShowcaseDraft.mockReset().mockResolvedValue({ published: null, draft: null, hasDraft: false })
  })

  it('正常挂载：页面头 + 醒目隔离提示 + 返回工作台', () => {
    const wrapper = mountPage(ShowcaseLabPage)
    expect(wrapper.find('.slp-notice').text()).toBe('showcaseLab.notice')
    expect(wrapper.text()).toContain('menu.showcaseLab')
    const links = wrapper.findAll('a')
    expect(links.some(a => a.attributes('href') === '/dashboard')).toBe(true)
  })

  it('默认展示「三种门面骨架对比」页签（骨架对比器挂载）', () => {
    const wrapper = mountPage(ShowcaseLabPage)
    expect(wrapper.find('.stub-comparator').exists()).toBe(true)
    expect(wrapper.find('[data-lab-panel="blocks"]').attributes('style')).toContain('display: none')
    const tabs = wrapper.findAll('button[role="tab"]')
    expect(tabs).toHaveLength(2)
    expect(tabs[0].attributes('aria-selected')).toBe('true')
    expect(tabs[1].attributes('aria-selected')).toBe('false')
  })

  it('点击第二页签切换到积木试玩，再点回骨架对比', async () => {
    const wrapper = mountPage(ShowcaseLabPage)
    const tabs = wrapper.findAll('button[role="tab"]')
    expect(tabs[1].text()).toBe('showcaseLab.tabBlocks')

    await tabs[1].trigger('click')
    expect(wrapper.find('.stub-blockproto').exists()).toBe(true)
    expect(wrapper.find('[data-lab-panel="skeletons"]').attributes('style')).toContain('display: none')
    expect(tabs[1].attributes('aria-selected')).toBe('true')
    expect(tabs[0].attributes('aria-selected')).toBe('false')

    await tabs[0].trigger('click')
    expect(wrapper.find('.stub-comparator').exists()).toBe(true)
    expect(wrapper.find('[data-lab-panel="blocks"]').attributes('style')).toContain('display: none')
  })

  it('支持保存门面草稿与发布线上门面', async () => {
    const wrapper = mountPage(ShowcaseLabPage)
    await flushPromises()
    const saveBtn = wrapper.findAll('.slp-action').find(b => b.text().trim() === 'showcaseEditor.saveDraft')!
    await saveBtn.trigger('click')
    await flushPromises()
    expect(apiMock.saveShowcaseDraft).toHaveBeenCalledTimes(1)

    const pubBtn = wrapper.findAll('.slp-action').find(b => b.text().trim() === 'showcaseEditor.publish')!
    await pubBtn.trigger('click')
    await flushPromises()
    expect(apiMock.publishShowcase).toHaveBeenCalledTimes(1)
  })
})
