// TplGallery #145-28（a11y）：档位标签按钮的 Enter/Space 必须就近停住，
// 不能被外层 role=button 的 keydown 截去开灯箱（应留给按钮自己的默认激活 → 下单）。
// 回归口径：撤掉 @keydown.enter.stop / @keydown.space.stop 后，灯箱 visible 变 true（本用例转红）。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { shallowMount } from '@vue/test-utils'
import TplGallery from '../TplGallery.vue'
import TplLightbox from '../gallery/TplLightbox.vue'

const h = vi.hoisted(() => ({
  push: vi.fn<(t: unknown) => Promise<void>>(() => Promise.resolve()),
  storage: new Map<string, string>()
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: h.push })
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

vi.mock('../../../utils/storage', () => ({
  safeGetItem: (key: string) => h.storage.get(key) ?? null,
  safeSetItem: (key: string, value: string) => { h.storage.set(key, value) },
  safeRemoveItem: (key: string) => { h.storage.delete(key) }
}))

const GALLERY = {
  artworks: [
    { id: 1, title: 'Art 1', image_path: 'img/1.png', like_count: 0, size_tags: [{ style_size_id: 11 }] }
  ],
  filterSizes: [
    { id: 11, name: 'A5', style_id: 7, style_name: '日系', sort_order: 0 }
  ]
}

function mountGallery() {
  return shallowMount(TplGallery, {
    props: { subdomain: 'alice', layout: 'masonry', gallery: GALLERY },
    global: {
      mocks: { $t: (key: string) => key },
      stubs: { TplAlbumStage: false }
    }
  })
}

beforeEach(() => {
  h.push.mockReset()
})

describe('TplGallery 档位标签键盘行为（#145-28）', () => {
  it('标签按钮 Enter → 不开灯箱（外层 role=button 不截获）', async () => {
    const w = mountGallery()
    const tag = w.get('.tpl-gallery-tag')
    await tag.trigger('keydown.enter')
    expect(w.findComponent(TplLightbox).props('visible')).toBe(false)
  })

  it('标签按钮 Space → 不开灯箱', async () => {
    const w = mountGallery()
    const tag = w.get('.tpl-gallery-tag')
    await tag.trigger('keydown.space')
    expect(w.findComponent(TplLightbox).props('visible')).toBe(false)
  })

  it('鼠标点击标签仍走下单跳转（带 styleId/sizeId）', async () => {
    const w = mountGallery()
    await w.get('.tpl-gallery-tag').trigger('click')
    expect(h.push).toHaveBeenCalledWith({
      path: '/artist/alice/order',
      query: { styleId: 7, sizeId: 11 }
    })
  })
})
