// orderFormRefs #145-19：参考图上传失败时，EP 会从列表移除条目，但 blob: 预览 URL 不会自动释放。
// 回归口径：失败分支按 uid 找回条目并 revoke——撤掉修复后本用例转红（revoke 0 次）。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { useOrderFormRefUpload } from '../orderFormRefs'
import type { RefFileItem } from '../../views/client/order-form/types'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: { value: 'zh-CN' } })
}))

vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }
}))

const h = vi.hoisted(() => ({
  reference: vi.fn(),
  getAnonToken: vi.fn()
}))

vi.mock('../../api/index.js', () => ({
  uploadApi: { reference: h.reference }
}))

vi.mock('../../utils/track.js', () => ({
  getAnonToken: h.getAnonToken,
  getFreshAnonToken: h.getAnonToken
}))

function setup() {
  let api!: ReturnType<typeof useOrderFormRefUpload>
  const wrapper = mount({
    setup() {
      api = useOrderFormRefUpload()
      return () => null
    }
  })
  return { wrapper, api: () => api }
}

function fileWithUid(name: string, uid: string): File {
  const file = new File(['x'], name, { type: 'image/png' })
  Object.defineProperty(file, 'uid', { value: uid, writable: true, configurable: true })
  return file
}

beforeEach(() => {
  vi.clearAllMocks()
  h.getAnonToken.mockResolvedValue('anon-token-test')
  h.reference.mockReset()
})

describe('orderFormRefs 失败分支释放 blob 预览（#145-19）', () => {
  it('上传失败 → 按 uid 找回条目并 revoke 其 blob: URL', async () => {
    const { api } = setup()
    api().refFileList.value = [
      { name: 'x.png', url: 'blob:http://localhost/u-1', uid: 'u-1', status: 'ready' } as RefFileItem
    ]
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    h.reference.mockRejectedValueOnce(new Error('upload failed'))

    await expect(api().handleRefUpload({ file: fileWithUid('x.png', 'u-1') as File & { uid: string } }))
      .rejects.toThrow('upload failed')
    await flushPromises()

    expect(revoke).toHaveBeenCalledTimes(1)
    expect(revoke).toHaveBeenCalledWith('blob:http://localhost/u-1')
    revoke.mockRestore()
  })

  it('失败条目已是服务端 URL（无 blob）→ 不误 revoke', async () => {
    const { api } = setup()
    api().refFileList.value = [
      { name: 'x.png', url: 'https://cdn.example.com/x.png', uid: 'u-2', status: 'success', filePath: 'refs/x.png' } as RefFileItem
    ]
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    h.reference.mockRejectedValueOnce(new Error('upload failed'))

    await expect(api().handleRefUpload({ file: fileWithUid('x.png', 'u-2') as File & { uid: string } }))
      .rejects.toThrow('upload failed')

    expect(revoke).not.toHaveBeenCalled()
    revoke.mockRestore()
  })
})
