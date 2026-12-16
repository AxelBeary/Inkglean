// REQ-045 I13 · SelfDemoOrderWalkthrough —— 画师工作台自助演练单组件级测试
//
// 钉住验收口径：
//   ① 完整 5 步走通：选款填需求 → 下单回执 → 画师接单 → 推进制作 → 买家查单；
//   ② 演示标记醒目存在：常驻演练横幅 + DEMO- 前缀单号 + isDemo 硬标记；
//   ③ 退出清空：点「退出并清空演练」回到初始态、回执消失；
//   ④ 隔离红线：全程零 fetch / 零 localStorage / sessionStorage 写入。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'

vi.mock('vue-i18n', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string, params?: Record<string, unknown>) =>
        params && 'no' in params ? `${key}:${String(params.no)}` : key
    })
  }
})

import SelfDemoOrderWalkthrough from '../SelfDemoOrderWalkthrough.vue'
import {
  createDemoOrderModel,
  DEMO_ORDER_NO_PREFIX,
  DEMO_ORDER_ISOLATION
} from '../demoOrderModel'

/** 找到按文案（i18n 键）定位的按钮 */
function btnByText(wrapper: ReturnType<typeof mount>, key: string) {
  const found = wrapper.findAll('button').find(b => b.text().trim() === key)
  expect(found, `button "${key}" should exist`).toBeTruthy()
  return found!
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

/** 隔离红线兜底：本套测试跑完，两种存储都不得有任何写入 */
const storageSpies: { set: ReturnType<typeof vi.spyOn>; rm: ReturnType<typeof vi.spyOn> }[] = []
beforeEach(() => {
  for (const store of [window.localStorage, window.sessionStorage]) {
    const set = vi.spyOn(store, 'setItem')
    const rm = vi.spyOn(store, 'removeItem')
    set.mockClear()
    rm.mockClear()
    storageSpies.push({ set, rm })
  }
})

afterEach(() => {
  for (const s of storageSpies) {
    expect(s.set).not.toHaveBeenCalled()
    expect(s.rm).not.toHaveBeenCalled()
  }
  storageSpies.length = 0
})

describe('SelfDemoOrderWalkthrough：纯内存 5 步演练闭环', () => {
  it('TC-DEMO-01: 完整走通 5 步（选款→回执→接单→推进→买家查单），零 fetch / 零存储写入', async () => {
    const wrapper = mount(SelfDemoOrderWalkthrough)

    // 初始态：选款面板 + 常驻演练横幅
    expect(wrapper.find('.demo-banner-badge').text()).toBe('selfDemoOrder.modeBadge')
    expect(wrapper.find('.demo-sizes').exists()).toBe(true)

    // 步① 选款 + 填需求 → 提交
    await wrapper.find('[data-demo-size="half"]').trigger('click')
    const brief = wrapper.find('textarea')
    expect(brief.exists()).toBe(true)
    await brief.setValue('想约一只水母少女，蓝紫色调')
    await btnByText(wrapper, 'selfDemoOrder.submitBtn').trigger('click')

    // 步② 下单回执：DEMO- 前缀单号 + 隔离说明 + 需求回显
    expect(wrapper.find('.demo-order-no').text()).toContain(DEMO_ORDER_NO_PREFIX)
    expect(wrapper.find('.demo-receipt-brief').text()).toBe('想约一只水母少女，蓝紫色调')
    expect(wrapper.find('.demo-boundary').text()).toBe('selfDemoOrder.boundary')
    await btnByText(wrapper, 'selfDemoOrder.acceptBtn').trigger('click')

    // 步③ 画师接单 → 开始推进
    await btnByText(wrapper, 'selfDemoOrder.startProgressBtn').trigger('click')

    // 步④ 推进 4 个制作节点直到完稿
    for (let i = 0; i < 4; i++) {
      await btnByText(wrapper, 'selfDemoOrder.progressBtn').trigger('click')
    }
    expect(wrapper.find('.demo-stage-live').text()).toBe('selfDemoOrder.progressDone')
    expect(btnByText(wrapper, 'selfDemoOrder.progressBtn').attributes('disabled')).toBeDefined()

    // 步⑤ 买家视角查单：单号仍在、完成提示在
    await btnByText(wrapper, 'selfDemoOrder.trackEntryBtn').trigger('click')
    expect(wrapper.find('.demo-panel-title').text()).toBe('selfDemoOrder.trackTitle')
    expect(wrapper.find('.demo-order-no-line').text()).toContain(DEMO_ORDER_NO_PREFIX)
    expect(wrapper.find('.demo-finish').text()).toBe('selfDemoOrder.trackFinish')

    // 隔离红线：全程零网络、零存储
    expect(vi.mocked(fetch)).not.toHaveBeenCalled()
  })

  it('TC-DEMO-02: 未选档位点提交 → 软提示，不进回执', async () => {
    const wrapper = mount(SelfDemoOrderWalkthrough)
    await btnByText(wrapper, 'selfDemoOrder.submitBtn').trigger('click')
    expect(wrapper.find('.demo-error').text()).toBe('selfDemoOrder.sizeRequired')
    expect(wrapper.find('.demo-order-no').exists()).toBe(false)
  })

  it('TC-DEMO-03: 退出清空——回执、档位、需求、节点全部归零，回到初始态', async () => {
    const wrapper = mount(SelfDemoOrderWalkthrough)

    // 走到中段再退出（保证清的是「有状态」的演练）
    await wrapper.find('[data-demo-size="full"]').trigger('click')
    await btnByText(wrapper, 'selfDemoOrder.submitBtn').trigger('click')
    await btnByText(wrapper, 'selfDemoOrder.acceptBtn').trigger('click')
    await btnByText(wrapper, 'selfDemoOrder.startProgressBtn').trigger('click')
    await btnByText(wrapper, 'selfDemoOrder.progressBtn').trigger('click')
    expect(wrapper.find('.demo-stage-live').exists()).toBe(true)

    // 顶部常驻退出按钮
    await btnByText(wrapper, 'selfDemoOrder.exit').trigger('click')

    expect(wrapper.find('.demo-exit-note').text()).toBe('selfDemoOrder.exitDone')
    expect(wrapper.find('.demo-sizes').exists()).toBe(true)
    expect(wrapper.find('.demo-order-no').exists()).toBe(false)
    expect(wrapper.find('.demo-order-no-line').exists()).toBe(false)
    // 档位回到未选中
    expect(wrapper.findAll('.demo-size').every(b => !b.classes().includes('is-on'))).toBe(true)

    // 清空后可重新完整走一遍（状态机确实复位）
    await wrapper.find('[data-demo-size="avatar"]').trigger('click')
    await btnByText(wrapper, 'selfDemoOrder.submitBtn').trigger('click')
    expect(wrapper.find('.demo-order-no').text()).toContain(DEMO_ORDER_NO_PREFIX)
  })

  it('TC-DEMO-04: 模型层隔离硬标记——isDemo / 单号前缀 / 不占名额、不发通知、不计数', () => {
    expect(DEMO_ORDER_ISOLATION.isDemo).toBe(true)
    expect(DEMO_ORDER_ISOLATION.orderNoPrefix).toBe('DEMO-')
    expect(DEMO_ORDER_ISOLATION.noQueueQuota).toBe(true)
    expect(DEMO_ORDER_ISOLATION.noNotification).toBe(true)
    expect(DEMO_ORDER_ISOLATION.notCountedInto).toEqual(['realOrders', 'income', 'stats'])

    const model = createDemoOrderModel()
    expect(model.phase.value).toBe('select')
    expect(model.receipt.value).toBeNull()
    expect(model.currentStageIndex.value).toBe(-1)
  })

  it('TC-DEMO-05: 状态机越阶拒绝——未选款不可提交、越阶段不可推进', () => {
    const model = createDemoOrderModel()
    expect(model.submit()).toBe(false) // 未选档位
    model.selectSize('avatar')
    expect(model.submit()).toBe(true)
    expect(model.submit()).toBe(false) // 已不在 select 阶段
    expect(model.advance()).toBe(false) // 还没进入 progress
    model.accept()
    model.startProgress()
    for (let i = 0; i < 4; i++) expect(model.advance()).toBe(true)
    expect(model.advance()).toBe(false) // 完稿后拒绝推进
    model.goTrack()
    expect(model.phase.value).toBe('track')
    model.exitAndReset()
    expect(model.phase.value).toBe('select')
    expect(model.receipt.value).toBeNull()
    expect(model.selectedSizeId.value).toBeNull()
    expect(model.currentStageIndex.value).toBe(-1)
  })

  it('TC-DEMO-06: 每次演练单号独立生成（重复演练不串单）', () => {
    const model = createDemoOrderModel()
    model.selectSize('half')
    model.submit()
    const first = model.receipt.value?.orderNo
    model.exitAndReset()
    model.selectSize('half')
    model.submit()
    expect(model.receipt.value?.orderNo).toContain(DEMO_ORDER_NO_PREFIX)
    expect(model.receipt.value?.orderNo).not.toBe(first)
  })
})
