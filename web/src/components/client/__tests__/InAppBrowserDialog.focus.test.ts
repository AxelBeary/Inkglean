// InAppBrowserDialog #145-20（a11y）：打开把焦点送进主按钮，关闭归还触发元素。
// 撤掉焦点管理后：activeElement 仍是页面里的触发按钮（本用例转红）。
import { describe, it, expect, afterEach, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import InAppBrowserDialog from '../InAppBrowserDialog.vue'

vi.mock('../../utils/clipboard', () => ({ copyText: vi.fn(async () => true) }))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

let wrapper: VueWrapper | null = null

function mountDialog(modelValue: boolean) {
  return mount(InAppBrowserDialog, {
    props: { modelValue, url: 'https://example.com' },
    global: { mocks: { $t: (key: string) => key } },
    attachTo: document.body
  })
}

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('InAppBrowserDialog 焦点管理（#145-20）', () => {
  it('打开 → 焦点落在主按钮；关闭 → 焦点归还触发元素', async () => {
    const trigger = document.createElement('button')
    trigger.textContent = 'trigger'
    document.body.appendChild(trigger)
    trigger.focus()
    expect(document.activeElement).toBe(trigger)

    wrapper = mountDialog(false)
    await wrapper.setProps({ modelValue: true })
    await nextTick()

    const primary = wrapper.get('.iab-btn--primary').element
    expect(document.activeElement).toBe(primary)

    await wrapper.setProps({ modelValue: false })
    await nextTick()
    expect(document.activeElement).toBe(trigger)
  })

  it('触发元素已被移除 → 关闭时不抛错、不把焦点强塞给已脱离文档的节点', async () => {
    const trigger = document.createElement('button')
    document.body.appendChild(trigger)
    trigger.focus()

    wrapper = mountDialog(false)
    await wrapper.setProps({ modelValue: true })
    await nextTick()
    trigger.remove()

    await wrapper.setProps({ modelValue: false })
    await nextTick()
    expect(document.activeElement).not.toBe(trigger)
  })
})
