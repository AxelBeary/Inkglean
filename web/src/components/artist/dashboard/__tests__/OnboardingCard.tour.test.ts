// REQ-045 开箱卡：真实路由、主动导览与关闭状态
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'

const h = vi.hoisted(() => ({
  getOnboarding: vi.fn(),
  dismissOnboarding: vi.fn(),
  track: vi.fn(),
  start: vi.fn(),
  hasSeen: vi.fn(),
  active: { value: false }
}))

vi.mock('../../../../api/index.js', () => ({
  artistApi: {
    getOnboarding: h.getOnboarding,
    dismissOnboarding: h.dismissOnboarding
  }
}))

vi.mock('../../../../utils/track.js', () => ({
  trackEvent: h.track
}))

vi.mock('../../../../composables/useTour', () => ({
  useTour: () => ({
    start: h.start,
    hasSeen: h.hasSeen,
    active: h.active
  })
}))

vi.mock('../../../../stores/artist', () => ({
  useArtistStore: () => ({ artistName: '小白' })
}))

import OnboardingCard from '../OnboardingCard.vue'

function mountCard() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: ['/', '/orders/new', '/artworks', '/tiers'].map(path => ({ path, component: {} }))
  })
  return mount(OnboardingCard, {
    global: {
      plugins: [router],
      mocks: { $t: (key: string, params?: { name?: string }) => key + (params?.name || '') },
      stubs: {
        'el-card': { template: '<section><slot name="header" /><slot /></section>' },
        'el-button': { template: '<button type="button"><slot /></button>' },
        'el-icon': true,
        CardHead: { template: '<div><slot name="extra" /></div>' }
      }
    }
  })
}

const OPEN_STATE = {
  dismissed: false,
  tasks: [
    { key: 'artwork', done: false },
    { key: 'tier', done: false },
    { key: 'share', done: false }
  ]
}

describe('OnboardingCard 开箱入口', () => {
  beforeEach(() => {
    h.getOnboarding.mockReset()
    h.dismissOnboarding.mockReset()
    h.track.mockClear()
    h.start.mockClear()
    h.hasSeen.mockReset()
    h.hasSeen.mockReturnValue(true)
    h.active.value = false
  })

  it('主动点击导览，已看过也能重启', async () => {
    h.getOnboarding.mockResolvedValue(OPEN_STATE)
    const wrapper = mountCard()
    await flushPromises()

    expect(wrapper.find('.ob-tour-btn').exists()).toBe(true)
    expect(wrapper.find('.ob-tour-btn').text()).toContain('onboarding.tourBtn')

    await wrapper.find('.ob-tour-btn').trigger('click')
    expect(h.start).toHaveBeenCalledTimes(1)
    expect(h.track).toHaveBeenCalledWith('tour_start')
  })

  it('首次进入不自动导览，带昵称欢迎，记一单直接到真实录单页', async () => {
    h.hasSeen.mockReturnValue(false)
    h.getOnboarding.mockResolvedValue(OPEN_STATE)
    const wrapper = mountCard()
    await flushPromises()
    expect(h.start).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('小白')
    expect(wrapper.findAll('a')).toHaveLength(1)
    await wrapper.get('a[href="/orders/new"]').trigger('click')
    await flushPromises()
    expect(wrapper.vm.$route.path).toBe('/orders/new')
    expect(h.track).toHaveBeenCalledWith('onboarding_view', { page: '/dashboard' })
  })

  it.each([['shop', '/tiers'], ['showcase', '/artworks']])('选择 %s 先告知公开风险，确认后才跳转', async (intent, path) => {
    h.getOnboarding.mockResolvedValue(OPEN_STATE)
    const wrapper = mountCard()
    await flushPromises()
    const button = wrapper.get('.ob-' + intent)
    await button.trigger('click')
    expect(button.attributes('aria-expanded')).toBe('true')
    expect(wrapper.vm.$route.path).toBe('/')
    expect(wrapper.get('.ob-notice').text()).toContain('onboarding.publicNotice')
    await button.trigger('click')
    expect(wrapper.find('.ob-notice').exists()).toBe(false)
    await button.trigger('click')
    await wrapper.get('a[href="' + path + '"]').trigger('click')
    await flushPromises()
    expect(wrapper.vm.$route.path).toBe(path)
    expect(h.dismissOnboarding).not.toHaveBeenCalled()
  })

  it('本次跳过不改变后端完成状态，重新进入仍能继续', async () => {
    h.getOnboarding.mockResolvedValue(OPEN_STATE)
    const wrapper = mountCard()
    await flushPromises()
    await wrapper.get('.ob-skip').trigger('click')
    expect(wrapper.find('.onboarding-card').exists()).toBe(false)
    expect(h.dismissOnboarding).not.toHaveBeenCalled()
    wrapper.unmount()
    const next = mountCard()
    await flushPromises()
    expect(next.find('.onboarding-card').exists()).toBe(true)
  })

  it('关闭失败保留卡片及选择，重试成功才隐藏并上报', async () => {
    h.getOnboarding.mockResolvedValue(OPEN_STATE)
    h.dismissOnboarding.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined)
    const wrapper = mountCard()
    await flushPromises()
    await wrapper.get('.ob-shop').trigger('click')
    await wrapper.get('.ob-dismiss').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('onboarding.dismissError')
    expect(wrapper.find('a[href="/tiers"]').exists()).toBe(true)
    expect(h.track).not.toHaveBeenCalledWith('onboarding_dismiss')
    await wrapper.get('.ob-dismiss').trigger('click')
    await flushPromises()
    expect(wrapper.find('.onboarding-card').exists()).toBe(false)
    expect(h.track).toHaveBeenCalledWith('onboarding_dismiss')
  })

  it('加载失败提示可重试', async () => {
    h.getOnboarding.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(OPEN_STATE)
    const wrapper = mountCard()
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('onboarding.loadError')
    await wrapper.get('.ob-retry').trigger('click')
    await flushPromises()
    expect(wrapper.find('a[href="/orders/new"]').exists()).toBe(true)
  })

  it('后端标记 dismissed / 必做项完成 → 卡片隐藏，不自动启动', async () => {
    h.hasSeen.mockReturnValue(false)
    h.getOnboarding.mockResolvedValue({
      dismissed: true,
      tasks: [{ key: 'artwork', done: false }, { key: 'tier', done: false }]
    })
    const wrapper = mountCard()
    await flushPromises()
    expect(wrapper.find('.ob-tour-btn').exists()).toBe(false)
    expect(h.start).not.toHaveBeenCalled()

    h.getOnboarding.mockResolvedValue({
      dismissed: false,
      tasks: [{ key: 'artwork', done: true }, { key: 'tier', done: true }]
    })
    const wrapperDone = mountCard()
    await flushPromises()
    expect(wrapperDone.find('.ob-tour-btn').exists()).toBe(false)
    expect(h.start).not.toHaveBeenCalled()
  })
})

// #145-13: 开张卡卸载后，仍在 await 的 load() 续体不得再启动全局导览（会把用户拉回仪表盘）
describe('#145-13 卸载与首请求竞态', () => {
  beforeEach(() => {
    h.getOnboarding.mockReset()
    h.track.mockClear()
    h.start.mockClear()
    h.hasSeen.mockReset()
    h.hasSeen.mockReturnValue(false)
    h.active.value = false
  })

  it('首请求未返回就卸载：请求回来后既不启动导览也不埋点', async () => {
    let resolveState: (v: unknown) => void = () => {}
    h.getOnboarding.mockImplementation(() => new Promise(res => { resolveState = res }))

    const wrapper = mountCard()
    await flushPromises()
    wrapper.unmount()

    resolveState(OPEN_STATE)
    await flushPromises()

    expect(h.start).not.toHaveBeenCalled()
    expect(h.track).not.toHaveBeenCalledWith('onboarding_view')
    expect(h.track).not.toHaveBeenCalled()
  })
})
