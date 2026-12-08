// 灯箱翻页 + 点赞在途竞态回归（2026-12-08 深调 M-1）：
// 点赞请求在途时翻页，旧作品 A 的响应曾按「当前作品 B」回写展示态、
// 广播给父级并把 B 的 id 持久化进 localStorage（busy 期间 props watcher 被门住，之后也无从同步）。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const h = vi.hoisted(() => ({ likeArtwork: vi.fn(), unlikeArtwork: vi.fn() }))

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('../../../../api/index.js', () => ({
  artistPublicApi: {
    likeArtwork: (...a: unknown[]) => h.likeArtwork(...a),
    unlikeArtwork: (...a: unknown[]) => h.unlikeArtwork(...a)
  }
}))

import TplLightbox from '../TplLightbox.vue'

const A = { id: 1, title: 'A', image_path: 'a.png', like_count: 0 }
// B 与 A 刻意不对称（已赞 + 不同计数）：翻页后展示必须真跟随 B，而不是碰巧与 A 相同（审计 V1）
const B = { id: 2, title: 'B', image_path: 'b.png', like_count: 7 }
const likedIds = new Set<number>()

function mountLb() {
  return mount(TplLightbox, {
    props: {
      visible: true,
      index: 0,
      filteredArtworks: [A, B],
      subdomain: 'alice',
      imgUrl: (p: string | null | undefined) => p || '',
      isLiked: (id: number) => likedIds.has(id),
      tagsOf: () => [],
      orderByTag: () => {}
    },
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        'el-dialog': { props: ['modelValue'], template: '<div v-if="modelValue"><slot /></div>' },
        'el-image': { props: ['src', 'fit', 'alt'], template: '<img class="img-stub" :src="src" :alt="alt" />' }
      }
    }
  })
}

beforeEach(() => {
  h.likeArtwork.mockReset()
  h.unlikeArtwork.mockReset()
  likedIds.clear()
  localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('TplLightbox 点赞竞态', () => {
  it('点赞在途时翻页：响应按发起作品 A 记账，B 的展示与 localStorage 不被污染', async () => {
    let resolveLike!: (v: unknown) => void
    h.likeArtwork.mockImplementationOnce(() => new Promise(r => { resolveLike = r }))
    likedIds.add(B.id)
    const wrapper = mountLb()
    await flushPromises()

    // 当前是 A，点红心 → 请求在途
    await wrapper.find('.like-btn').trigger('click')
    expect(h.likeArtwork).toHaveBeenCalledWith(A.id)

    // 翻到 B：按钮刻意不带 key（见 TplLightbox.vue 的说明：带 key 会丢弃晚到 emit），
    // 只要求展示的是 B 自己的状态（已赞、计数 7），即使 A 的请求仍在途
    await wrapper.setProps({ index: 1 })
    await flushPromises()
    expect(wrapper.find('.like-btn').attributes('aria-pressed')).toBe('true')
    expect(wrapper.find('.like-count').text()).toBe('7')

    // A 的响应晚到
    resolveLike({ likeCount: 3 })
    await flushPromises()

    const likedEvents = wrapper.emitted('update:liked') || []
    expect(likedEvents.at(-1)).toEqual([{ id: A.id, liked: true }])
    const stored = JSON.parse(localStorage.getItem('huiyue_liked_alice') || '[]') as number[]
    expect(stored).toContain(A.id)
    expect(stored).not.toContain(B.id)
    // B 的按钮仍显示 B 自己的状态，且不在 B 上播放 A 的弹跳
    expect(wrapper.find('.like-btn').attributes('aria-pressed')).toBe('true')
    expect(wrapper.find('.like-count').text()).toBe('7')
    expect(wrapper.find('.like-btn').classes()).not.toContain('like-btn--pop')

    wrapper.unmount()
  })

  it('点赞在途时关灯箱（destroy-on-close 卸载按钮）：晚到响应仍回传父页', async () => {
    let resolveLike!: (v: unknown) => void
    h.likeArtwork.mockImplementationOnce(() => new Promise(r => { resolveLike = r }))
    const wrapper = mountLb()
    await flushPromises()
    await wrapper.find('.like-btn').trigger('click')

    await wrapper.setProps({ visible: false })
    await flushPromises()
    expect(wrapper.find('.like-btn').exists()).toBe(false)

    resolveLike({ likeCount: 4 })
    await flushPromises()
    expect(wrapper.emitted('update:liked')?.at(-1)).toEqual([{ id: A.id, liked: true }])
    expect(wrapper.emitted('update:count')?.at(-1)).toEqual([{ id: A.id, count: 4 }])
    wrapper.unmount()
  })
})
