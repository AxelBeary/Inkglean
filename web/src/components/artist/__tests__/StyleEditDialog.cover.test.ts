// issue #145 条目 2：封面上传即时 PUT 成功后必须回写父级行，
// 否则取消重开后按旧 props 初始化，下一次保存把旧封面写回、新文件成孤儿
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import StyleEditDialog from '../StyleEditDialog.vue'

const hoisted = vi.hoisted(() => ({
  updateArtStyle: vi.fn(),
  createArtStyle: vi.fn(),
  image: vi.fn()
}))

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('element-plus', () => ({ ElMessage: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))
vi.mock('../../../api/index', () => ({
  artistApi: {
    updateArtStyle: hoisted.updateArtStyle,
    createArtStyle: hoisted.createArtStyle
  },
  uploadApi: { image: hoisted.image }
}))

const EP_STUBS = {
  'el-dialog': {
    props: ['modelValue', 'title', 'width'],
    emits: ['update:modelValue'],
    template: '<div class="dialog-stub"><slot /><slot name="footer" /></div>'
  },
  'el-form': { template: '<form><slot /></form>' },
  'el-form-item': { props: ['label', 'required'], template: '<div><slot /></div>' },
  'el-input': { props: ['modelValue'], template: '<input />' },
  'el-image': { props: ['src', 'fit'], template: '<img class="cover-preview-stub" />' },
  'el-upload': { props: ['httpRequest', 'showFileList', 'autoUpload', 'accept'], template: '<div><slot /></div>' },
  'el-button': {
    props: ['size', 'loading', 'text', 'type'],
    emits: ['click'],
    template: '<button @click="$emit(\'click\')"><slot /></button>'
  },
  'el-checkbox': { props: ['modelValue'], template: '<label><slot /></label>' }
}

interface DialogVM {
  uploadCover: (opts: { file: File }) => Promise<void>
  saveStyle: () => Promise<void>
  styleForm: { name: string; description: string; cover_image: string }
}

interface StyleLite {
  id: number
  name: string
  description?: string | null
  cover_image?: string | null
}

function mountDialog(style: StyleLite) {
  return mount(StyleEditDialog, {
    props: { modelValue: false, style },
    global: { stubs: EP_STUBS, mocks: { $t: (key: string) => key } }
  })
}

describe('StyleEditDialog 封面回写（#145 条目 2）', () => {
  beforeEach(() => {
    hoisted.updateArtStyle.mockReset()
    hoisted.createArtStyle.mockReset()
    hoisted.image.mockReset()
    hoisted.updateArtStyle.mockResolvedValue({})
    hoisted.image.mockResolvedValue({ filePath: '/uploads/new.png' })
  })

  it('上传成功回写父级行：取消重开再保存不会把旧封面写回', async () => {
    const style = { id: 7, name: '赛博', description: '', cover_image: 'old.png' }
    const wrapper = mountDialog(style)
    const vm = wrapper.vm as unknown as DialogVM

    await wrapper.setProps({ modelValue: true }) // 打开：按当前 props 初始化（旧封面）
    expect(vm.styleForm.cover_image).toBe('old.png')

    const file = new File(['x'], 'new.png', { type: 'image/png' })
    await vm.uploadCover({ file })
    expect(hoisted.updateArtStyle).toHaveBeenCalledWith(7, { cover_image: '/uploads/new.png' })

    // 父级回写（ArtStyleManager 的 onStyleCoverSaved 收到 cover-saved 后改行）
    const emitted = wrapper.emitted('cover-saved')
    expect(emitted).toBeTruthy()
    expect(emitted![0][0]).toEqual({ id: 7, cover: '/uploads/new.png' })
    style.cover_image = (emitted![0][0] as { cover: string }).cover

    // 取消后重开：表单必须按已回写的新封面初始化
    await wrapper.setProps({ modelValue: false })
    await wrapper.setProps({ modelValue: true })
    await flushPromises()
    expect(vm.styleForm.cover_image).toBe('/uploads/new.png')

    vm.styleForm.name = '赛博 2'
    await vm.saveStyle()
    expect(hoisted.updateArtStyle).toHaveBeenLastCalledWith(
      7,
      expect.objectContaining({ name: '赛博 2', cover_image: '/uploads/new.png' })
    )
  })
})
