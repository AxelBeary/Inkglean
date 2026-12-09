// issue #145 条目 4：清空正式位输入后 v-model 变 null/NaN，旧校验把它当 0 放行，
// 开关仍开却提交 batchLimit: null（后端接受）→ 静默解除名额限制、可超接单
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { shallowMount, flushPromises } from '@vue/test-utils'

const h = vi.hoisted(() => ({
  getProfile: vi.fn(),
  updateProfile: vi.fn(),
  msgWarning: vi.fn()
}))

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), warning: h.msgWarning, error: vi.fn() }
}))
vi.mock('../../../api/index.js', () => ({
  artistApi: { getProfile: h.getProfile, updateProfile: h.updateProfile }
}))

import SlotManage from '../SlotManage.vue'

interface SlotManageVM {
  form: {
    batchLimitEnabled: boolean
    batchLimit: number | null
    bufferLimit: number | null
  }
  save: () => Promise<void>
}

const PROFILE = {
  status: 'open',
  batch_limit: 0,
  buffer_limit: 0,
  monthly_quota: null,
  auto_promote: 0,
  hide_queue_position: 0,
  hide_promote_notify: 0,
  buffer_short_form: 0
}

function mountPage() {
  const wrapper = shallowMount(SlotManage, {
    global: {
      mocks: { $t: (key: string) => key },
      directives: { loading: () => {} }
    }
  })
  return wrapper.vm as unknown as SlotManageVM
}

beforeEach(() => {
  h.getProfile.mockReset()
  h.updateProfile.mockReset()
  h.msgWarning.mockReset()
  h.getProfile.mockResolvedValue(PROFILE)
  h.updateProfile.mockResolvedValue({})
})

describe('SlotManage 名额输入归一（#145 条目 4）', () => {
  it('正式位清空（null）时拦住保存：不发请求、不静默关闭名额限制', async () => {
    const vm = mountPage()
    await flushPromises()
    vm.form.batchLimitEnabled = true
    vm.form.batchLimit = null
    vm.form.bufferLimit = 2 // 旧逻辑 null+2 ≥ 1 被判为合法

    await vm.save()

    expect(h.msgWarning).toHaveBeenCalledWith('settings.slotMinError')
    expect(h.updateProfile).not.toHaveBeenCalled()
  })

  it('合法值照常提交，且提交的是数字而非 null', async () => {
    const vm = mountPage()
    await flushPromises()
    vm.form.batchLimitEnabled = true
    vm.form.batchLimit = 3
    vm.form.bufferLimit = 1

    await vm.save()

    expect(h.updateProfile).toHaveBeenCalledWith(
      expect.objectContaining({ batchLimit: 3, bufferLimit: 1 })
    )
  })
})
