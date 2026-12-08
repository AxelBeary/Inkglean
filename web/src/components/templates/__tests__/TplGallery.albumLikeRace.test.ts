// PR146 审计 M-A：画册（album）点赞在途时翻页的父页记账回归。
// 当前页 figure 带 key + Transition out-in，翻页时 ArtworkLikeButton 被同步卸载；
// Vue 对已卸载实例的 emit 直接丢弃 → 旧实现（按钮 emit update:liked/count）晚到响应到不了父页 likedIds，
// 翻回 A 显示未赞，再点会再发一次 like。现由 like-sync 函数回调记账（卸载后仍可调用）。
// 真实挂载 TplGallery + TplAlbumStage + ArtworkLikeButton（不在 helper 里复刻记账逻辑）。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const h = vi.hoisted(() => ({ likeArtwork: vi.fn(), unlikeArtwork: vi.fn(), push: vi.fn() }))

vi.mock('vue-router', () => ({ useRouter: () => ({ push: h.push }) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('../../../api/index.js', () => ({
  artistPublicApi: {
    likeArtwork: (...a: unknown[]) => h.likeArtwork(...a),
    unlikeArtwork: (...a: unknown[]) => h.unlikeArtwork(...a)
  }
}))

import TplGallery from '../TplGallery.vue'

const ARTWORKS = [
  { id: 1, title: 'Art 1', image_path: 'img/1.png', like_count: 5 },
  { id: 2, title: 'Art 2', image_path: 'img/2.png', like_count: 10 }
]

function mountAlbum() {
  return mount(TplGallery, {
    props: { artworks: ARTWORKS, subdomain: 'alice', layout: 'album' },
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        TplLightbox: true,
        'el-image': { props: ['src', 'fit', 'alt'], template: '<img class="img-stub" :src="src" :alt="alt" />' }
      }
    }
  })
}

beforeEach(() => {
  h.likeArtwork.mockReset()
  h.unlikeArtwork.mockReset()
  localStorage.clear()
})

describe('TplGallery 画册：点赞在途翻页（M-A）', () => {
  it('晚到响应仍记入父页：翻回 A 显示已赞与新计数，再点走取消赞而不是重复点赞', async () => {
    let resolveLike!: (v: unknown) => void
    h.likeArtwork.mockImplementationOnce(() => new Promise(r => { resolveLike = r }))
    h.unlikeArtwork.mockResolvedValue({ likeCount: 5 })
    const wrapper = mountAlbum()
    await flushPromises()

    // A 上点赞 → 请求在途
    await wrapper.find('.tpl-album-page .like-btn').trigger('click')
    expect(h.likeArtwork).toHaveBeenCalledWith(1)

    // 翻到 B：A 的按钮随 figure（key=作品 id）被卸载
    await wrapper.find('.tpl-album-arrow--next').trigger('click')
    await flushPromises()
    expect(wrapper.find('.tpl-album-page .tpl-gallery-caption').text()).toBe('Art 2')

    // A 的响应晚到
    resolveLike({ likeCount: 6 })
    await flushPromises()

    // 翻回 A：重建的按钮读父页 likedIds / 计数覆盖
    await wrapper.find('.tpl-album-arrow--prev').trigger('click')
    await flushPromises()
    const btn = wrapper.find('.tpl-album-page .like-btn')
    expect(btn.attributes('aria-pressed')).toBe('true')
    expect(btn.find('.like-count').text()).toBe('6')

    // 再点 = 取消赞（旧缺陷：父页漏记 → 显示未赞 → 再发一次 like）
    await btn.trigger('click')
    await flushPromises()
    expect(h.likeArtwork).toHaveBeenCalledTimes(1)
    expect(h.unlikeArtwork).toHaveBeenCalledWith(1)
    wrapper.unmount()
  })
})
