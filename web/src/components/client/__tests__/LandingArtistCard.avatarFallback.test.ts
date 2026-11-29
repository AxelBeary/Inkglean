// 画师卡头像兜底测试（P0-4）
// 覆盖：avatar 为 null → 首字母圆；图片 error → 同样回落到首字母圆；换画师自动复位；
//       img 正常时不出现字母圆（不能为了兜底把正常路径也改掉）
import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import type { ArtistListItem } from '../../../api/types'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) => (params ? key + ':' + JSON.stringify(params) : key)
  })
}))

import LandingArtistCard from '../LandingArtistCard.vue'

function artistOf(patch: Partial<ArtistListItem> = {}): ArtistListItem {
  return {
    id: 1,
    name: '阿九',
    subdomain: 'ajiu',
    avatar: 'images/1/ajiu.svg',
    bio: '擅长古风人物',
    status: 'open',
    customLinks: [],
    ...patch
  } as ArtistListItem
}

function mountCard(artist: ArtistListItem) {
  return mount(LandingArtistCard, {
    props: { artist },
    global: { mocks: { $t: (key: string) => key } }
  })
}

describe('LandingArtistCard 头像兜底（P0-4）', () => {
  it('avatar 为 null：直接出首字母圆，不渲染 img', () => {
    const wrapper = mountCard(artistOf({ avatar: null }))
    expect(wrapper.find('img.artist-avatar-img').exists()).toBe(false)
    expect(wrapper.find('.artist-avatar-fallback').text()).toBe('阿')
  })

  it('avatar 有值：渲染 img，不出现字母圆（正常路径不被兜底影响）', () => {
    const wrapper = mountCard(artistOf())
    const img = wrapper.find('img.artist-avatar-img')
    expect(img.exists()).toBe(true)
    expect(img.attributes('src')).toBe('/uploads/images/1/ajiu.svg')
    expect(wrapper.find('.artist-avatar-fallback').exists()).toBe(false)
  })

  it('图片 404（img error）：切回首字母圆，破图不留', async () => {
    const wrapper = mountCard(artistOf())
    expect(wrapper.find('img.artist-avatar-img').exists()).toBe(true)

    // 触发 <img @error>，等价于浏览器拿到 404
    await wrapper.find('img.artist-avatar-img').trigger('error')

    expect(wrapper.find('img.artist-avatar-img').exists()).toBe(false)
    const fallback = wrapper.find('.artist-avatar-fallback')
    expect(fallback.exists()).toBe(true)
    expect(fallback.text()).toBe('阿')
  })

  it('兜底态的 DOM 与 avatar===null 完全同形（同一分支，不是两套样式）', async () => {
    const broken = mountCard(artistOf())
    await broken.find('img.artist-avatar-img').trigger('error')
    const nulled = mountCard(artistOf({ avatar: null }))

    expect(broken.find('.artist-avatar').html()).toBe(nulled.find('.artist-avatar').html())
  })

  it('换画师（props.artist 变）时失败态自动复位', async () => {
    const wrapper = mountCard(artistOf())
    await wrapper.find('img.artist-avatar-img').trigger('error')
    expect(wrapper.find('.artist-avatar-fallback').exists()).toBe(true)

    // 同一实例换成另一位画师（列表按 id 做 key 复用组件的场景）
    await wrapper.setProps({ artist: artistOf({ id: 2, name: 'Mori', avatar: 'images/2/mori.svg' }) })

    const img = wrapper.find('img.artist-avatar-img')
    expect(img.exists()).toBe(true)
    expect(img.attributes('src')).toBe('/uploads/images/2/mori.svg')
    expect(wrapper.find('.artist-avatar-fallback').exists()).toBe(false)
  })

  it('同一张图重复 error 不重复计入（保持幂等）', async () => {
    const wrapper = mountCard(artistOf())
    const img = wrapper.find('img.artist-avatar-img')
    await img.trigger('error')
    await img.trigger('error').catch(() => undefined)
    expect(wrapper.findAll('.artist-avatar-fallback').length).toBe(1)
  })
})
