// PR146 审计 m5（深调 m-9 回归）：订单图库批量上传——全部被前端校验拦下时不得再弹「上传成功」；
// 至少一张真的传上去才报成功，且只报一次。
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  upload: vi.fn(),
  addReference: vi.fn()
}))

vi.mock('element-plus', () => ({ ElMessage: { success: h.success, error: h.error } }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('../../api/index', () => ({ artistApi: { addReference: h.addReference, setFocusImage: vi.fn() } }))
vi.mock('../useDropGuard', () => ({
  useDropGuard: () => ({ guardDragEnter: () => true, guardDragOver: () => true, guardDrop: () => true })
}))
vi.mock('../../utils/anonUpload', () => ({
  uploadReferenceWithAnonToken: h.upload,
  AnonTokenUnavailableError: class extends Error {}
}))

import { useOrderGallery } from '../useOrderGallery'
import { MAX_IMAGE_BYTES } from '../../constants/upload'

function img(name: string, size = 1024) {
  const f = new File(['x'], name, { type: 'image/png' })
  Object.defineProperty(f, 'size', { value: size })
  return f
}

function setup() {
  const applyOrder = vi.fn()
  const onRefresh = vi.fn()
  return { g: useOrderGallery({ routeId: 1, onRefresh, applyOrder }), applyOrder, onRefresh }
}

describe('useOrderGallery 批量上传成功提示（PR146 审计 m5）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.upload.mockImplementation(async (file: File) => ({ token: 'upload-token', uploaded: { filePath: '/u/' + file.name, originalName: file.name, size: file.size } }))
    h.addReference.mockResolvedValue({ id: 1 })
  })

  it('全部被校验拦下（超大 + 非图片）→ 只报对应错误，不报「上传成功」，也不发上传请求', async () => {
    const { g } = setup()
    const notImage = new File(['x'], 'a.txt', { type: 'text/plain' })
    await g.uploadGalleryFiles([img('big.png', MAX_IMAGE_BYTES + 1), notImage])

    expect(h.error).toHaveBeenCalledWith('orderDetail.galleryTooBig')
    expect(h.error).toHaveBeenCalledWith('orderDetail.galleryNotImage')
    expect(h.upload).not.toHaveBeenCalled()
    expect(h.success).not.toHaveBeenCalled()
    expect(g.galleryUploading.value).toBe(false)
  })

  it('一张超大 + 一张合法 → 合法那张上传并关联，「上传成功」只报一次', async () => {
    const { g, applyOrder } = setup()
    await g.uploadGalleryFiles([img('big.png', MAX_IMAGE_BYTES + 1), img('ok.png')])

    expect(h.upload).toHaveBeenCalledTimes(1)
    expect(h.addReference).toHaveBeenCalledWith(
      1,
      { filePath: '/u/ok.png', fileName: 'ok.png', fileSize: 1024 },
      { headers: { 'x-anon-token': 'upload-token' } }
    )
    expect(applyOrder).toHaveBeenCalledTimes(1)
    expect(h.success).toHaveBeenCalledTimes(1)
    expect(h.success).toHaveBeenCalledWith('orderDetail.galleryUploadSuccess')
  })
})
