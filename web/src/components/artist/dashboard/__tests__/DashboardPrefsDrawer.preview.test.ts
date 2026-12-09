// #145-16 回归：布局预览只画「首页实际可见」的板块
// 主列表必须保留已关闭的基础板块（用户还要能打开回来），但微缩预览是「首页长这样」的示意图，
// 关掉的板块不能在预览里仍画成可见块。
import { describe, it, expect, vi } from 'vitest'
import { ref } from 'vue'
import { mount } from '@vue/test-utils'
import type { DashboardPrefs } from '../../../../api/types'
import type { DashboardPrefsController } from '../../../../utils/dashboard-prefs'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
}))

vi.mock('../../../../api/index.js', () => ({
  artistApi: {
    getDashboardPrefs: vi.fn(),
    putDashboardPrefs: vi.fn()
  }
}))

vi.mock('../../../../utils/animSpeed.js', () => ({
  motionScrollBehavior: () => 'auto'
}))

import DashboardPrefsDrawer from '../DashboardPrefsDrawer.vue'
import { DASHBOARD_PREFS_KEY } from '../../../../utils/dashboard-prefs'

function makePrefs(overrides: Partial<DashboardPrefs> = {}): DashboardPrefs {
  return {
    v: 1,
    order: ['greet', 'plaque', 'stats', 'todo'],
    hidden: [],
    width: {},
    density: {},
    scheduleStyle: 'bars',
    greetStyle: 'plain',
    pageAlign: 'center',
    pageMax: 1350,
    ...overrides
  }
}

function mountDrawer(prefs: DashboardPrefs) {
  const ctrl = {
    prefs: ref<DashboardPrefs | null>(prefs),
    loading: ref(false),
    loadFailed: ref(false),
    saving: ref(false),
    load: vi.fn(() => Promise.resolve()),
    mutate: vi.fn(() => Promise.resolve(true)),
    resetDefaults: vi.fn(() => Promise.resolve(true))
  } as unknown as DashboardPrefsController

  const wrapper = mount(DashboardPrefsDrawer, {
    props: { modelValue: true },
    global: {
      provide: { [DASHBOARD_PREFS_KEY as symbol]: ctrl },
      directives: { loading: () => {} },
      stubs: {
        'el-drawer': { props: ['modelValue'], template: '<div class="drawer-stub"><slot /></div>' }
      }
    }
  })
  return { wrapper, ctrl }
}

describe('#145-16 布局预览与隐藏板块', () => {
  it('关掉的基础板块不画进预览，但主列表仍保留（可重新打开）', () => {
    const { wrapper } = mountDrawer(makePrefs({ hidden: ['plaque', 'todo'] }))

    const previewLabels = wrapper.findAll('.dpv-block').map(b => b.text())
    expect(previewLabels).toHaveLength(2)
    expect(previewLabels).toEqual(['dashboardPrefs.moduleGreet', 'dashboardPrefs.moduleStats'])
    expect(previewLabels).not.toContain('dashboardPrefs.modulePlaque')
    expect(previewLabels).not.toContain('dashboardPrefs.moduleTodo')

    // 主列表照旧保留全部基础板块，关闭态靠 .off 表达
    const listIds = wrapper.findAll('.d-item').map(d => d.attributes('data-ditem'))
    expect(listIds).toEqual(['greet', 'plaque', 'stats', 'todo'])
    expect(wrapper.find('[data-ditem="plaque"]').classes()).toContain('off')

    wrapper.unmount()
  })

  it('基础板块全部关掉 → 预览整块隐藏（不画空壳）', () => {
    const { wrapper } = mountDrawer(makePrefs({ hidden: ['greet', 'plaque', 'stats', 'todo'] }))

    expect(wrapper.find('.dp-preview').exists()).toBe(false)
    // 主列表仍在，用户能逐个打开回来
    expect(wrapper.findAll('.d-item')).toHaveLength(4)

    wrapper.unmount()
  })
})
