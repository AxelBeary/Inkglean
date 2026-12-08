// 默认流程模板「重置」确认框的拒绝分支：
// ElMessageBox 对「取消」和「ESC/右上角关闭」分别以 'cancel' / 'close' 字符串 reject，
// 两者都不是错误，不该弹空内容的 error toast（回归 2026-12-08 深调 m8）。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import DefaultWorkflowEditor from '../DefaultWorkflowEditor.vue'

const hoisted = vi.hoisted(() => ({
  confirm: vi.fn(),
  msgError: vi.fn(),
  msgSuccess: vi.fn(),
  resetDefaultWorkflow: vi.fn()
}))

vi.mock('element-plus', () => ({
  ElMessage: { error: hoisted.msgError, success: hoisted.msgSuccess },
  ElMessageBox: { confirm: hoisted.confirm }
}))

vi.mock('../../../api/index.js', () => ({
  adminApi: { resetDefaultWorkflow: hoisted.resetDefaultWorkflow }
}))

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

const STUBS = {
  'el-card': { template: '<div><slot /></div>' },
  'el-button': { emits: ['click'], template: '<button @click="$emit(\'click\')"><slot /></button>' },
  // 暴露 load（组件通过 ref 调它重载）；缺了会由 catch 兜成一条真实 error toast，干扰断言
  WorkflowPaymentEditor: { template: '<div />', methods: { load: () => Promise.resolve() } }
}

async function clickReset() {
  const wrapper = mount(DefaultWorkflowEditor, {
    global: { stubs: STUBS, mocks: { $t: (key: string) => key } }
  })
  await wrapper.find('.reset-btn').trigger('click')
  await flushPromises()
  wrapper.unmount()
}

describe('DefaultWorkflowEditor 重置模板确认框', () => {
  beforeEach(() => {
    hoisted.confirm.mockReset()
    hoisted.msgError.mockReset()
    hoisted.msgSuccess.mockReset()
    hoisted.resetDefaultWorkflow.mockReset()
  })

  it('ESC/✕ 关闭（close）不弹空错误 toast，也不发重置请求', async () => {
    hoisted.confirm.mockRejectedValue('close')
    await clickReset()
    expect(hoisted.msgError).not.toHaveBeenCalled()
    expect(hoisted.resetDefaultWorkflow).not.toHaveBeenCalled()
  })

  it('点「取消」（cancel）同样不弹', async () => {
    hoisted.confirm.mockRejectedValue('cancel')
    await clickReset()
    expect(hoisted.msgError).not.toHaveBeenCalled()
  })

  it('真实失败仍提示，成功路径照常重置', async () => {
    hoisted.confirm.mockResolvedValue(undefined)
    hoisted.resetDefaultWorkflow.mockRejectedValueOnce(new Error('boom'))
    await clickReset()
    expect(hoisted.msgError).toHaveBeenCalledWith('boom')

    hoisted.msgError.mockReset()
    hoisted.resetDefaultWorkflow.mockResolvedValueOnce(undefined)
    await clickReset()
    expect(hoisted.resetDefaultWorkflow).toHaveBeenCalledTimes(2)
    expect(hoisted.msgSuccess).toHaveBeenCalledWith('admin.resetDone')
    expect(hoisted.msgError).not.toHaveBeenCalled()
  })
})
