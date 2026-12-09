// issue #145 条目 3：回复保存后重读共享 replyText，会把别条的草稿写进当前行并关掉别条的编辑器
// 覆盖：请求在途时打开另一行，响应只写回发起行（快照输入 + 按 id 判定关闭编辑器）
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const h = vi.hoisted(() => ({
  getMessages: vi.fn(),
  replyMessage: vi.fn(),
  store: {
    profile: { guestbook_enabled: 1 },
    fetchProfile: vi.fn(() => Promise.resolve())
  }
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }
}))

vi.mock('../../../api/index.js', () => ({
  artistApi: {
    getMessages: h.getMessages,
    approveMessage: vi.fn(() => Promise.resolve({})),
    rejectMessage: vi.fn(() => Promise.resolve({})),
    replyMessage: h.replyMessage
  }
}))

vi.mock('../../../utils/track.js', () => ({ trackEvent: vi.fn() }))
vi.mock('../../../stores/artist.js', () => ({ useArtistStore: () => h.store }))
vi.mock('../../../components/ArtistLayout.vue', () => ({
  default: { name: 'ArtistLayout', template: '<div><slot /></div>' }
}))

import GuestbookManage from '../GuestbookManage.vue'

interface GuestbookMessage {
  id: number
  nickname: string
  content: string
  status: string
  artist_reply: string | null
}

interface GuestbookManageVM {
  messages: GuestbookMessage[]
  replyText: string
  replyingId: number | null
  openReply: (msg: GuestbookMessage) => void
  submitReply: (msg: GuestbookMessage) => Promise<void>
}

function mountPage() {
  const wrapper = mount(GuestbookManage, {
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        'el-radio-group': { template: '<div><slot /></div>' },
        'el-radio-button': { template: '<label><slot /></label>' },
        'el-select': { template: '<div><slot /></div>' },
        'el-option': { template: '<div />' },
        'el-tag': { template: '<span><slot /></span>' },
        'el-button': { template: '<button><slot /></button>' },
        'el-empty': { template: '<div class="empty-stub" />' },
        'el-pagination': { template: '<div class="pagination-stub" />' },
        'el-badge': { template: '<span><slot /></span>' },
        'el-popconfirm': { template: '<span><slot /></span>' },
        'el-input': { template: '<textarea />' }
      }
    }
  })
  return { wrapper, vm: wrapper.vm as unknown as GuestbookManageVM }
}

beforeEach(() => {
  h.getMessages.mockReset()
  h.replyMessage.mockReset()
  h.store.profile = { guestbook_enabled: 1 }
  h.getMessages.mockResolvedValue({
    items: [
      { id: 1, nickname: 'n1', content: 'A', status: 'approved', artist_reply: null },
      { id: 2, nickname: 'n2', content: 'B', status: 'approved', artist_reply: null }
    ],
    total: 2,
    page: 1,
    pageSize: 100
  })
})

describe('GuestbookManage 回复快照（#145 条目 3）', () => {
  it('请求在途时打开另一行：响应只写回发起行，不改写/不关闭当前行', async () => {
    let resolveReply!: (v: unknown) => void
    h.replyMessage.mockImplementation(() => new Promise((resolve) => { resolveReply = resolve }))

    const { vm } = mountPage()
    await flushPromises()
    const [a, b] = vm.messages

    vm.openReply(a)
    vm.replyText = '给 A 的回复'
    const pending = vm.submitReply(a)

    // 请求在途时打开 B：共享 replyText 被 B 的草稿覆盖
    vm.openReply(b)
    expect(vm.replyText).toBe('')

    resolveReply({ artist_reply: '给 A 的回复' })
    await pending
    await flushPromises()

    expect(h.replyMessage).toHaveBeenCalledWith(1, '给 A 的回复')
    expect(a.artist_reply).toBe('给 A 的回复') // 不是 B 的空文本
    expect(vm.replyText).toBe('') // B 的输入不被 A 的响应改写
    expect(vm.replyingId).toBe(b.id) // B 的编辑器不被 A 的响应关闭
  })
})
