// #145-14 / #145-15 回归：快速发作品的敏感词提示与多图中途失败
// 覆盖：① createArtwork 返回 warning.sensitiveWords → 必须与作品管理页同口径提示（旧实现 await 丢掉返回值）；
//        ② 多图逐张创建时第 N 张失败 → 已建作品必须被 best-effort 撤回（重试不再产生重复）；
//        ③ 撤回本身失败（网络/权限）→ 如实报出「已建 N 件未能撤回」，不许静默留重复。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const h = vi.hoisted(() => ({
  push: vi.fn(),
  msgSuccess: vi.fn(),
  msgError: vi.fn(),
  msgWarning: vi.fn(),
  confirm: vi.fn(() => Promise.resolve('confirm')),
  createArtwork: vi.fn(),
  deleteArtwork: vi.fn(),
  uploadImage: vi.fn(),
  fetchProfile: vi.fn(() => Promise.resolve())
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: h.push })
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

vi.mock('element-plus', () => ({
  ElMessage: { success: h.msgSuccess, error: h.msgError, warning: h.msgWarning, info: vi.fn() },
  ElMessageBox: { confirm: h.confirm }
}))

vi.mock('../../../../stores/artist.js', () => ({
  useArtistStore: () => ({
    profile: null,
    subdomain: 'alice',
    fetchProfile: h.fetchProfile
  })
}))

vi.mock('../../../../api/index.js', () => ({
  artistApi: { createArtwork: h.createArtwork, deleteArtwork: h.deleteArtwork },
  uploadApi: { image: h.uploadImage }
}))

vi.mock('../../../../utils/track.js', () => ({
  trackEvent: vi.fn()
}))

import QuickActions from '../QuickActions.vue'
import { QUICK_ACTIONS_KEY } from '../QuickActions.vue'

function mountWithPublish() {
  localStorage.setItem(QUICK_ACTIONS_KEY, JSON.stringify(['publish']))
  return mount(QuickActions, {
    global: {
      mocks: { $t: (key: string) => key },
      stubs: { 'el-icon': { template: '<i><slot /></i>' } }
    }
  })
}

/** 模拟一次「粘贴 N 张图」→ 走 usePasteUpload → doPublish */
async function pasteImages(names: string[]) {
  const files = names.map(n => new File(['x'.repeat(1024)], n, { type: 'image/png' }))
  const event = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData?: { items: unknown[] } }
  event.clipboardData = {
    items: files.map(file => ({ kind: 'file', type: 'image/png', getAsFile: () => file }))
  }
  document.dispatchEvent(event)
  await flushPromises()
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  h.confirm.mockImplementation(() => Promise.resolve('confirm'))
  h.deleteArtwork.mockResolvedValue({ success: true })
  h.uploadImage.mockImplementation((file: File) =>
    Promise.resolve({ filePath: `/img/${file.name}`, originalName: file.name }))
})

describe('#145-14 发布敏感词提示', () => {
  it('createArtwork 返回 warning.sensitiveWords → 弹出命中提示（不吞掉 warning）', async () => {
    h.createArtwork.mockResolvedValue({ id: 7, warning: { sensitiveWords: ['血腥', '暴力'] } })
    const wrapper = mountWithPublish()
    await flushPromises()

    await pasteImages(['a.png'])

    expect(h.createArtwork).toHaveBeenCalledTimes(1)
    expect(h.msgWarning).toHaveBeenCalledWith('compliance.warning.hit')
    expect(h.msgSuccess).toHaveBeenCalledWith('quickAction.published')

    wrapper.unmount()
  })

  it('无 warning 时不打扰（不多弹提示）', async () => {
    h.createArtwork.mockResolvedValue({ id: 8 })
    const wrapper = mountWithPublish()
    await flushPromises()

    await pasteImages(['a.png'])

    expect(h.msgWarning).not.toHaveBeenCalledWith('compliance.warning.hit')

    wrapper.unmount()
  })
})

describe('#145-15 多图发布中途失败', () => {
  it('第 2 张创建失败 → 撤回已建的第 1 张，并报发布失败', async () => {
    h.createArtwork
      .mockResolvedValueOnce({ id: 11 })
      .mockRejectedValueOnce(new Error('create failed'))
    const wrapper = mountWithPublish()
    await flushPromises()

    await pasteImages(['a.png', 'b.png'])

    expect(h.createArtwork).toHaveBeenCalledTimes(2)
    expect(h.deleteArtwork).toHaveBeenCalledTimes(1)
    expect(h.deleteArtwork).toHaveBeenCalledWith(11)
    expect(h.msgError).toHaveBeenCalledWith('create failed')
    expect(h.msgSuccess).not.toHaveBeenCalledWith('quickAction.published')

    wrapper.unmount()
  })

  it('撤回失败 → 如实报出未撤回件数（不许静默留重复）', async () => {
    h.createArtwork
      .mockResolvedValueOnce({ id: 21 })
      .mockRejectedValueOnce(new Error('create failed'))
    h.deleteArtwork.mockRejectedValue(new Error('network down'))
    const wrapper = mountWithPublish()
    await flushPromises()

    await pasteImages(['a.png', 'b.png'])

    expect(h.deleteArtwork).toHaveBeenCalledWith(21)
    expect(h.msgWarning).toHaveBeenCalledWith('quickAction.publishCleanupFailed')

    wrapper.unmount()
  })
})
