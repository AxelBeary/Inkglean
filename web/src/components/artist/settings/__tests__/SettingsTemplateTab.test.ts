import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import zhCN from '../../../../locales/zh-CN'
import SettingsTemplateTab from '../SettingsTemplateTab.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  fallbackLocale: 'zh-CN',
  messages: { 'zh-CN': zhCN }
})

const ACCENT_PRESETS = [
  { color: '#3f5e80', nameKey: 'pref.accentNames.blue' },
  { color: '#356b69', nameKey: 'pref.accentNames.teal' }
]

describe('SettingsTemplateTab accent swatch matching', () => {
  it('highlights matching preset swatch case-insensitively when form.accentColor has uppercase hex', async () => {
    const w = mount(SettingsTemplateTab, {
      props: {
        form: {
          templateId: 'classic',
          paletteId: 'paper',
          accentColor: '#3F5e80',
          subdomain: 'alice'
        },
        loading: false,
        saving: false,
        profileLoadFailed: false,
        templates: [],
        palettes: [],
        accentPresets: ACCENT_PRESETS,
        coverPreview: null,
        coverLoading: false
      },
      global: {
        plugins: [i18n],
        directives: { loading: () => {} },
        stubs: {
          RouterLink: true,
          ElIcon: true,
          ElImage: true,
          ElButton: true
        }
      }
    })

    const swatches = w.findAll('.accent-swatch-btn')
    expect(swatches).toHaveLength(2)
    expect(swatches[0]!.classes()).toContain('active')
    expect(swatches[0]!.find('.swatch-check').exists()).toBe(true)
    expect(swatches[1]!.classes()).not.toContain('active')
    expect(swatches[1]!.find('.swatch-check').exists()).toBe(false)

    await swatches[1]!.trigger('click')
    expect(w.emitted('pick-accent')).toEqual([['#356b69']])
    w.unmount()
  })
})
