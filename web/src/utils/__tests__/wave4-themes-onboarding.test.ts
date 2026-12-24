// Wave 4 回归测试：6 套工作台主题预设 + 3 套布局预设 + 开箱卡演练入口 + 演练单真实档位/节点透传
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount, flushPromises } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import { useThemeStore } from '../../stores/theme'
import { WORKBENCH_THEMES, WORKBENCH_LAYOUT_PRESETS } from '../../constants/workbenchThemes'
import WorkbenchThemePicker from '../../components/artist/preferences/WorkbenchThemePicker.vue'
import WorkbenchPresetPicker from '../../components/artist/preferences/WorkbenchPresetPicker.vue'
import SelfDemoOrderWalkthrough from '../../components/artist/demo-order/SelfDemoOrderWalkthrough.vue'

const onboardingMock = vi.hoisted(() => ({
  getOnboarding: vi.fn(),
  dismissOnboarding: vi.fn(),
  track: vi.fn(),
  startTour: vi.fn()
}))

vi.mock('vue-i18n', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string, params?: Record<string, unknown>) =>
        params && 'name' in params ? `${key}:${String(params.name)}` : key
    })
  }
})

vi.mock('../../api/index', () => ({
  artistApi: {
    getOnboarding: onboardingMock.getOnboarding,
    dismissOnboarding: onboardingMock.dismissOnboarding
  }
}))

vi.mock('../../utils/track', () => ({
  trackEvent: onboardingMock.track
}))

vi.mock('../../composables/useTour', () => ({
  useTour: () => ({
    start: onboardingMock.startTour,
    hasSeen: () => true,
    active: { value: false }
  })
}))

vi.mock('../../stores/artist', () => ({
  useArtistStore: () => ({ artistName: '画师甲' })
}))

import OnboardingCard from '../../components/artist/dashboard/OnboardingCard.vue'

describe('Wave 4 · 6 套工作台主题预设与 scope 隔离', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.removeAttribute('data-artist-theme')
    document.documentElement.removeAttribute('data-artist-preset')
    setActivePinia(createPinia())
  })

  afterEach(() => {
    document.documentElement.removeAttribute('data-artist-theme')
    document.documentElement.removeAttribute('data-artist-preset')
  })

  it('6 套主题预设极性映射正确，进出工作台 scope 同步/清除双属性', () => {
    const store = useThemeStore()
    store.enterArtistScope()
    expect(document.documentElement.getAttribute('data-artist-theme')).toBe('paper')
    expect(document.documentElement.getAttribute('data-artist-preset')).toBe('paper-atelier')

    for (const preset of WORKBENCH_THEMES) {
      store.setArtistPreset(preset.id)
      expect(store.artistPreset).toBe(preset.id)
      expect(store.artistTheme).toBe(preset.polarity)
      expect(document.documentElement.getAttribute('data-artist-theme')).toBe(preset.polarity)
      expect(document.documentElement.getAttribute('data-artist-preset')).toBe(preset.id)
    }

    // 离开画师工作台后双属性都必须清理，零泄漏到买家公开页
    store.leaveArtistScope()
    expect(document.documentElement.hasAttribute('data-artist-theme')).toBe(false)
    expect(document.documentElement.hasAttribute('data-artist-preset')).toBe(false)
  })

  it('toggleArtistTheme 记住上一次选过的明暗预设（cream-journal ↔ neon-terminal）', () => {
    const store = useThemeStore()
    store.enterArtistScope()
    store.setArtistPreset('cream-journal')
    store.setArtistPreset('neon-terminal')
    expect(store.isArtistInk).toBe(true)

    store.toggleArtistTheme()
    expect(store.artistPreset).toBe('cream-journal')
    expect(store.isArtistInk).toBe(false)

    store.toggleArtistTheme()
    expect(store.artistPreset).toBe('neon-terminal')
    expect(store.isArtistInk).toBe(true)
  })

  it('WorkbenchThemePicker 渲染全部 6 套并派发 select；WorkbenchPresetPicker 渲染 3 套布局并派发 apply', async () => {
    const themeWrapper = mount(WorkbenchThemePicker, {
      props: { modelValue: 'paper-atelier' },
      global: { mocks: { $t: (k: string) => k } }
    })
    const radios = themeWrapper.findAll('button[role="radio"]')
    expect(radios).toHaveLength(WORKBENCH_THEMES.length)
    await radios[2].trigger('click')
    expect(themeWrapper.emitted('select')?.[0]).toEqual([WORKBENCH_THEMES[2].id])

    const layoutWrapper = mount(WorkbenchPresetPicker, {
      global: { mocks: { $t: (k: string) => k } }
    })
    const presetButtons = layoutWrapper.findAll('button')
    expect(presetButtons).toHaveLength(WORKBENCH_LAYOUT_PRESETS.length)
    await presetButtons[1].trigger('click')
    expect(layoutWrapper.emitted('apply')?.[0]).toEqual([WORKBENCH_LAYOUT_PRESETS[1]])
  })
})

describe('Wave 4 · 开箱卡演练入口与演练单真实档位/节点', () => {
  beforeEach(() => {
    onboardingMock.getOnboarding.mockReset().mockResolvedValue({
      dismissed: false,
      tasks: [{ key: 'artwork', done: false }, { key: 'tier', done: false }]
    })
    onboardingMock.dismissOnboarding.mockReset()
    onboardingMock.track.mockClear()
    onboardingMock.startTour.mockClear()
  })

  it('OnboardingCard .ob-demo-btn 跳往 /tools/demo-order 且保持单锚点红线', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: ['/', '/orders/new', '/artworks', '/tiers', '/tools/demo-order'].map(path => ({ path, component: {} }))
    })
    const wrapper = mount(OnboardingCard, {
      global: {
        plugins: [router],
        mocks: { $t: (k: string) => k }
      }
    })
    await flushPromises()

    expect(wrapper.findAll('a')).toHaveLength(1)
    const demoBtn = wrapper.get('.ob-demo-btn')
    await demoBtn.trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/tools/demo-order')
    expect(onboardingMock.track).toHaveBeenCalledWith('demo_order_open', { from: 'onboarding' })
  })

  it('SelfDemoOrderWalkthrough 接收画师真实档位与流程节点并完整走通 5 步纯内存演练', async () => {
    const customSizes = [
      { id: 'size-91', label: '立绘精草', price: 320 },
      { id: 'size-92', label: '双人插图', price: 680 }
    ]
    const customStages = [
      { id: 'stage-1', label: '构图初稿' },
      { id: 'stage-2', label: '成图交付' }
    ]

    const wrapper = mount(SelfDemoOrderWalkthrough, {
      props: { customSizes, customStages }
    })

    expect(wrapper.text()).toContain('立绘精草')
    expect(wrapper.text()).toContain('双人插图')
    await wrapper.get('[data-demo-size="size-91"]').trigger('click')
    await wrapper.findAll('button').find(b => b.text().trim() === 'selfDemoOrder.submitBtn')!.trigger('click')
    expect(wrapper.text()).toContain('立绘精草')

    await wrapper.findAll('button').find(b => b.text().trim() === 'selfDemoOrder.acceptBtn')!.trigger('click')
    await wrapper.findAll('button').find(b => b.text().trim() === 'selfDemoOrder.startProgressBtn')!.trigger('click')
    expect(wrapper.text()).toContain('构图初稿')
    expect(wrapper.text()).toContain('成图交付')

    const advanceBtn = () => wrapper.findAll('button').find(b => b.text().trim() === 'selfDemoOrder.progressBtn')!
    await advanceBtn().trigger('click')
    expect(wrapper.find('.demo-stage-live').text()).toBe('selfDemoOrder.currentStage:构图初稿')
    await advanceBtn().trigger('click')
    expect(wrapper.find('.demo-stage-live').text()).toBe('selfDemoOrder.progressDone')
    expect(advanceBtn().attributes('disabled')).toBeDefined()
  })
})
