import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import DemoOrderPage from '../DemoOrderPage.vue'
import SelfDemoOrderWalkthrough from '../../../components/artist/demo-order/SelfDemoOrderWalkthrough.vue'

const api = vi.hoisted(() => ({ getArtStyles: vi.fn(), getWorkflow: vi.fn() }))
vi.mock('../../../api/index', () => ({ artistApi: api }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

function mountPage() {
  return mount(DemoOrderPage, { global: { stubs: { RouterLink: { template: '<a><slot /></a>' } } } })
}

describe('DemoOrderPage 配置加载期间的演练隔离', () => {
  it('真实档位和流程就绪后才允许开始，避免已提交的示例回执被晚到配置改空', async () => {
    let resolveStyles!: (value: unknown) => void
    let resolveWorkflow!: (value: unknown) => void
    api.getArtStyles.mockImplementationOnce(() => new Promise(resolve => { resolveStyles = resolve }))
    api.getWorkflow.mockImplementationOnce(() => new Promise(resolve => { resolveWorkflow = resolve }))
    const wrapper = mountPage()
    expect(wrapper.findComponent(SelfDemoOrderWalkthrough).exists()).toBe(false)
    expect(wrapper.find('[role="status"]').text()).toBe('common.loading')
    resolveStyles([{ id: 1, name: '厚涂', is_active: 1, sizes: [{ id: 10, name: '真实档位', base_price: 90, sort_order: 1, display_status: 'available' }] }])
    await flushPromises()
    expect(wrapper.findComponent(SelfDemoOrderWalkthrough).exists()).toBe(false)
    resolveWorkflow({ stages: [{ id: 1, name: '真实节点', sortOrder: 1 }] })
    await flushPromises()
    expect(wrapper.findComponent(SelfDemoOrderWalkthrough).exists()).toBe(true)
    await wrapper.get('[data-demo-size="size-10"]').trigger('click')
    await wrapper.findAll('button').find(button => button.text() === 'selfDemoOrder.submitBtn')!.trigger('click')
    expect(wrapper.get('.demo-receipt').text()).toContain('真实档位')
    wrapper.unmount()
  })

  it('只读预取失败后仍可使用完整内置示例演练', async () => {
    api.getArtStyles.mockRejectedValueOnce(new Error('offline'))
    api.getWorkflow.mockRejectedValueOnce(new Error('offline'))
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.findComponent(SelfDemoOrderWalkthrough).exists()).toBe(true)
    await wrapper.get('[data-demo-size="avatar"]').trigger('click')
    await wrapper.findAll('button').find(button => button.text() === 'selfDemoOrder.submitBtn')!.trigger('click')
    expect(wrapper.get('.demo-receipt').text()).toContain('selfDemoOrder.sizeAvatar')
    wrapper.unmount()
  })
})
