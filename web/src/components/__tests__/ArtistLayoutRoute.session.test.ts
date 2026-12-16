import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, enableAutoUnmount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { useArtistStore } from '../../stores/artist'
import ArtistLayoutRoute from '../ArtistLayoutRoute.vue'

vi.mock('../ArtistLayout.vue', () => ({
  default: { template: '<main><slot /></main>' }
}))

enableAutoUnmount(afterEach)

beforeEach(() => setActivePinia(createPinia()))

describe('ArtistLayoutRoute 身份准备门', () => {
  it('服务端身份确认前不挂载私有子页面，确认后用当前身份挂载', async () => {
    const artist = useArtistStore()
    artist.applySession({ id: 7, name: 'Alice', subdomain: 'alice', qqNumber: '' }, false)
    artist.sessionVerified = false

    const wrapper = mount(ArtistLayoutRoute, {
      global: { stubs: { 'router-view': { template: '<div class="private-page" />' } } }
    })

    expect(wrapper.find('.private-page').exists()).toBe(false)
    artist.applySession({ id: 8, name: 'Bob', subdomain: 'bob', qqNumber: '' }, false)
    await nextTick()

    expect(wrapper.find('.private-page').exists()).toBe(true)
    expect(artist.profile?.id).toBe(8)
    expect(artist.subdomain).toBe('bob')
  })
})
