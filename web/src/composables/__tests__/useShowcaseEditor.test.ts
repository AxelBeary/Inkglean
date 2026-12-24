import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { useShowcaseEditor } from '../useShowcaseEditor'
import { replaceSession } from '../../api/modules/session-ownership'
import type { ArtistShowcaseState, ShowcaseConfig } from '../../api/types'

const api = vi.hoisted(() => ({
  getShowcase: vi.fn(), saveShowcaseDraft: vi.fn(), publishShowcase: vi.fn(), discardShowcaseDraft: vi.fn()
}))
vi.mock('../../api/index', () => ({ artistApi: api }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('element-plus', () => ({ ElMessage: { success: vi.fn() } }))

const config: ShowcaseConfig = {
  v: 1, skeleton: 'brand', blocks: [], templateId: 'folio', paletteId: 'moss', accentColor: null
}
const state = (draft: ShowcaseConfig | null = null, revision = 'r1'): ArtistShowcaseState => ({
  published: config, draft, hasDraft: draft !== null, revision
})
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
function setup() {
  let editor!: ReturnType<typeof useShowcaseEditor>
  const wrapper = mount(defineComponent({ setup() { editor = useShowcaseEditor(); return () => h('main') } }))
  return { editor, wrapper }
}

beforeEach(() => {
  api.getShowcase.mockReset().mockResolvedValue(state())
  api.saveShowcaseDraft.mockReset().mockImplementation(async draft => state(draft, 'r2'))
  api.publishShowcase.mockReset().mockImplementation(async published => ({ ...state(null, 'r3'), published }))
  api.discardShowcaseDraft.mockReset().mockResolvedValue(state(null, 'r4'))
})
afterEach(() => { vi.clearAllMocks() })

describe('useShowcaseEditor', () => {
  it('preserves empty blocks and all appearance fields when saving an existing config', async () => {
    const { editor, wrapper } = setup()
    await flushPromises()
    expect(editor.config.value).toEqual(config)
    await editor.saveDraft()
    expect(api.saveShowcaseDraft).toHaveBeenCalledWith(config, 'r1')
    expect(editor.dirty.value).toBe(false)
    wrapper.unmount()
  })

  it('prevents edits and writes until the initial state has loaded', async () => {
    const pending = deferred<ArtistShowcaseState>()
    api.getShowcase.mockReturnValue(pending.promise)
    const { editor, wrapper } = setup()
    editor.update({ templateId: 'gallery' })
    await editor.publish()
    expect(api.publishShowcase).not.toHaveBeenCalled()
    pending.resolve(state())
    await flushPromises()
    expect(editor.config.value.templateId).toBe('folio')
    wrapper.unmount()
  })

  it('keeps failed loads blocked and supports an explicit retry', async () => {
    api.getShowcase.mockRejectedValueOnce(new Error('offline'))
    const { editor, wrapper } = setup()
    await flushPromises()
    expect(editor.error.value).toBe('load')
    await editor.publish()
    expect(api.publishShowcase).not.toHaveBeenCalled()
    await editor.load()
    expect(editor.editable.value).toBe(true)
    wrapper.unmount()
  })

  it('preserves a saved draft accent and only previews the draft or local changes', async () => {
    const draft = { ...config, accentColor: '#123456' }
    api.getShowcase.mockResolvedValue(state(draft))
    const { editor, wrapper } = setup()
    await flushPromises()
    expect(editor.preview.value?.accentColor).toBe('#123456')
    await editor.saveDraft()
    expect(api.saveShowcaseDraft).toHaveBeenCalledWith(draft, 'r1')
    await editor.publish()
    expect(api.publishShowcase).toHaveBeenCalledWith(draft, 'r2')
    expect(editor.preview.value).toBeNull()
    wrapper.unmount()
  })

  it('preserves local changes on conflict and blocks further writes until reload', async () => {
    api.publishShowcase.mockRejectedValue({ status: 409 })
    const { editor, wrapper } = setup()
    await flushPromises()
    editor.update({ skeleton: 'shop' })
    await editor.publish()
    expect(editor.config.value.skeleton).toBe('shop')
    expect(editor.error.value).toBe('conflict')
    await editor.saveDraft()
    expect(api.saveShowcaseDraft).not.toHaveBeenCalled()
    await editor.load()
    expect(editor.config.value.skeleton).toBe('brand')
    expect(editor.editable.value).toBe(true)
    wrapper.unmount()
  })

  it('prevents overlapping writes and editing while a write is pending', async () => {
    const pending = deferred<ArtistShowcaseState>()
    api.saveShowcaseDraft.mockReturnValue(pending.promise)
    const { editor, wrapper } = setup()
    await flushPromises()
    const saving = editor.saveDraft()
    editor.update({ skeleton: 'shop' })
    await editor.publish()
    expect(api.publishShowcase).not.toHaveBeenCalled()
    expect(editor.config.value.skeleton).toBe('brand')
    pending.resolve(state(config, 'r2'))
    await saving
    wrapper.unmount()
  })

  it('ignores responses after unmount and serializes legacy template aliases', async () => {
    const pending = deferred<ArtistShowcaseState>()
    api.getShowcase.mockReturnValue(pending.promise)
    const first = setup()
    first.wrapper.unmount()
    pending.resolve(state({ ...config, templateId: 'dark-gallery' }))
    await flushPromises()
    expect(first.editor.ready.value).toBe(false)
    api.getShowcase.mockResolvedValue(state({ ...config, templateId: 'dark-gallery' }))
    const second = setup()
    await flushPromises()
    await second.editor.publish()
    expect(api.publishShowcase).toHaveBeenCalledWith(expect.objectContaining({ templateId: 'gallery' }), 'r1')
    second.wrapper.unmount()
  })

  it('discards against the loaded revision and restores the published snapshot', async () => {
    api.getShowcase.mockResolvedValue(state({ ...config, skeleton: 'shop' }))
    const { editor, wrapper } = setup()
    await flushPromises()
    await editor.discard()
    expect(api.discardShowcaseDraft).toHaveBeenCalledWith('r1')
    expect(editor.config.value).toEqual(config)
    expect(editor.hasDraft.value).toBe(false)
    wrapper.unmount()
  })
  it('blocks old editor state after changing accounts even when the component survives', async () => {
    const { editor, wrapper } = setup()
    await flushPromises()
    replaceSession()
    editor.update({ skeleton: 'shop' })
    await editor.publish()
    expect(api.publishShowcase).not.toHaveBeenCalled()
    expect(editor.ready.value).toBe(false)
    wrapper.unmount()
  })
})
