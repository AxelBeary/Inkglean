// #188-3：InviteCodesDialog 邀请码列表请求序号门闩（回归）
// 缺陷形态：翻页的慢请求 A 与切筛选的快请求 B 并发，A 后到 → 旧页/旧筛选数据覆盖 B，
//           且 A 的 finally 会把 B 尚在飞行的 loading 提前关掉。
// 修复后：先发后到的旧响应既不覆盖列表、也不动 loading（同 ReportManage.vue B7-F0288 范式）。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import InviteCodesDialog from '../../../components/admin/artist-manage/InviteCodesDialog.vue'

const h = vi.hoisted(() => ({
  getInviteCodes: vi.fn(),
  generateInviteCodes: vi.fn(),
  getInviteCodeUses: vi.fn(),
  revokeInviteCode: vi.fn(),
  msgSuccess: vi.fn(),
  msgError: vi.fn(),
  msgWarning: vi.fn(),
  confirm: vi.fn()
}))

vi.mock('../../../api/index.js', () => ({
  adminApi: {
    getInviteCodes: h.getInviteCodes,
    generateInviteCodes: h.generateInviteCodes,
    getInviteCodeUses: h.getInviteCodeUses,
    revokeInviteCode: h.revokeInviteCode
  }
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

vi.mock('../../../i18n/index.js', () => ({
  i18n: { global: { t: (key: string) => key } },
  setLocale: vi.fn()
}))

vi.mock('element-plus', () => ({
  ElMessage: { success: h.msgSuccess, error: h.msgError, warning: h.msgWarning },
  ElMessageBox: { confirm: h.confirm }
}))

vi.mock('../../../components/artist/visual/CardHead.vue', () => ({
  default: { name: 'CardHead', template: '<div />' }
}))

const EP_STUBS = {
  'el-button': {
    inheritAttrs: false,
    props: ['loading', 'disabled'],
    template: '<button type="button" :disabled="disabled || loading" @click="$emit(\'click\')"><slot /></button>'
  },
  'el-table': { template: '<div class="table-stub"><slot /></div>' },
  'el-table-column': { template: '<div class="col-stub" />' },
  'el-select': { template: '<div><slot /></div>' },
  'el-option': { template: '<div />' },
  'el-tag': { template: '<span><slot /></span>' },
  'el-pagination': { template: '<div />' },
  'el-input-number': { template: '<div />' },
  'el-dialog': {
    name: 'ElDialog',
    props: ['modelValue'],
    template: '<div v-if="modelValue" class="dialog-stub"><slot /></div>'
  },
  'el-input': {
    props: ['modelValue'],
    template: '<input :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />'
  },
  'el-form': { template: '<div><slot /></div>' },
  'el-form-item': { template: '<div><slot /></div>' },
  'el-empty': { name: 'ElEmpty', template: '<div class="empty-stub" />' }
}

interface InviteVM {
  inviteCodes: Array<Record<string, unknown>>
  inviteLoading: boolean
  invitePage: number
  inviteStatusFilter: string
  loadInviteCodes: () => Promise<void>
  onInviteFilterChange: () => void
}

function code(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 1,
    code: 'ABCD1234',
    status: 'unused',
    expiresAt: '2026-09-01T00:00:00Z',
    usedAt: null,
    createdAt: '2026-08-20T00:00:00Z',
    createdBy: 1,
    usedBy: null,
    maxUses: 1,
    useCount: 0,
    expired: false,
    ...over
  }
}

const mountedWrappers: ReturnType<typeof mount>[] = []

async function mountDialog(): Promise<InviteVM> {
  const wrapper = mount(InviteCodesDialog, {
    global: {
      mocks: { $t: (key: string) => key },
      stubs: EP_STUBS,
      directives: { loading: {} }
    }
  })
  mountedWrappers.push(wrapper)
  await flushPromises()
  return wrapper.vm as unknown as InviteVM
}

beforeEach(() => {
  h.getInviteCodes.mockReset().mockResolvedValue({ codes: [], total: 0, page: 1, pageSize: 20 })
  h.generateInviteCodes.mockReset().mockResolvedValue({ codes: [] })
  h.getInviteCodeUses.mockReset().mockResolvedValue({ uses: [] })
  h.revokeInviteCode.mockReset().mockResolvedValue({ success: true, code: '', status: 'revoked' })
  h.msgSuccess.mockReset()
  h.msgError.mockReset()
  h.msgWarning.mockReset()
  h.confirm.mockReset().mockResolvedValue('confirm')
})

afterEach(() => {
  for (const wrapper of mountedWrappers.splice(0)) wrapper.unmount()
  vi.restoreAllMocks()
})

describe('#188-3 邀请码列表序号门闩', () => {
  it('翻页的慢响应后到：不得覆盖随后切筛选的结果', async () => {
    const vm = await mountDialog()

    // A：翻到第 2 页（慢，挂起）
    let resolveOld!: (v: unknown) => void
    h.getInviteCodes.mockImplementationOnce(() => new Promise(r => { resolveOld = r }))
    vm.invitePage = 2
    void vm.loadInviteCodes()
    await flushPromises()

    // B：切筛选（回第 1 页，快返回）
    h.getInviteCodes.mockResolvedValueOnce({
      codes: [code({ id: 2, code: 'NEWFILTER' })], total: 1, page: 1, pageSize: 20
    })
    vm.inviteStatusFilter = 'used'
    vm.onInviteFilterChange()
    await flushPromises()
    expect(vm.inviteCodes.map(c => c.code)).toEqual(['NEWFILTER'])

    // A 后到：旧请求的数据不得覆盖 B
    resolveOld({ codes: [code({ id: 9, code: 'OLDCODE' })], total: 1, page: 2, pageSize: 20 })
    await flushPromises()
    expect(vm.inviteCodes.map(c => c.code)).toEqual(['NEWFILTER'])
  })

  it('旧响应先到：不得提前关闭仍在飞行的新请求的 loading', async () => {
    const vm = await mountDialog()

    let resolveOld!: (v: unknown) => void
    let resolveNew!: (v: unknown) => void
    h.getInviteCodes
      .mockImplementationOnce(() => new Promise(r => { resolveOld = r }))
      .mockImplementationOnce(() => new Promise(r => { resolveNew = r }))

    vm.invitePage = 2
    void vm.loadInviteCodes() // A（旧）
    vm.onInviteFilterChange() // B（新），仍在飞行
    await flushPromises()
    expect(vm.inviteLoading).toBe(true)

    resolveOld({ codes: [code({ id: 9, code: 'OLDCODE' })], total: 1, page: 2, pageSize: 20 })
    await flushPromises()
    // 序号门闩：A 的 finally 不得清掉 B 的 loading
    expect(vm.inviteLoading).toBe(true)
    expect(vm.inviteCodes).toEqual([])

    resolveNew({ codes: [code({ id: 2, code: 'NEWFILTER' })], total: 1, page: 1, pageSize: 20 })
    await flushPromises()
    expect(vm.inviteLoading).toBe(false)
    expect(vm.inviteCodes.map(c => c.code)).toEqual(['NEWFILTER'])
  })
})
