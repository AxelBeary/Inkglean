// TplGuestbook #145-18：首屏加载失败不得落成「暂无留言」
// 锁两条：① 失败 → 失败态 + 重试按钮，空态不出现；② 点重试 → 重新请求并渲染列表
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Mock } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import TplGuestbook from '../TplGuestbook.vue'
import { artistPublicApi } from '../../../api/index'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: { value: 'zh-CN' } })
}))

vi.mock('../../../api/index.js', () => ({
  artistPublicApi: {
    getMessages: vi.fn(),
    postMessage: vi.fn(() => Promise.resolve({ id: 1 }))
  }
}))

vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
}))

function mountGuestbook() {
  return mount(TplGuestbook, {
    props: { subdomain: 'alice', theme: 'card' },
    global: { mocks: { $t: (key: string) => key, $tm: () => [] } }
  })
}

describe('TplGuestbook 首屏加载失败态（#145-18）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('请求失败 → 显示失败态与重试，不显示「暂无留言」空态', async () => {
    ;(artistPublicApi.getMessages as Mock).mockRejectedValueOnce(new Error('network down'))
    const w = mountGuestbook()
    await flushPromises()

    expect(w.find('.gb-error').exists()).toBe(true)
    expect(w.find('.gb-error').text()).toContain('guestbook.loadFailed')
    expect(w.find('.gb-retry').exists()).toBe(true)
    expect(w.find('.gb-retry').text()).toBe('common.loadRetry')
    // 关键回归：失败不得伪装成空列表
    expect(w.find('.gb-empty').exists()).toBe(false)
  })

  it('点重试 → 重新请求，成功后渲染列表且失败态消失', async () => {
    ;(artistPublicApi.getMessages as Mock)
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce({
        messages: [{ id: 9, nickname: '访客', content: '你好', artistReply: null, repliedAt: null, createdAt: '2026-12-08T00:00:00Z' }],
        total: 1,
        page: 1,
        pageSize: 20
      })
    const w = mountGuestbook()
    await flushPromises()
    expect(w.find('.gb-error').exists()).toBe(true)

    await w.get('.gb-retry').trigger('click')
    await flushPromises()

    expect(artistPublicApi.getMessages as Mock).toHaveBeenCalledTimes(2)
    expect(w.find('.gb-error').exists()).toBe(false)
    expect(w.find('.gb-empty').exists()).toBe(false)
    expect(w.findAll('.gb-item')).toHaveLength(1)
    expect(w.find('.gb-content').text()).toBe('你好')
  })
})
