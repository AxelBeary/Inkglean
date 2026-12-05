// D2：过程稿高清灯箱（PreviewLightbox）组件级回归
// 覆盖：初始索引/越界钳制 / 关闭事件 / 多图切换索引 / 单图禁用切换 / 裂图回传 src /
//      错误占位重试 / 换签（urls 内容变化）后重挂载并保持当前张 / 关闭后焦点回触发元素
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'

const h = vi.hoisted(() => ({ switchCalls: [] as number[] }))

// element-plus 在本组件里只用 ElImageViewer；stub 的 props/emits 与官方 2.14 的 expose/emit 契约等价
vi.mock('element-plus', () => ({
  ElImageViewer: {
    name: 'ElImageViewer',
    props: {
      urlList: { type: Array, default: () => [] },
      initialIndex: { type: Number, default: 0 },
      teleported: { type: Boolean, default: false },
      hideOnClickModal: { type: Boolean, default: false }
    },
    emits: ['close', 'switch', 'error'],
    methods: {
      setActiveItem(this: { $emit: (e: string, v: unknown) => void }, index: number) {
        h.switchCalls.push(index)
        this.$emit('switch', index)
      }
    },
    template: `<div class="viewer-stub" :data-total="urlList.length" :data-index="initialIndex">
      <slot name="progress" :active-index="initialIndex" :total="urlList.length" />
      <slot name="viewer-error" src="/uploads/previews/1/broken.png?sig=old" />
      <slot />
    </div>`
  }
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key)
  })
}))

import PreviewLightbox from '../PreviewLightbox.vue'

const URLS = ['/uploads/previews/1/a.png?sig=old', '/uploads/previews/1/b.png?sig=old', '/uploads/previews/1/c.png?sig=old']

function mountLightbox(props: Record<string, unknown> = {}, options: Record<string, unknown> = {}) {
  return mount(PreviewLightbox, {
    props: { open: true, urls: URLS, initialIndex: 0, ...props },
    ...options
  })
}

function viewer(wrapper: ReturnType<typeof mountLightbox>) {
  return wrapper.findComponent({ name: 'ElImageViewer' })
}

/** 造一个 <img> error 事件（target 带 src 属性原值） */
function errorEvent(src: string): Event {
  return { target: { getAttribute: (name: string) => (name === 'src' ? src : null) } } as unknown as Event
}

beforeEach(() => {
  h.switchCalls.length = 0
  document.body.innerHTML = ''
})

describe('PreviewLightbox 高清灯箱', () => {
  it('按 initialIndex 打开；越界索引钳制到末张', () => {
    const wrapper = mountLightbox({ initialIndex: 1 })
    expect(viewer(wrapper).attributes('data-index')).toBe('1')
    expect(viewer(wrapper).attributes('data-total')).toBe('3')

    const clamped = mountLightbox({ initialIndex: 99 })
    expect(viewer(clamped).attributes('data-index')).toBe('2')
    wrapper.unmount()
    clamped.unmount()
  })

  it('open=false 时不渲染查看器', () => {
    const wrapper = mountLightbox({ open: false })
    expect(viewer(wrapper).exists()).toBe(false)
    wrapper.unmount()
  })

  it('官方关闭钮（close 事件）→ 冒泡 update:open=false + close', async () => {
    const wrapper = mountLightbox()
    viewer(wrapper).vm.$emit('close')
    await nextTick()

    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(wrapper.emitted('update:open')).toEqual([[false]])
    wrapper.unmount()
  })

  it('自绘关闭按钮同样关闭（带可读 aria-label）', async () => {
    const wrapper = mountLightbox()
    const closeBtn = wrapper.get('button[aria-label="preview.lightboxClose"]')
    await closeBtn.trigger('click')

    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(wrapper.emitted('update:open')).toEqual([[false]])
    wrapper.unmount()
  })

  it('多图切换：switch 事件同步索引后，上一张/下一张按新索引运算', async () => {
    const wrapper = mountLightbox()
    viewer(wrapper).vm.$emit('switch', 2)
    await nextTick()

    await wrapper.get('button[aria-label="preview.lightboxNext"]').trigger('click')
    expect(h.switchCalls).toEqual([0]) // (2 + 1) % 3
    await wrapper.get('button[aria-label="preview.lightboxPrev"]').trigger('click')
    expect(h.switchCalls).toEqual([0, 2]) // (0 - 1 + 3) % 3
    wrapper.unmount()
  })

  it('单图：上一张/下一张不可用（不产生空切换）', async () => {
    const wrapper = mountLightbox({ urls: [URLS[0]] })
    const next = wrapper.get('button[aria-label="preview.lightboxNext"]')
    expect(next.attributes('disabled')).toBeDefined()
    await next.trigger('click')
    expect(h.switchCalls).toEqual([])
    wrapper.unmount()
  })

  it('裂图：把失败图 src 回传父组件换签（Event 与字符串两种来源同一出口）', async () => {
    const wrapper = mountLightbox()
    viewer(wrapper).vm.$emit('error', errorEvent('/uploads/previews/1/a.png?sig=old'))
    await nextTick()
    expect(wrapper.emitted('image-error')).toEqual([['/uploads/previews/1/a.png?sig=old']])

    // 错误占位的重试按钮：同一出口再报一次
    await wrapper.get('.pv-error-retry').trigger('click')
    expect(wrapper.emitted('image-error')).toHaveLength(2)
    expect(wrapper.emitted('image-error')![1]).toEqual(['/uploads/previews/1/broken.png?sig=old'])
    wrapper.unmount()
  })

  it('换签后（urls 内容变化）重挂载并保持当前张；错误态随之清零', async () => {
    const wrapper = mountLightbox({ urls: [URLS[0], URLS[1], URLS[2]], initialIndex: 0 })
    viewer(wrapper).vm.$emit('switch', 2)
    await nextTick()

    const beforeEl = viewer(wrapper).element
    await wrapper.setProps({ urls: ['/uploads/previews/1/a.png?sig=new', URLS[1], URLS[2]] })
    await nextTick()

    expect(viewer(wrapper).element).not.toBe(beforeEl) // 重挂载：viewer 内部 loadError 被清掉
    expect(viewer(wrapper).attributes('data-index')).toBe('2')
    wrapper.unmount()
  })

  it('关闭后焦点回到触发元素', async () => {
    const trigger = document.createElement('button')
    document.body.appendChild(trigger)
    trigger.focus()
    expect(document.activeElement).toBe(trigger)

    const wrapper = mount(PreviewLightbox, {
      props: { open: false, urls: URLS },
      attachTo: document.body
    })
    await wrapper.setProps({ open: true })
    await nextTick()
    // 模拟查看器抢走焦点
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    await wrapper.setProps({ open: false })
    await nextTick()
    await nextTick()

    expect(document.activeElement).toBe(trigger)
    wrapper.unmount()
    trigger.remove()
  })
})
