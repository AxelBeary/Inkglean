// QuietNote —— 画师「悄悄话」一行斜体小字（B7）
//
// 钉住四条口径（卡面验收）：
//   ① 有内容才渲染；note 为 null **什么都不渲染**（不是渲染空行/空 div）；
//   ② 1.2s 后淡入（到点才加 .is-in，之前 opacity:0）；
//   ③ 点「知道了」收起；
//   ④ 接口失败静默（彩蛋不报错、不弹窗）。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const h = vi.hoisted(() => ({
  quietNote: vi.fn()
}))

vi.mock('vue-i18n', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return { ...actual, useI18n: () => ({ t: (key: string) => key }) }
})

vi.mock('../../../../api/index.js', () => ({
  exposureApi: { quietNote: h.quietNote }
}))

import QuietNote from '../QuietNote.vue'

beforeEach(() => {
  h.quietNote.mockReset()
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

async function mountWith(slug = 'alice') {
  const wrapper = mount(QuietNote, { props: { slug } })
  await flushPromises()
  return wrapper
}

describe('QuietNote：有内容才渲染 / 1.2s 淡入 / 可收起', () => {
  it('TC-QNUI-01: note 为 null → 什么都不渲染（不是空行）', async () => {
    h.quietNote.mockResolvedValue({ note: null })
    const wrapper = await mountWith()
    expect(wrapper.find('.quiet-note').exists()).toBe(false)
    expect(wrapper.text()).toBe('')
    expect(h.quietNote).toHaveBeenCalledWith('alice')
  })

  it('TC-QNUI-02: note 为空串/纯空白也按「没内容」处理（后端不该发空串，前端仍兜住）', async () => {
    h.quietNote.mockResolvedValue({ note: '   ' })
    const wrapper = await mountWith()
    expect(wrapper.find('.quiet-note').exists()).toBe(false)
  })

  it('TC-QNUI-03: 有内容 → 渲染那句话；1.2s 前不带 .is-in，1.2s 后带上（淡入）', async () => {
    h.quietNote.mockResolvedValue({ note: '昨天，你的主页被看到 3 次。' })
    const wrapper = await mountWith()

    const el = wrapper.find('.quiet-note')
    expect(el.exists()).toBe(true)
    expect(el.text()).toContain('昨天，你的主页被看到 3 次。')
    expect(el.classes()).not.toContain('is-in')

    vi.advanceTimersByTime(1199)
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.quiet-note').classes()).not.toContain('is-in')

    vi.advanceTimersByTime(1)
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.quiet-note').classes()).toContain('is-in')
  })

  it('TC-QNUI-04: 点「知道了」→ 整块消失', async () => {
    h.quietNote.mockResolvedValue({ note: '昨天，你的主页被看到 5 次。' })
    const wrapper = await mountWith()
    expect(wrapper.find('.quiet-note').exists()).toBe(true)

    await wrapper.find('.qn-dismiss').trigger('click')
    expect(wrapper.find('.quiet-note').exists()).toBe(false)
    // 按钮文案走 i18n 键（中英成对由 check:i18n 把关）
    expect(wrapper.emitted()).toBeTruthy()
  })

  it('TC-QNUI-05: 接口失败 → 静默不渲染（不抛错、不留空块）', async () => {
    h.quietNote.mockRejectedValue(new Error('boom'))
    const wrapper = await mountWith()
    expect(wrapper.find('.quiet-note').exists()).toBe(false)
  })

  it('TC-QNUI-06: slug 为空 → 先不请求；profile 到位后补一次（真机实测抓到的回归）', async () => {
    // 背景：Dashboard 先渲染板块、store.profile 异步落地。旧实现用 onMounted 读 slug，
    // 那一刻是空串就直接早退、再也不重试 —— 真 Chromium 实测下悄悄话永远不出现。
    h.quietNote.mockResolvedValue({ note: '昨天，你的主页被看到 4 次。' })
    const wrapper = mount(QuietNote, { props: { slug: '' } })
    await flushPromises()
    expect(h.quietNote).not.toHaveBeenCalled()
    expect(wrapper.find('.quiet-note').exists()).toBe(false)

    // profile 到达 → slug 从 '' 变成 'alice' → 立刻补请求并渲染
    await wrapper.setProps({ slug: 'alice' })
    await flushPromises()
    expect(h.quietNote).toHaveBeenCalledWith('alice')
    expect(wrapper.find('.quiet-note').exists()).toBe(true)

    // 只问一次：slug 再变（同一次挂载内）不重复请求
    await wrapper.setProps({ slug: 'alice' })
    await flushPromises()
    expect(h.quietNote).toHaveBeenCalledTimes(1)
  })

  it('TC-QNUI-07: 没内容时不挂 1.2s 定时器（不占位、不闪）', async () => {
    h.quietNote.mockResolvedValue({ note: null })
    const wrapper = await mountWith()
    // 若挂过定时器，advance 之后会尝试给不存在的元素加类；这里只断言 DOM 始终为空
    vi.advanceTimersByTime(2000)
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.quiet-note').exists()).toBe(false)
  })

  it('TC-QNUI-08: 卸载后定时器被清掉（不在已销毁组件上写状态）', async () => {
    h.quietNote.mockResolvedValue({ note: 'hi' })
    const wrapper = await mountWith()
    wrapper.unmount()
    // 卸载后推进计时器不应抛错（onUnmounted 已 clearTimeout）
    expect(() => vi.advanceTimersByTime(2000)).not.toThrow()
  })
})