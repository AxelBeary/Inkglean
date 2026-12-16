// REQ-045 W7B（I07 通知通道诚实化）：Preferences 通知组诚实化呈现回归
// 1) 通知组标题旁展示 common.notifyDevTag 灰标，组内追加 common.notifyDevHint 同源克制说明；
// 2) 既有 notifyEnabled 开关绑定不破坏：加载回填 profile 值，切换后保存仍走 updateProfile 原接口。
// vue-i18n mock 用 importOriginal 保留 createI18n 等真实导出，仅覆写 useI18n；
// 面板/抽屉用简洁对象打桩，避免单文件多个 defineComponent 触发 eslint warning。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import ElementPlus from 'element-plus'
import { ElSwitch } from 'element-plus'

const h = vi.hoisted(() => ({
  getProfile: vi.fn(),
  updateProfile: vi.fn(),
  getDashboardPrefs: vi.fn(),
  putDashboardPrefs: vi.fn(),
  toggleArtistTheme: vi.fn()
}))

vi.mock('vue-i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-i18n')>()
  return {
    ...actual,
    useI18n: () => ({ t: (key: string) => key })
  }
})

vi.mock('../../../api/index.js', () => ({
  artistApi: {
    getProfile: h.getProfile,
    updateProfile: h.updateProfile,
    getDashboardPrefs: h.getDashboardPrefs,
    putDashboardPrefs: h.putDashboardPrefs
  }
}))

vi.mock('../../../stores/theme.js', () => ({
  useThemeStore: () => ({ isArtistInk: false, toggleArtistTheme: h.toggleArtistTheme })
}))

vi.mock('../../../components/artist/dashboard/TemplateTransferPanel.vue', () => ({
  default: {
    name: 'TemplateTransferPanel',
    props: { dashboardPrefs: { type: Object, default: null }, showcaseConfig: { type: Object, default: null } },
    emits: ['apply'],
    template: '<div class="ttp-stub" />'
  }
}))

vi.mock('../../../components/artist/dashboard/DashboardPrefsDrawer.vue', () => ({
  default: { name: 'DashboardPrefsDrawer', template: '<div class="drawer-stub" />' }
}))

import Preferences from '../Preferences.vue'

const PROFILE = {
  notify_enabled: 1,
  dashboard_default_panel: null,
  quick_actions: null,
  template_id: 'classic',
  palette_id: 'paper',
  accent_color: '#356B69'
}

function mountPreferences() {
  return mount(Preferences, {
    global: {
      plugins: [ElementPlus],
      mocks: { $t: (key: string) => key }
    }
  })
}

describe('Preferences 通知组诚实化呈现（REQ-045 W7B）', () => {
  beforeEach(() => {
    h.getProfile.mockReset().mockResolvedValue({ ...PROFILE })
    h.updateProfile.mockReset().mockResolvedValue({})
    h.getDashboardPrefs.mockReset().mockResolvedValue(null)
    h.putDashboardPrefs.mockReset().mockResolvedValue({})
    h.toggleArtistTheme.mockClear()
  })

  it('通知组展示开发中灰标与同源克制说明（common.notifyDevTag / common.notifyDevHint）', async () => {
    const wrapper = mountPreferences()
    await flushPromises()

    const notifyGroup = wrapper.find('.pref-group')
    expect(notifyGroup.exists()).toBe(true)

    // 标题旁灰标：类型 info、文案键 common.notifyDevTag
    const tag = notifyGroup.find('.el-tag--info')
    expect(tag.exists()).toBe(true)
    expect(tag.text()).toBe('common.notifyDevTag')

    // 组内克制说明：同源键 common.notifyDevHint（防两页文案漂移）
    const hint = notifyGroup.find('.pref-notify-dev-hint')
    expect(hint.exists()).toBe(true)
    expect(hint.text()).toBe('common.notifyDevHint')
    wrapper.unmount()
  })

  it('notifyEnabled 开关绑定不破坏：回填 profile 值，切换后保存仍走原 updateProfile 接口', async () => {
    const wrapper = mountPreferences()
    await flushPromises()

    // 加载回填：profile.notify_enabled = 1 → 开关为开（绑定未断）
    const sw = wrapper.findComponent(ElSwitch)
    expect(sw.exists()).toBe(true)
    expect(sw.props('modelValue')).toBe(true)

    // 切到关 → 保存仍携带 notifyEnabled: false（兼容老数据读写，接口不变）
    sw.vm.$emit('update:modelValue', false)
    await flushPromises()

    const saveBtn = wrapper.find('.pref-save-bar button')
    expect(saveBtn.exists()).toBe(true)
    saveBtn.trigger('click')
    await flushPromises()

    expect(h.updateProfile).toHaveBeenCalledTimes(1)
    const payload = h.updateProfile.mock.calls[0][0]
    expect(payload.notifyEnabled).toBe(false)
    expect(typeof payload.dashboardDefaultPanel).toBe('string')
    expect(Array.isArray(payload.quickActions)).toBe(true)
    wrapper.unmount()
  })
})
