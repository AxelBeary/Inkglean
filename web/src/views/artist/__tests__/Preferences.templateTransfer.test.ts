// REQ-045 W6-PrefsLock：Preferences 挂接 TemplateTransferPanel（I22 面板）回归
// 1) 面板在「通用」页签的布局模板分享卡内挂载，收到 prefs 与门店样式只读配置；
// 2) @apply 携带净化模板包 → 白名单 dashboard 字段经既有 prefsCtrl.mutate 落盘（一次 PUT 全量）；
// 3) 模板包为空 → 零 PUT、零副作用（取消路径由面板保证不发事件）。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const h = vi.hoisted(() => ({
  getProfile: vi.fn(),
  updateProfile: vi.fn(),
  getShowcase: vi.fn(),
  saveShowcaseDraft: vi.fn(),
  getDashboardPrefs: vi.fn(),
  putDashboardPrefs: vi.fn(),
  msgSuccess: vi.fn(),
  msgError: vi.fn(),
  msgWarning: vi.fn(),
  toggleArtistTheme: vi.fn()
}))

vi.mock('vue-i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-i18n')>()
  return {
    ...actual,
    useI18n: () => ({ t: (key: string) => key })
  }
})

vi.mock('element-plus', () => ({
  ElMessage: { success: h.msgSuccess, error: h.msgError, warning: h.msgWarning, info: vi.fn() },
  ElMessageBox: { confirm: vi.fn(() => Promise.resolve('confirm')) }
}))

vi.mock('../../../api/index.js', () => ({
  artistApi: {
    getProfile: h.getProfile,
    updateProfile: h.updateProfile,
    getShowcase: h.getShowcase,
    saveShowcaseDraft: h.saveShowcaseDraft,
    getDashboardPrefs: h.getDashboardPrefs,
    putDashboardPrefs: h.putDashboardPrefs
  }
}))

vi.mock('../../../stores/theme.js', () => ({
  useThemeStore: () => ({ isArtistInk: false, toggleArtistTheme: h.toggleArtistTheme })
}))

// 面板与抽屉打桩：只保留 props/emits 契约，避免抽屉 onMounted 取数干扰调用计数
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
import TemplateTransferPanel from '../../../components/artist/dashboard/TemplateTransferPanel.vue'
import { TEMPLATE_SHARE_FORMAT } from '../../../utils/templateTransfer'
import type { DashboardPrefs } from '../../../api/types'

/** 服务端归一化基线 prefs（GET 永远返回完整合法值） */
const BASE_PREFS: DashboardPrefs = {
  v: 1,
  order: ['greet', 'plaque', 'stats', 'schedule', 'todo', 'guestbook', 'activity', 'announcement', 'onboarding', 'quick'],
  hidden: [],
  width: {},
  density: {},
  scheduleStyle: 'bars',
  greetStyle: 'plain',
  pageAlign: 'center',
  pageMax: 1350
}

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
      mocks: { $t: (key: string) => key },
      directives: { loading: () => {} }
    }
  })
}

describe('Preferences 布局模板分享面板挂接（W6）', () => {
  beforeEach(() => {
    h.getProfile.mockReset().mockResolvedValue({ ...PROFILE })
    h.updateProfile.mockReset().mockResolvedValue({})
    h.getShowcase.mockReset().mockResolvedValue({ draft: null, published: null })
    h.saveShowcaseDraft.mockReset().mockResolvedValue({})
    h.getDashboardPrefs.mockReset().mockResolvedValue({ ...BASE_PREFS, order: [...BASE_PREFS.order], width: { ...BASE_PREFS.width }, density: { ...BASE_PREFS.density } })
    h.putDashboardPrefs.mockReset().mockImplementation(async (payload: DashboardPrefs) => JSON.parse(JSON.stringify(payload)))
    h.msgSuccess.mockClear()
    h.msgError.mockClear()
  })

  it('面板挂载并收到 prefs 与门店样式只读配置', async () => {
    const wrapper = mountPreferences()
    await flushPromises()

    const panel = wrapper.findComponent(TemplateTransferPanel)
    expect(panel.exists()).toBe(true)
    expect(panel.props('dashboardPrefs')).toEqual(BASE_PREFS)
    expect(panel.props('showcaseConfig')).toEqual({ templateId: 'classic', paletteId: 'paper', accentColor: '#356B69' })
  })

  it('@apply 携带白名单 dashboard 字段 → 经 mutate 一次 PUT 全量落盘并弹成功', async () => {
    const wrapper = mountPreferences()
    await flushPromises()
    h.putDashboardPrefs.mockClear()

    const importedOrder = [...BASE_PREFS.order].reverse()
    wrapper.findComponent(TemplateTransferPanel).vm.$emit('apply', {
      format: TEMPLATE_SHARE_FORMAT,
      exportedAt: '2026-01-01T00:00:00.000Z',
      dashboard: {
        order: importedOrder,
        hidden: ['greet'],
        width: { stats: 'full' },
        density: { todo: 5 },
        scheduleStyle: 'ledger',
        greetStyle: 'seal',
        pageAlign: 'left',
        pageMax: 1100
      }
    })
    await flushPromises()

    expect(h.putDashboardPrefs).toHaveBeenCalledTimes(1)
    const payload = h.putDashboardPrefs.mock.calls[0][0] as DashboardPrefs
    expect(payload.order).toEqual(importedOrder)
    expect(payload.hidden).toEqual(['greet'])
    expect(payload.width).toEqual({ stats: 'full' })
    expect(payload.density).toEqual({ todo: 5 })
    expect(payload.scheduleStyle).toBe('ledger')
    expect(payload.greetStyle).toBe('seal')
    expect(payload.pageAlign).toBe('left')
    expect(payload.pageMax).toBe(1100)
    expect(h.msgSuccess).toHaveBeenCalledWith('preferences.templateApplied')
  })

  it('仅导入橱窗模板时更新店铺并同步导出预览，不写首页布局', async () => {
    const wrapper = mountPreferences()
    await flushPromises()
    const panel = wrapper.findComponent(TemplateTransferPanel)
    const showcase = { templateId: 'gallery', paletteId: 'ink' }
    panel.vm.$emit('apply', { format: TEMPLATE_SHARE_FORMAT, showcase })
    await flushPromises()
    expect(h.updateProfile).toHaveBeenCalledWith(showcase)
    expect(panel.props('showcaseConfig')).toEqual({ ...showcase, accentColor: PROFILE.accent_color })
    expect(h.putDashboardPrefs).not.toHaveBeenCalled()
  })

  it('首页已保存而橱窗更新失败时，明确告知部分生效并保留已存布局', async () => {
    const wrapper = mountPreferences()
    await flushPromises()
    h.updateProfile.mockRejectedValueOnce(new Error('failed'))
    const panel = wrapper.findComponent(TemplateTransferPanel)
    panel.vm.$emit('apply', {
      format: TEMPLATE_SHARE_FORMAT,
      dashboard: { pageAlign: 'left' },
      showcase: { templateId: 'gallery' }
    })
    await flushPromises()
    expect(h.putDashboardPrefs).toHaveBeenCalledTimes(1)
    expect(panel.props('dashboardPrefs')).toMatchObject({ pageAlign: 'left' })
    expect(panel.props('showcaseConfig')).toMatchObject({ templateId: 'classic' })
    expect(h.msgSuccess).not.toHaveBeenCalled()
    expect(h.msgError).toHaveBeenCalledWith('preferences.templatePartial')
    wrapper.unmount()
  })

  it('@apply 为空 → 零 PUT 零弹窗（取消/空包零副作用）', async () => {
    const wrapper = mountPreferences()
    await flushPromises()
    h.putDashboardPrefs.mockClear()

    wrapper.findComponent(TemplateTransferPanel).vm.$emit('apply', {
      format: TEMPLATE_SHARE_FORMAT,
      exportedAt: '2026-01-01T00:00:00.000Z'
    })
    await flushPromises()

    expect(h.putDashboardPrefs).not.toHaveBeenCalled()
    expect(h.msgSuccess).not.toHaveBeenCalled()
    expect(h.msgError).not.toHaveBeenCalled()
  })

  it('含骨架与模块编排的门面模板包写入门面草稿而不直接覆盖线上资料（Wave 7 T20）', async () => {
    h.getShowcase.mockResolvedValueOnce({
      draft: null,
      published: {
        skeleton: 'brand',
        blocks: [{ id: 'b1', type: 'intro', span: 'full' }]
      }
    })
    const wrapper = mountPreferences()
    await flushPromises()

    const panel = wrapper.findComponent(TemplateTransferPanel)
    expect(panel.props('showcaseConfig')).toMatchObject({
      templateId: 'classic',
      skeleton: 'brand',
      blocks: [{ id: 'b1', type: 'intro', span: 'full' }]
    })

    const modularShowcase = {
      skeleton: 'shop',
      blocks: [
        { id: 'b-intro', type: 'intro', span: 'full' },
        { id: 'b-price', type: 'pricing', span: 'half' }
      ],
      accentColor: '#3F5E80'
    }
    panel.vm.$emit('apply', { format: TEMPLATE_SHARE_FORMAT, showcase: modularShowcase })
    await flushPromises()

    expect(h.saveShowcaseDraft).toHaveBeenCalledTimes(1)
    expect(h.saveShowcaseDraft).toHaveBeenCalledWith(modularShowcase)
    expect(h.updateProfile).not.toHaveBeenCalled()
    expect(h.msgSuccess).toHaveBeenCalledWith('templateTransfer.showcaseDraftApplied')
    wrapper.unmount()
  })

  it('导入仅含骨架不含 blocks 的门面模板包时保留现有积木，绝不以空数组清空', async () => {
    const existingBlocks = [{ id: 'b-keep', type: 'intro', span: 'full', hidden: false }]
    h.getShowcase.mockResolvedValueOnce({
      draft: null,
      published: { skeleton: 'gallery', blocks: existingBlocks }
    })
    const wrapper = mountPreferences()
    await flushPromises()

    const panel = wrapper.findComponent(TemplateTransferPanel)
    panel.vm.$emit('apply', { format: TEMPLATE_SHARE_FORMAT, showcase: { skeleton: 'brand' } })
    await flushPromises()

    expect(h.saveShowcaseDraft).toHaveBeenCalledTimes(1)
    expect(h.saveShowcaseDraft).toHaveBeenCalledWith({ skeleton: 'brand', blocks: existingBlocks })
    expect(h.updateProfile).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
