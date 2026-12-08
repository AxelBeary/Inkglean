// P1-B 收敛（813-hunt）：TplGuestbook 主题变体关键断言
// 覆盖：4 主题根类（card/plaque/inline/note）；默认无主题类；表单/列表语义结构保留
import { describe, it, expect, vi } from 'vitest'
import type { Mock } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import TplGuestbook from '../TplGuestbook.vue'
import { artistPublicApi } from '../../../api/index'
import { ElMessage } from 'element-plus'

vi.mock('vue-i18n', () => ({
  // locale 取非默认值 'en'：服务端缺省即 zh-CN，用 zh-CN 断言分不出「带上界面语言」与「写死 zh-CN」（审计 V4）
  useI18n: () => ({ t: (key: string) => key, locale: { value: 'en' } })
}))

vi.mock('../../../api/index.js', () => ({
  artistPublicApi: {
    getMessages: vi.fn(() => Promise.resolve({ messages: [], total: 0, page: 1, pageSize: 20 })),
    postMessage: vi.fn(() => Promise.resolve({ id: 1 }))
  }
}))

vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
}))

const THEMES = [
  ['card', 'tpl-guestbook--card'],
  ['plaque', 'tpl-guestbook--plaque'],
  ['inline', 'tpl-guestbook--inline'],
  ['note', 'tpl-guestbook--note']
]

function mountGuestbook(props: Record<string, unknown> = {}) {
  return mount(TplGuestbook, {
    props: { subdomain: 'alice', ...props },
    global: {
      mocks: {
        $t: (key: string) => key,
        $tm: () => []
      }
    }
  })
}

describe('TplGuestbook 主题变体', () => {
  it.each(THEMES)('theme="%s" → 根类 %s', async (theme, expectedClass) => {
    const wrapper = mountGuestbook({ theme })
    await flushPromises()
    expect(wrapper.get('.tpl-guestbook').classes()).toContain(expectedClass)
  })

  it('未传 theme → 无主题装饰类（旧硬约束默认）', async () => {
    const wrapper = mountGuestbook()
    await flushPromises()
    const classes = wrapper.get('.tpl-guestbook').classes()
    expect(classes.some((c) => c.startsWith('tpl-guestbook--'))).toBe(false)
  })

  it('语义结构保留：表单（input/textarea/submit）+ 空态', async () => {
    const wrapper = mountGuestbook({ theme: 'card' })
    await flushPromises()
    expect(wrapper.find('.gb-form').exists()).toBe(true)
    expect(wrapper.find('input.gb-input').exists()).toBe(true)
    expect(wrapper.find('textarea.gb-textarea').exists()).toBe(true)
    expect(wrapper.find('.gb-submit').exists()).toBe(true)
    expect(wrapper.find('.gb-empty').exists()).toBe(true)
  })

  it('提交留言带界面语言（英文访客的留言不被记成 zh-CN）', async () => {
    const wrapper = mountGuestbook()
    await flushPromises()
    await wrapper.get('input.gb-input').setValue('访客')
    await wrapper.get('textarea.gb-textarea').setValue('hello')
    await wrapper.get('.gb-form').trigger('submit')
    await flushPromises()
    expect(artistPublicApi.postMessage as Mock).toHaveBeenCalledWith('alice', expect.objectContaining({ language: 'en' }))
  })

  it('429 限流走专用提示（ApiError.status，而不是不存在的 axios e.response）', async () => {
    ;(artistPublicApi.postMessage as Mock).mockRejectedValueOnce(Object.assign(new Error('too many'), { status: 429 }))
    const wrapper = mountGuestbook()
    await flushPromises()
    await wrapper.get('input.gb-input').setValue('访客')
    await wrapper.get('textarea.gb-textarea').setValue('hi')
    await wrapper.get('.gb-form').trigger('submit')
    await flushPromises()
    expect((ElMessage.warning as Mock)).toHaveBeenCalledWith('guestbook.rateLimited')
  })

  it('820-L：enabled=false 时整个板块不渲染（客户端隐藏留言）', async () => {
    const wrapper = mountGuestbook({ enabled: false })
    await flushPromises()
    expect(wrapper.find('.tpl-guestbook').exists()).toBe(false)
    expect(wrapper.find('.gb-form').exists()).toBe(false)
  })
})
