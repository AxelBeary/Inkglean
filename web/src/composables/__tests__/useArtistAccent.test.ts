import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useArtistAccent } from '../useArtistAccent'
import { useThemeStore } from '../../stores/theme'

describe('useArtistAccent', () => {
  afterEach(() => {
    const root = document.documentElement
    for (const id of ['1', '2', '3', '4', '5']) root.style.removeProperty('--accent-' + id)
    root.classList.remove('dark')
    root.setAttribute('data-accent', '1')
  })

  it('keeps the artist accent across page preference changes, then restores the visitor current choice', async () => {
    const root = document.documentElement
    for (const [id, color] of [['1', '#111111'], ['2', '#222222'], ['3', '#333333'], ['4', '#444444'], ['5', '#555555']]) {
      root.style.setProperty('--accent-' + id, color)
    }

    const pinia = createPinia()
    setActivePinia(pinia)
    const theme = useThemeStore()
    theme.accent = '1'
    const artistAccent = ref('#333333')
    const previewAccent = ref<string | null>('#444444')
    const Page = defineComponent({
      setup() {
        useArtistAccent(artistAccent, previewAccent)
        return () => h('main')
      }
    })
    const wrapper = mount(Page, { global: { plugins: [pinia] } })
    await nextTick()
    expect(root.dataset.accent).toBe('4')

    theme.accent = '2'
    await nextTick()
    expect(root.dataset.accent).toBe('4')

    previewAccent.value = null
    await nextTick()
    expect(root.dataset.accent).toBe('3')

    theme.accent = '5'
    await nextTick()
    expect(root.dataset.accent).toBe('3')
    wrapper.unmount()
    expect(root.dataset.accent).toBe('5')
  })
})
