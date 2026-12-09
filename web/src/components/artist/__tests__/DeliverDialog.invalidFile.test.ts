// issue #145 条目 8：不合法文件仍留在上传列表——:limit=1 下它占位，
// 再选文件只触发无处理器的 onExceed（静默无反应）；校验失败应直接从列表移除
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import DeliverDialog from '../DeliverDialog.vue'

const h = vi.hoisted(() => ({ msgError: vi.fn() }))

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), error: h.msgError, warning: vi.fn() },
  ElMessageBox: { confirm: vi.fn() }
}))
vi.mock('../../../api/index', () => ({
  artistApi: { deliver: vi.fn(), deliverNoFile: vi.fn() },
  uploadApi: { deliverable: vi.fn() }
}))

const EP_STUBS = {
  'el-dialog': {
    props: ['modelValue', 'title'],
    emits: ['update:modelValue'],
    template: '<div class="dialog-stub"><slot /><slot name="footer" /></div>'
  },
  'el-radio-group': { props: ['modelValue'], template: '<div><slot /></div>' },
  'el-radio-button': { props: ['value'], template: '<button><slot /></button>' },
  'el-upload': { props: ['onChange', 'onRemove'], template: '<div><slot /><slot name="tip" /></div>' },
  'el-alert': { props: ['type', 'closable', 'showIcon'], template: '<div><slot /></div>' },
  'el-icon': { template: '<i><slot /></i>' },
  'el-button': { props: ['type', 'loading', 'disabled'], template: '<button :disabled="disabled"><slot /></button>' },
  Upload: { template: '<span />' }
}

interface DeliverVM {
  deliverFileList: { uid: number; name: string }[]
  deliverFile: File | null
  handleDeliverFile: (file: unknown, fileList?: unknown[]) => void
}

function mountDialog() {
  const wrapper = mount(DeliverDialog, {
    props: { modelValue: true, orderId: 1 },
    global: { stubs: EP_STUBS, mocks: { $t: (key: string) => key } }
  })
  return wrapper.vm as unknown as DeliverVM
}

function uploadFile(name: string, uid: number) {
  return { name, size: 1024, uid, status: 'ready', raw: new File(['x'], name) }
}

beforeEach(() => {
  h.msgError.mockReset()
})

describe('DeliverDialog 非法文件移出列表（#145 条目 8）', () => {
  it('扩展名不合法：提示后从列表移除，limit=1 的位被释放，下一次选择可用', async () => {
    const vm = mountDialog()
    const bad = uploadFile('virus.exe', 1)
    vm.deliverFileList = [bad]

    vm.handleDeliverFile(bad, [bad])

    expect(h.msgError).toHaveBeenCalledWith('orderDetail.invalidFileType')
    expect(vm.deliverFileList).toHaveLength(0)

    const good = uploadFile('final.png', 2)
    vm.handleDeliverFile(good, [good])
    expect(vm.deliverFile).not.toBeNull()
    expect((vm.deliverFile as File).name).toBe('final.png')
    expect(h.msgError).toHaveBeenCalledTimes(1) // 合法文件不再报错
  })

  it('超限文件同样被移出列表', () => {
    const vm = mountDialog()
    const big = { ...uploadFile('huge.png', 3), size: 50 * 1024 * 1024 + 1 }
    vm.deliverFileList = [big]

    vm.handleDeliverFile(big, [big])

    expect(h.msgError).toHaveBeenCalledWith('orderDetail.fileTooLarge')
    expect(vm.deliverFileList).toHaveLength(0)
    expect(vm.deliverFile).toBeNull()
  })
})
