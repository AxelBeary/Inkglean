import { describe, expect, it, afterEach } from 'vitest'
import { computed, defineComponent, h, nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { usePalette } from '../usePalette'

const PalettePage = defineComponent({
  props: { palette: { type: String, required: true } },
  setup(props) {
    usePalette(computed(() => props.palette))
    return () => h('main')
  }
})

describe('usePalette 路由切换所有权', () => {
  afterEach(() => {
    delete document.documentElement.dataset.palette
  })

  it('旧页面卸载不会清掉新页面刚应用的 palette', async () => {
    const firstWrapper = mount(PalettePage, { props: { palette: 'moss' } })
    await nextTick()
    expect(document.documentElement.dataset.palette).toBe('moss')
    const secondWrapper = mount(PalettePage, { props: { palette: 'ink' } })
    await nextTick()
    expect(document.documentElement.dataset.palette).toBe('ink')

    firstWrapper.unmount()
    expect(document.documentElement.dataset.palette).toBe('ink')
    secondWrapper.unmount()
    expect(document.documentElement.dataset.palette).toBeUndefined()
  })
})
