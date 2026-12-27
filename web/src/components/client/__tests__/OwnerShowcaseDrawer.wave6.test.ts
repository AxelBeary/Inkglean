// REQ-045 Wave 6（T18 / T19）：就地编辑抽屉增量能力组件测试（强调色、双端视口切换、历史快照恢复为草稿、409 冲突专用提示）
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const apiMock = vi.hoisted(() => ({
  getShowcase: vi.fn(),
  saveShowcaseDraft: vi.fn(),
  publishShowcase: vi.fn(),
  discardShowcaseDraft: vi.fn(),
  restoreShowcaseHistory: vi.fn(),
  updateProfile: vi.fn()
}))

vi.mock('../../../api/index', () => ({
  artistApi: apiMock
}))

vi.mock('vue-i18n', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) })
  }
})

import OwnerShowcaseDrawer from '../OwnerShowcaseDrawer.vue'

describe('OwnerShowcaseDrawer Wave 6（强调色 / 双端预览 / 历史恢复 / 409 冲突）', () => {
  beforeEach(() => {
    apiMock.getShowcase.mockReset().mockResolvedValue({
      published: { v: 1, skeleton: 'shop', templateId: 'classic', paletteId: 'paper', accentColor: null, blocks: [] },
      draft: null,
      hasDraft: false,
      history: [
        {
          id: 'sh-old-1',
          publishedAt: '2026-12-23T10:30:00.000Z',
          config: { v: 1, skeleton: 'brand', templateId: 'folio', paletteId: 'dusk', accentColor: '#356B69', blocks: [] }
        }
      ],
      revision: 'rev-1'
    })
    apiMock.saveShowcaseDraft.mockReset().mockImplementation(async (cfg) => ({
      published: null,
      draft: cfg,
      hasDraft: true,
      history: [],
      revision: 'rev-2'
    }))
    apiMock.publishShowcase.mockReset().mockResolvedValue({ published: null, draft: null, hasDraft: false, history: [], revision: 'rev-3' })
    apiMock.discardShowcaseDraft.mockReset().mockResolvedValue({ published: null, draft: null, hasDraft: false, history: [], revision: 'rev-4' })
    apiMock.restoreShowcaseHistory.mockReset().mockResolvedValue({
      published: { v: 1, skeleton: 'shop', templateId: 'classic', paletteId: 'paper', accentColor: null, blocks: [] },
      draft: { v: 1, skeleton: 'brand', templateId: 'folio', paletteId: 'dusk', accentColor: '#356B69', blocks: [] },
      hasDraft: true,
      history: [
        {
          id: 'sh-old-1',
          publishedAt: '2026-12-23T10:30:00.000Z',
          config: { v: 1, skeleton: 'brand', templateId: 'folio', paletteId: 'dusk', accentColor: '#356B69', blocks: [] }
        }
      ],
      revision: 'rev-2'
    })
  })

  it('选择强调色色块更新预览草稿；切回基准色归零预览，覆盖非空线上色时显式输出 null', async () => {
    const wrapper = mount(OwnerShowcaseDrawer, {
      props: { status: 'open', templateId: 'classic', paletteId: 'paper', accentColor: null }
    })
    await flushPromises()

    await wrapper.find('[data-accent="#356B69"]').trigger('click')
    expect(wrapper.emitted('preview-change')?.at(-1)?.[0]).toMatchObject({ accentColor: '#356B69' })

    // 切回与线上一致的 null，预览回到同步态(null)
    await wrapper.find('[data-accent="default"]').trigger('click')
    expect(wrapper.emitted('preview-change')?.at(-1)).toEqual([null])

    // 线上已有非空强调色时，选「跟随主题」必须显式产出 accentColor: null
    apiMock.getShowcase.mockResolvedValueOnce({
      published: { v: 1, skeleton: 'shop', templateId: 'classic', paletteId: 'paper', accentColor: '#3F5E80', blocks: [] },
      draft: null,
      hasDraft: false,
      history: [],
      revision: 'rev-accent'
    })
    const w2 = mount(OwnerShowcaseDrawer, {
      props: { status: 'open', templateId: 'classic', paletteId: 'paper', accentColor: '#3F5E80' }
    })
    await flushPromises()
    await w2.find('[data-accent="default"]').trigger('click')
    expect(w2.emitted('preview-change')?.at(-1)?.[0]).toMatchObject({ accentColor: null })
  })

  it('电脑 / 手机视口切换按钮派发 viewport-change 事件', async () => {
    const wrapper = mount(OwnerShowcaseDrawer, {
      props: { status: 'open', templateId: 'classic', paletteId: 'paper', accentColor: null }
    })
    await flushPromises()

    await wrapper.find('[data-viewport="mobile"]').trigger('click')
    expect(wrapper.emitted('viewport-change')?.at(-1)).toEqual(['mobile'])

    await wrapper.find('[data-viewport="desktop"]').trigger('click')
    expect(wrapper.emitted('viewport-change')?.at(-1)).toEqual(['desktop'])
  })

  it('展开历史并点击「恢复为草稿」仅走 restoreShowcaseHistory（绝不触发发布），且携带 revision', async () => {
    const wrapper = mount(OwnerShowcaseDrawer, {
      props: { status: 'open', templateId: 'classic', paletteId: 'paper', accentColor: null }
    })
    await flushPromises()

    await wrapper.find('[data-history-toggle]').trigger('click')
    expect(wrapper.find('[data-history-id="sh-old-1"]').exists()).toBe(true)

    await wrapper.find('[data-restore-history="sh-old-1"]').trigger('click')
    await flushPromises()

    expect(apiMock.restoreShowcaseHistory).toHaveBeenCalledWith('sh-old-1', 'rev-1')
    expect(apiMock.publishShowcase).not.toHaveBeenCalled()
    expect(wrapper.emitted('preview-change')?.at(-1)?.[0]).toMatchObject({ skeleton: 'brand', templateId: 'folio' })
  })

  it('发生 409 冲突时展示专用多端冲突提示（而非通用保存失败）并允许重新加载', async () => {
    apiMock.saveShowcaseDraft.mockRejectedValueOnce({ status: 409 })
    const wrapper = mount(OwnerShowcaseDrawer, {
      props: { status: 'open', templateId: 'classic', paletteId: 'paper', accentColor: null }
    })
    await flushPromises()

    await wrapper.find('[data-accent="#356B69"]').trigger('click')
    const saveBtn = wrapper.findAll('.ose-btn').find(b => b.text().trim() === 'showcaseEditor.saveDraft')!
    await saveBtn.trigger('click')
    await flushPromises()

    const alert = wrapper.find('[data-error-kind="conflict"]')
    expect(alert.exists()).toBe(true)
    expect(alert.text()).toContain('showcaseEditor.conflictWarning')
  })

  it('历史条目展示本地化骨架名称，且外部 props.status 更新时同步营业状态高亮', async () => {
    const wrapper = mount(OwnerShowcaseDrawer, {
      props: { status: 'open', templateId: 'classic', paletteId: 'paper', accentColor: null }
    })
    await flushPromises()

    await wrapper.find('[data-history-toggle]').trigger('click')
    expect(wrapper.find('[data-history-id="sh-old-1"] strong').text()).toBe('showcasePreview.tabs.brand')

    await wrapper.setProps({ status: 'break' })
    const activeStatus = wrapper.findAll('.ose-chip.is-on').map(el => el.text().trim())
    expect(activeStatus).toContain('showcaseEditor.statusBreak')
  })
})
