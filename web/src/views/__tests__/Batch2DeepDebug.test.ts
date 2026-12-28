// Deep Debug Batch 2 前端回归测试：覆盖 P1-12/13/14/15b、P2-11/12/13/14
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia } from 'pinia'
import zhCN from '../../locales/zh-CN'

const h = vi.hoisted(() => ({
  getProfile: vi.fn(),
  updateProfile: vi.fn(),
  getShowcase: vi.fn(),
  saveShowcaseDraft: vi.fn(),
  publishShowcase: vi.fn(),
  discardShowcaseDraft: vi.fn(),
  restoreShowcaseHistory: vi.fn(),
  getDashboardPrefs: vi.fn(),
  putDashboardPrefs: vi.fn(),
  getDashboardTodo: vi.fn(),
  updateStatus: vi.fn(),
  msgSuccess: vi.fn(),
  msgError: vi.fn(),
  msgWarning: vi.fn(),
  confirm: vi.fn()
}))

vi.mock('element-plus', () => ({
  ElMessage: { success: h.msgSuccess, error: h.msgError, warning: h.msgWarning, info: vi.fn() },
  ElMessageBox: { confirm: h.confirm }
}))

vi.mock('../../api/index', () => ({
  artistApi: {
    getProfile: h.getProfile,
    updateProfile: h.updateProfile,
    getShowcase: h.getShowcase,
    saveShowcaseDraft: h.saveShowcaseDraft,
    publishShowcase: h.publishShowcase,
    discardShowcaseDraft: h.discardShowcaseDraft,
    restoreShowcaseHistory: h.restoreShowcaseHistory,
    getDashboardPrefs: h.getDashboardPrefs,
    putDashboardPrefs: h.putDashboardPrefs,
    getDashboardTodo: h.getDashboardTodo,
    updateStatus: h.updateStatus
  },
  artistPublicApi: {
    getWorkflow: vi.fn().mockResolvedValue({ stages: [] }),
    getPublicStyles: vi.fn().mockResolvedValue([]),
    getPublicGallery: vi.fn().mockResolvedValue({ artworks: [], filterSizes: [] }),
    getPlatforms: vi.fn().mockResolvedValue([])
  }
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { subdomain: 'alice' }, query: {} }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() })
}))

vi.mock('../../stores/theme', () => ({
  useThemeStore: () => ({ isArtistInk: false, artistPreset: 'paper-atelier', toggleArtistTheme: vi.fn(), setArtistPreset: vi.fn() })
}))

import ShowcaseConfigRenderer from '../client/ShowcaseConfigRenderer.vue'
import BlockEditorControlsProto from '../../components/client/showcase-preview/editor-controls/BlockEditorControlsProto.vue'
import {
  insertBlock,
  resetBlockIdSeed,
  type EditorBlock
} from '../../components/client/showcase-preview/editor-controls/blockEditorModel'
import OwnerShowcaseDrawer from '../../components/client/OwnerShowcaseDrawer.vue'
import LedgerTodo from '../../components/artist/dashboard/LedgerTodo.vue'
import OrderDateTimezoneFields from '../../components/shared/OrderDateTimezoneFields.vue'
import StageListView from '../../components/artist/StageListView.vue'
import Preferences from '../artist/Preferences.vue'
import TemplateTransferPanel from '../../components/artist/dashboard/TemplateTransferPanel.vue'
import { TEMPLATE_SHARE_FORMAT } from '../../utils/templateTransfer'

const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  fallbackLocale: 'zh-CN',
  messages: { 'zh-CN': zhCN }
})

const ROUTER_LINK_STUB = {
  props: ['to'],
  template: '<a class="router-link-stub" :href="typeof to === \'string\' ? to : to.path"><slot /></a>'
}

beforeEach(() => {
  vi.clearAllMocks()
  h.confirm.mockResolvedValue('confirm')
  h.getProfile.mockResolvedValue({
    notify_enabled: 1,
    dashboard_default_panel: null,
    quick_actions: null,
    template_id: 'classic',
    palette_id: 'paper',
    accent_color: '#356B69'
  })
  h.getDashboardPrefs.mockResolvedValue({
    v: 1,
    order: ['greet', 'plaque', 'stats', 'schedule', 'todo', 'guestbook', 'activity', 'announcement', 'onboarding', 'quick'],
    hidden: [],
    width: {},
    density: {},
    scheduleStyle: 'bars',
    greetStyle: 'plain',
    pageAlign: 'center',
    pageMax: 1350
  })
  h.putDashboardPrefs.mockImplementation(async (p: unknown) => JSON.parse(JSON.stringify(p)))
  h.getShowcase.mockResolvedValue({
    published: {
      v: 1,
      skeleton: 'gallery',
      templateId: 'classic',
      paletteId: 'paper',
      accentColor: null,
      blocks: [
        { id: 'be-block-1', type: 'intro', span: 'full', hidden: false },
        { id: 'be-block-2', type: 'gallery', span: 'half', hidden: false }
      ]
    },
    draft: null,
    hasDraft: false,
    history: [],
    revision: 'rev-initial'
  })
  h.saveShowcaseDraft.mockImplementation(async (cfg: unknown) => ({
    published: null,
    draft: cfg,
    hasDraft: true,
    history: [],
    revision: 'rev-saved'
  }))
  h.publishShowcase.mockImplementation(async (cfg: unknown) => ({
    published: cfg,
    draft: null,
    hasDraft: false,
    history: [],
    revision: 'rev-pub'
  }))
  h.discardShowcaseDraft.mockResolvedValue({ published: null, draft: null, hasDraft: false, history: [], revision: 'rev-discard' })
})

describe('Batch 2 deep debug frontend regressions', () => {
  it('P1-12: ShowcaseConfigRenderer guestbook inline edit link points to /guestbook', () => {
    const w = mount(ShowcaseConfigRenderer, {
      props: {
        config: {
          v: 1,
          skeleton: 'gallery',
          blocks: [{ id: 'b-gb', type: 'guestbook', span: 'full', hidden: false }]
        },
        artist: {
          id: 1,
          name: 'Alice',
          subdomain: 'alice',
          status: 'open',
          templateId: 'classic',
          paletteId: 'paper',
          guestbookEnabled: true
        } as never,
        subdomain: 'alice',
        editing: true
      },
      global: {
        plugins: [i18n],
        stubs: {
          RouterLink: ROUTER_LINK_STUB,
          TplAnnouncement: true,
          TplHero: true,
          TplGallery: true,
          TplPricing: true,
          TplWorkflow: true,
          TplRules: true,
          TplFooter: true,
          TplGuestbook: true,
          Disclaimer: true,
          ComplianceFooterLinks: true
        }
      }
    })
    const hrefs = w.findAll('a.router-link-stub').map(a => a.attributes('href'))
    expect(hrefs).toContain('/guestbook')
    expect(hrefs).not.toContain('/messages')
    w.unmount()
  })

  it('P1-13: insertBlock skips persisted IDs after seed reset so IDs never collide', () => {
    resetBlockIdSeed(0)
    const persisted: EditorBlock[] = [
      { id: 'be-block-1', type: 'intro', titleKey: 'editorControlsProto.blockTypes.intro', span: 'full', hidden: false },
      { id: 'be-block-2', type: 'gallery', titleKey: 'editorControlsProto.blockTypes.gallery', span: 'half', hidden: false }
    ]
    const next = insertBlock(persisted, 'pricing', 1)
    expect(next).toHaveLength(3)
    const allIds = next.map(b => b.id)
    expect(new Set(allIds).size).toBe(3)
    expect(allIds[2]).toBe('be-block-3')
  })

  it('P1-14: BlockEditorControlsProto allows adding a block back after deleting all blocks', async () => {
    const w = mount(BlockEditorControlsProto, {
      props: {
        initialBlocks: [
          { id: 'only-1', type: 'intro', titleKey: 'editorControlsProto.blockTypes.intro', span: 'full', hidden: false }
        ]
      },
      global: { plugins: [i18n] }
    })
    await w.find('.be-btn--remove').trigger('click')
    expect(w.findAll('.be-card')).toHaveLength(0)
    expect(w.find('.be-empty').exists()).toBe(true)

    await w.find('.be-btn--add').trigger('click')
    expect(w.findAll('.be-card')).toHaveLength(1)
    expect(w.find('.be-empty').exists()).toBe(false)
    w.unmount()
  })

  it('P2-11 & P2-12: OwnerShowcaseDrawer preserves block undo stack across saveDraft and guards dirty close / beforeunload', async () => {
    const w = mount(OwnerShowcaseDrawer, {
      props: { status: 'open', templateId: 'classic', paletteId: 'paper', accentColor: null },
      global: { plugins: [i18n] }
    })
    await flushPromises()

    // Modify block span -> becomes dirty & undo becomes enabled
    await w.findAll('.be-btn--span')[0]!.trigger('click')
    expect(w.find('.be-btn--undo').attributes('disabled')).toBeUndefined()

    // While dirty, beforeunload is prevented
    const dirtyEvt = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(dirtyEvt)
    expect(dirtyEvt.defaultPrevented).toBe(true)

    // While dirty, cancelling close confirmation does NOT emit close
    h.confirm.mockRejectedValueOnce('cancel')
    const closeBtn = w.findAll('.ose-head .ose-btn').find(b => b.text().trim() === zhCN.showcaseEditor.closeBtn)!
    await closeBtn.trigger('click')
    await flushPromises()
    expect(h.confirm).toHaveBeenCalledTimes(1)
    expect(w.emitted('close')).toBeUndefined()

    // Save draft -> undo button must stay enabled (not wiped by config watcher)
    const saveBtn = w.findAll('.ose-actions .ose-btn').find(b => b.text().trim() === zhCN.showcaseEditor.saveDraft)!
    await saveBtn.trigger('click')
    await flushPromises()
    expect(h.saveShowcaseDraft).toHaveBeenCalledTimes(1)
    expect(w.find('.be-btn--undo').attributes('disabled')).toBeUndefined()

    // After saving (no longer dirty), beforeunload is NOT prevented and close emits without confirmation
    const cleanEvt = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(cleanEvt)
    expect(cleanEvt.defaultPrevented).toBe(false)

    await closeBtn.trigger('click')
    await flushPromises()
    expect(h.confirm).toHaveBeenCalledTimes(1)
    expect(w.emitted('close')).toHaveLength(1)
    w.unmount()
  })

  it('P2-13: Preferences sends showcase revision and refetches blocks when initial getShowcase failed', async () => {
    // 1) Initial load fails for getShowcase, then succeeds on refetch before skeleton-only apply
    const preservedBlocks = [{ id: 'b-keep', type: 'pricing', span: 'full', hidden: false }]
    h.getShowcase
      .mockRejectedValueOnce(new Error('transient network error'))
      .mockResolvedValueOnce({
        draft: null,
        published: { v: 1, skeleton: 'gallery', blocks: preservedBlocks },
        hasDraft: false,
        revision: 'rev-refetched'
      })

    const w = mount(Preferences, {
      global: {
        plugins: [createPinia(), i18n],
        directives: { loading: () => {} },
        stubs: {
          DashboardPrefsDrawer: true,
          WorkbenchThemePicker: true,
          WorkbenchPresetPicker: true,
          TemplateTransferPanel: {
            name: 'TemplateTransferPanel',
            props: ['dashboardPrefs', 'showcaseConfig', 'hideHeading'],
            emits: ['apply'],
            template: '<div class="ttp-stub" />'
          }
        }
      }
    })
    await flushPromises()

    const panel = w.findComponent(TemplateTransferPanel)
    panel.vm.$emit('apply', { format: TEMPLATE_SHARE_FORMAT, showcase: { skeleton: 'brand' } })
    await flushPromises()

    expect(h.getShowcase).toHaveBeenCalledTimes(2)
    expect(h.saveShowcaseDraft).toHaveBeenCalledWith(
      { skeleton: 'brand', blocks: preservedBlocks },
      'rev-refetched'
    )
    w.unmount()
  })

  it('PR220-verify: Preferences keeps newly applied appearance fields over stale draft and refreshes revision for subsequent draft save', async () => {
    const draftBlocks = [{ id: 'b-draft', type: 'gallery', span: 'full', hidden: false }]
    h.getShowcase
      .mockResolvedValueOnce({
        draft: {
          v: 1,
          skeleton: 'gallery',
          blocks: draftBlocks,
          templateId: 'classic',
          paletteId: 'paper',
          accentColor: '#356b69',
          updatedAt: '2026-12-28T00:00:00Z'
        },
        published: { v: 1, skeleton: 'gallery', blocks: draftBlocks, templateId: 'classic', paletteId: 'paper', accentColor: '#356b69' },
        hasDraft: true,
        revision: 'rev-1'
      })
      .mockResolvedValueOnce({
        // 服务端 updateProfile 只写主列（template_id/palette_id/accent_color），showcase_draft 仍保留旧外观与新 revision
        draft: {
          v: 1,
          skeleton: 'gallery',
          blocks: draftBlocks,
          templateId: 'classic',
          paletteId: 'paper',
          accentColor: '#356b69',
          updatedAt: '2026-12-28T00:00:00Z'
        },
        published: { v: 1, skeleton: 'gallery', blocks: draftBlocks, templateId: 'folio', paletteId: 'ink', accentColor: '#3f5e80' },
        hasDraft: true,
        revision: 'rev-2'
      })

    const w = mount(Preferences, {
      global: {
        plugins: [createPinia(), i18n],
        directives: { loading: () => {} },
        stubs: {
          DashboardPrefsDrawer: true,
          WorkbenchThemePicker: true,
          WorkbenchPresetPicker: true,
          TemplateTransferPanel: {
            name: 'TemplateTransferPanel',
            props: ['dashboardPrefs', 'showcaseConfig', 'hideHeading'],
            emits: ['apply'],
            template: '<div class="ttp-stub" />'
          }
        }
      }
    })
    await flushPromises()

    const panel = w.findComponent(TemplateTransferPanel)
    // 1) 应用仅含外观字段的分享包：应保留新外观，不被旧 draft 的外观或 v/updatedAt 覆写
    panel.vm.$emit('apply', {
      format: TEMPLATE_SHARE_FORMAT,
      showcase: { templateId: 'folio', paletteId: 'ink', accentColor: '#3f5e80' }
    })
    await flushPromises()

    expect(h.updateProfile).toHaveBeenCalledWith({ templateId: 'folio', paletteId: 'ink', accentColor: '#3f5e80' })
    const syncedShowcase = panel.props('showcaseConfig') as Record<string, unknown>
    expect(syncedShowcase.templateId).toBe('folio')
    expect(syncedShowcase.paletteId).toBe('ink')
    expect(syncedShowcase.accentColor).toBe('#3f5e80')
    expect(syncedShowcase.skeleton).toBe('gallery')
    expect(syncedShowcase.blocks).toEqual(draftBlocks)
    expect(syncedShowcase).not.toHaveProperty('v')
    expect(syncedShowcase).not.toHaveProperty('updatedAt')

    // 2) 同页紧接着应用含骨架字段的分享包：必须携带刷新后的 rev-2
    panel.vm.$emit('apply', {
      format: TEMPLATE_SHARE_FORMAT,
      showcase: { skeleton: 'shop' }
    })
    await flushPromises()

    expect(h.saveShowcaseDraft).toHaveBeenCalledWith(
      { skeleton: 'shop', blocks: draftBlocks },
      'rev-2'
    )
    w.unmount()
  })

  it('P1-15b: LedgerTodo formats deadline in orderTimezone without device-local shift', async () => {
    h.getDashboardTodo.mockResolvedValue({
      items: [
        {
          id: 101,
          orderNo: 'LA-01',
          clientName: 'West',
          status: 'wip',
          deadline: '2026-05-02T03:00:00Z',
          orderTimezone: 'America/Los_Angeles',
          tag: '进行中',
          version: 1
        },
        {
          id: 102,
          orderNo: 'RAW-02',
          clientName: 'Plain',
          status: 'wip',
          deadline: '2026-05-02',
          orderTimezone: null,
          tag: '进行中',
          version: 1
        }
      ]
    })
    const w = mount(LedgerTodo, {
      props: { monthCents: null },
      global: { plugins: [i18n] }
    })
    await flushPromises()

    const metas = w.findAll('.r-meta').map(el => el.text().trim())
    expect(metas).toEqual(['2026-05-01', '2026-05-02'])
    w.unmount()
  })

  it('P2-14: OrderDateTimezoneFields immediately clears stale orderTimezone on invalid input while keeping draft editable', async () => {
    const w = mount(OrderDateTimezoneFields, {
      global: {
        plugins: [i18n],
        stubs: { ElFormItem: { template: '<div><slot /></div>' } }
      }
    })
    const tzInput = w.find('input[type="text"]')
    await tzInput.setValue('Asia/Tokyo')
    expect(w.emitted('update:orderTimezone')?.at(-1)).toEqual(['Asia/Tokyo'])

    // Typing invalid text without firing change must immediately clear model to null (never submit stale Tokyo)
    const inputEl = tzInput.element as HTMLInputElement
    inputEl.value = 'Mars/Olympus'
    await tzInput.trigger('input')
    expect(w.emitted('update:orderTimezone')?.at(-1)).toEqual([null])
    expect(inputEl.value).toBe('Mars/Olympus')
    expect(tzInput.attributes('aria-invalid')).toBe('true')

    // Blur/change commits validation error and clears input
    await tzInput.trigger('change')
    expect(h.msgError).toHaveBeenCalledWith(zhCN.orderDetail.orderTimezoneInvalid)
    expect(inputEl.value).toBe('')
    w.unmount()
  })

  it('PR220-review: StageListView disables stage name edit and blocks rename emit when readonly=true', async () => {
    const w = mount(StageListView, {
      props: {
        stages: [{ id: 1, name: '草稿', description: '', sortOrder: 1, takesPayment: false, basisPoints: null, speechTemplate: null }],
        readonly: true
      },
      global: {
        plugins: [i18n],
        stubs: {
          draggable: { template: '<div><slot name="item" v-for="(el, idx) in modelValue" :element="el" :index="idx" /></div>', props: ['modelValue'] },
          ElInput: true,
          ElSelect: true,
          ElOption: true,
          ElButton: true,
          ElInputNumber: true,
          ElTooltip: true,
          ElIcon: true
        }
      }
    })
    const nameBtn = w.find('button.stage-name')
    expect(nameBtn.attributes('disabled')).toBeDefined()
    await nameBtn.trigger('click')
    expect(w.find('.name-input').exists()).toBe(false)
    expect(w.emitted('rename')).toBeUndefined()
    w.unmount()
  })
})
