// REQ-045 Wave 7 (T20)：布局模板分享包支持门面 skeleton + blocks 白名单清洗，且导入至门面草稿绝不覆写线上
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import {
  exportTemplatePackage,
  parseTemplatePackage,
  TEMPLATE_SHARE_FORMAT
} from '../templateTransfer'

describe('templateTransfer 门面骨架与积木白名单（T20）', () => {
  it('导出与导入保留合法 skeleton/blocks，同时物理剥离非法块类型、额外私有字段与图片 URL', () => {
    const exported = exportTemplatePackage({
      showcase: {
        templateId: 'folio',
        paletteId: 'dusk',
        accentColor: '#356B69',
        skeleton: 'brand',
        blocks: [
          { id: 'b-1', type: 'intro', span: 'full', hidden: false, secretUrl: 'https://private.example/a.png' },
          { id: 'b-bad', type: 'script', span: 'full', hidden: false },
          { id: 'b-2', type: 'pricing', span: 'half', hidden: true }
        ],
        artistPhone: '13800000000'
      },
      orders: [{ orderNo: 'ORD-SECRET' }]
    })

    expect(exported.pkg.showcase).toEqual({
      templateId: 'folio',
      paletteId: 'dusk',
      accentColor: '#356B69',
      skeleton: 'brand',
      blocks: [
        { id: 'b-1', type: 'intro', span: 'full', hidden: false },
        { id: 'b-2', type: 'pricing', span: 'half', hidden: true }
      ]
    })
    expect(exported.strippedFields).toEqual(expect.arrayContaining(['orders', 'showcase.artistPhone', 'showcase.blocks']))

    const parsed = parseTemplatePackage(JSON.stringify(exported.pkg))
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(parsed.pkg.showcase).toEqual(exported.pkg.showcase)
    }
  })
})

const apiMock = vi.hoisted(() => ({
  getProfile: vi.fn(),
  updateProfile: vi.fn(),
  getShowcase: vi.fn(),
  saveShowcaseDraft: vi.fn(),
  getDashboardPrefs: vi.fn(),
  putDashboardPrefs: vi.fn()
}))
const msgMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }))

vi.mock('vue-i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-i18n')>()
  return { ...actual, useI18n: () => ({ t: (k: string) => k }) }
})
vi.mock('element-plus', () => ({
  ElMessage: { ...msgMock, info: vi.fn() },
  ElMessageBox: { confirm: vi.fn(() => Promise.resolve('confirm')) }
}))
vi.mock('../../api/index.js', () => ({ artistApi: apiMock }))
vi.mock('../../stores/theme.js', () => ({
  useThemeStore: () => ({ isArtistInk: false, toggleArtistTheme: vi.fn() })
}))
vi.mock('../../components/artist/dashboard/TemplateTransferPanel.vue', () => ({
  default: {
    name: 'TemplateTransferPanel',
    props: { dashboardPrefs: { type: Object, default: null }, showcaseConfig: { type: Object, default: null } },
    emits: ['apply'],
    template: '<div class="ttp-stub" />'
  }
}))
vi.mock('../../components/artist/dashboard/DashboardPrefsDrawer.vue', () => ({
  default: { name: 'DashboardPrefsDrawer', template: '<div />' }
}))

import Preferences from '../../views/artist/Preferences.vue'
import TemplateTransferPanel from '../../components/artist/dashboard/TemplateTransferPanel.vue'

describe('Preferences 导入含门面骨架/积木的分享包走草稿隔离', () => {
  beforeEach(() => {
    apiMock.getProfile.mockReset().mockResolvedValue({
      notify_enabled: 0,
      dashboard_default_panel: null,
      quick_actions: null,
      template_id: 'classic',
      palette_id: 'paper',
      accent_color: null
    })
    apiMock.getShowcase.mockReset().mockResolvedValue({
      published: { v: 1, skeleton: 'gallery', blocks: [{ id: 'i', type: 'intro', span: 'full', hidden: false }] },
      draft: null,
      hasDraft: false,
      revision: 'r1'
    })
    apiMock.saveShowcaseDraft.mockReset().mockResolvedValue({ published: null, draft: null, hasDraft: true, revision: 'r2' })
    apiMock.updateProfile.mockReset().mockResolvedValue({})
    apiMock.getDashboardPrefs.mockReset().mockResolvedValue({
      v: 1, order: ['greet'], hidden: [], width: {}, density: {}, scheduleStyle: 'bars', greetStyle: 'plain', pageAlign: 'center', pageMax: 1360
    })
    apiMock.putDashboardPrefs.mockReset()
    msgMock.success.mockReset()
  })

  it('导入携带 skeleton/blocks 的门面模板仅调用 saveShowcaseDraft，绝不直调 updateProfile 覆写线上', async () => {
    const wrapper = mount(Preferences, {
      global: { mocks: { $t: (k: string) => k }, directives: { loading: () => {} } }
    })
    await flushPromises()

    const panel = wrapper.findComponent(TemplateTransferPanel)
    panel.vm.$emit('apply', {
      format: TEMPLATE_SHARE_FORMAT,
      exportedAt: '2026-12-24T00:00:00.000Z',
      showcase: {
        templateId: 'folio',
        paletteId: 'moss',
        skeleton: 'shop',
        blocks: [{ id: 'p1', type: 'pricing', span: 'full', hidden: false }]
      }
    })
    await flushPromises()

    expect(apiMock.saveShowcaseDraft).toHaveBeenCalledWith({
      skeleton: 'shop',
      blocks: [{ id: 'p1', type: 'pricing', span: 'full', hidden: false }],
      templateId: 'folio',
      paletteId: 'moss'
    }, 'r1')
    expect(apiMock.updateProfile).not.toHaveBeenCalled()
    expect(msgMock.success).toHaveBeenCalledWith('templateTransfer.showcaseDraftApplied')
  })
})
