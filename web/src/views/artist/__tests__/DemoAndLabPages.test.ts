// REQ-045 W6-Tools：自助演练单页 + 本地试样实验室页
// 覆盖：两页正常挂载、「返回工作台」链接、实验室双页签切换（含 aria 状态）。
// 口径对齐 Dashboard.workbenchMode.test.ts：vue-i18n 打桩返回键名，子组件打桩为占位节点，
// router-link 打桩为锚点（只验证 to 指向，不引入真路由）。
import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

vi.mock('../../../components/artist/demo-order/SelfDemoOrderWalkthrough.vue', () => ({
  default: { name: 'SelfDemoOrderWalkthrough', template: '<section class="stub-walkthrough" />' }
}))

vi.mock('../../../components/client/showcase-preview/ShowcaseSkeletonComparator.vue', () => ({
  default: { name: 'ShowcaseSkeletonComparator', template: '<section class="stub-comparator" />' }
}))

vi.mock('../../../components/client/showcase-preview/editor-controls/BlockEditorControlsProto.vue', () => ({
  default: { name: 'BlockEditorControlsProto', template: '<section class="stub-blockproto" />' }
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
  it('正常挂载：页面头 + 返回工作台 + 演练组件', () => {
    const wrapper = mountPage(DemoOrderPage)
    expect(wrapper.find('.stub-walkthrough').exists()).toBe(true)
    expect(wrapper.text()).toContain('menu.demoOrder')
  })

  it('「返回工作台」指向 /dashboard', () => {
    const wrapper = mountPage(DemoOrderPage)
    const links = wrapper.findAll('a')
    expect(links.some(a => a.attributes('href') === '/dashboard')).toBe(true)
    expect(wrapper.text()).toContain('showcaseLab.backToWorkbench')
  })
})

describe('ShowcaseLabPage（本地试样实验室）', () => {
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
    expect(wrapper.find('.stub-blockproto').exists()).toBe(false)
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
    expect(wrapper.find('.stub-comparator').exists()).toBe(false)
    expect(tabs[1].attributes('aria-selected')).toBe('true')
    expect(tabs[0].attributes('aria-selected')).toBe('false')

    await tabs[0].trigger('click')
    expect(wrapper.find('.stub-comparator').exists()).toBe(true)
    expect(wrapper.find('.stub-blockproto').exists()).toBe(false)
  })
})
