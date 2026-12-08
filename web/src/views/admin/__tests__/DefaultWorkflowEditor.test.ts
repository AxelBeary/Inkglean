// 默认流程模板「重置」确认框的拒绝分支：用户放弃不是错误，不该弹空内容的 error toast。
// 如实说明（PR #146 复审 N1）：本组件未开 distinguishCancelAndClose，Element Plus 2.x 下
// 取消 / ESC / ✕ / 点遮罩一律以 'cancel' reject（messageBox.mjs onAction），'close' 在当前配置下不会出现；
// 'close' 用例锁的是防御性分支（以后若开启该选项也不弹空 toast），不是线上已发生的缺陷。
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

  it('防御性：确认框以 close reject（仅 distinguishCancelAndClose 时才会出现）也不弹错误、不发重置请求', async () => {
    hoisted.confirm.mockRejectedValue('close')
    await clickReset()
    expect(hoisted.msgError).not.toHaveBeenCalled()
    expect(hoisted.resetDefaultWorkflow).not.toHaveBeenCalled()
  })

  it('取消 / ESC / ✕（当前配置下均为 cancel）不弹错误 toast', async () => {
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
