// REQ-045 Wave 5：画师公开页就地编辑抽屉（营业状态快切 + 草稿/发布/放弃双态隔离）组件测试
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const apiMock = vi.hoisted(() => ({
  getShowcase: vi.fn(),
  saveShowcaseDraft: vi.fn(),
  publishShowcase: vi.fn(),
  discardShowcaseDraft: vi.fn(),
  updateProfile: vi.fn()
}))

vi.mock('../../../api/index', () => ({
  artistApi: apiMock
}))

vi.mock('vue-i18n', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    useI18n: () => ({ t: (key: string) => key })
  }
})

import OwnerShowcaseDrawer from '../OwnerShowcaseDrawer.vue'

describe('OwnerShowcaseDrawer（就地门面编辑与草稿隔离）', () => {
  beforeEach(() => {
    apiMock.getShowcase.mockReset().mockResolvedValue({ published: null, draft: null, hasDraft: false })
    apiMock.saveShowcaseDraft.mockReset().mockImplementation(async (cfg) => ({
      published: null,
      draft: cfg,
      hasDraft: true
    }))
    apiMock.publishShowcase.mockReset().mockImplementation(async (cfg) => ({
      published: cfg,
      draft: null,
      hasDraft: false
    }))
    apiMock.discardShowcaseDraft.mockReset().mockResolvedValue({ published: null, draft: null, hasDraft: false })
    apiMock.updateProfile.mockReset().mockResolvedValue({})
  })

  it('营业状态快切调用 updateProfile 并派发 status-updated', async () => {
    const wrapper = mount(OwnerShowcaseDrawer, {
      props: { status: 'open', templateId: 'classic', paletteId: 'paper', accentColor: null }
    })
    await flushPromises()

    const breakBtn = wrapper.findAll('.ose-chip').find(b => b.text().trim() === 'showcaseEditor.statusBreak')!
    await breakBtn.trigger('click')
    await flushPromises()

    expect(apiMock.updateProfile).toHaveBeenCalledWith({ status: 'break' })
    expect(wrapper.emitted('status-updated')?.[0]).toEqual(['break'])
  })

  it('修改模板/骨架后保存草稿不触发发布；发布与放弃分别走对应接口并通知父级', async () => {
    const wrapper = mount(OwnerShowcaseDrawer, {
      props: { status: 'open', templateId: 'classic', paletteId: 'paper', accentColor: null }
    })
    await flushPromises()

    const folioBtn = wrapper.findAll('.ose-chip').find(b => b.text().trim() === 'folio')!
    await folioBtn.trigger('click')
    expect(wrapper.emitted('preview-change')?.at(-1)?.[0]).toMatchObject({ templateId: 'folio' })

    const saveDraftBtn = wrapper.findAll('.ose-btn').find(b => b.text().trim() === 'showcaseEditor.saveDraft')!
    await saveDraftBtn.trigger('click')
    await flushPromises()
    expect(apiMock.saveShowcaseDraft).toHaveBeenCalledTimes(1)
    expect(apiMock.publishShowcase).not.toHaveBeenCalled()

    const publishBtn = wrapper.findAll('.ose-btn').find(b => b.text().trim() === 'showcaseEditor.publish')!
    await publishBtn.trigger('click')
    await flushPromises()
    expect(apiMock.publishShowcase).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('published')).toHaveLength(1)

    // 再修改一次后放弃草稿，preview-change 复位为 null
    const classicBtn = wrapper.findAll('.ose-chip').find(b => b.text().trim() === 'classic')!
    await classicBtn.trigger('click')
    const discardBtn = wrapper.findAll('.ose-btn').find(b => b.text().trim() === 'showcaseEditor.discardDraft')!
    await discardBtn.trigger('click')
    await flushPromises()
    expect(apiMock.discardShowcaseDraft).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('preview-change')?.at(-1)).toEqual([null])
  })

  it('保存已加载草稿时保留强调色与空模块，并发送 revision', async () => {
    const draft = { v: 1, skeleton: 'brand', blocks: [], templateId: 'folio', paletteId: 'ink', accentColor: '#123456' }
    apiMock.getShowcase.mockResolvedValue({ published: null, draft, hasDraft: true, revision: 'a'.repeat(64) })
    const wrapper = mount(OwnerShowcaseDrawer, {
      props: { status: 'open', templateId: 'classic', paletteId: 'paper', accentColor: '#abcdef' }
    })
    await flushPromises()
    await wrapper.findAll('.ose-btn').find(button => button.text() === 'showcaseEditor.saveDraft')!.trigger('click')
    await flushPromises()
    expect(apiMock.saveShowcaseDraft).toHaveBeenCalledWith(draft, 'a'.repeat(64))
  })

  it('加载失败时禁止以默认配置发布', async () => {
    apiMock.getShowcase.mockRejectedValue(new Error('offline'))
    const wrapper = mount(OwnerShowcaseDrawer, {
      props: { status: 'open', templateId: 'classic', paletteId: 'paper', accentColor: null }
    })
    await flushPromises()
    const publish = wrapper.findAll('.ose-btn').find(button => button.text() === 'showcaseEditor.publish')!
    expect(publish.attributes('disabled')).toBeDefined()
    await publish.trigger('click')
    expect(apiMock.publishShowcase).not.toHaveBeenCalled()
  })
})
