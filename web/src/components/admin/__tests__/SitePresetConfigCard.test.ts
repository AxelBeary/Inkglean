// REQ-045 §7 / T17：站长站点预设与能力配置中心组件测试（影响预览零提前写入 + 确认生效 + 恢复默认）
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import zhCN from '../../../locales/zh-CN'
import type { SiteConfigSnapshot } from '../../../api/modules/site-capabilities'

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  applyPreset: vi.fn(),
  reset: vi.fn()
}))

const confirmMock = vi.hoisted(() => vi.fn())
const messageMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('../../../api/modules/site-capabilities', () => ({
  siteConfigApi: apiMock
}))

vi.mock('element-plus', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    ElMessage: messageMock,
    ElMessageBox: { confirm: confirmMock }
  }
})

import SitePresetConfigCard from '../SitePresetConfigCard.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  messages: { 'zh-CN': zhCN }
})

const STUDIO_SNAPSHOT: SiteConfigSnapshot = {
  preset: 'studio',
  values: { directoryEnabled: true, onboardingMode: 'invite', statsMode: 'hidden', statsEnabled: false },
  defaults: { directoryEnabled: true, onboardingMode: 'invite', statsMode: 'hidden', statsEnabled: false },
  items: [
    { key: 'directoryEnabled', current: true, defaultValue: true, effectiveTiming: 'immediate', isDefault: true },
    { key: 'onboardingMode', current: 'invite', defaultValue: 'invite', effectiveTiming: 'immediate', isDefault: true },
    { key: 'statsMode', current: 'hidden', defaultValue: 'hidden', effectiveTiming: 'immediate', isDefault: true },
    { key: 'statsEnabled', current: false, defaultValue: false, effectiveTiming: 'immediate', isDefault: true }
  ],
  presets: [
    { id: 'personal', values: { directoryEnabled: false, onboardingMode: 'manual', statsMode: 'off', statsEnabled: false } },
    { id: 'studio', values: { directoryEnabled: true, onboardingMode: 'invite', statsMode: 'hidden', statsEnabled: false } },
    { id: 'platform', values: { directoryEnabled: true, onboardingMode: 'invite', statsMode: 'on', statsEnabled: true } }
  ]
}

const PERSONAL_SNAPSHOT: SiteConfigSnapshot = {
  ...STUDIO_SNAPSHOT,
  preset: 'personal',
  values: { directoryEnabled: false, onboardingMode: 'manual', statsMode: 'off', statsEnabled: false },
  items: [
    { key: 'directoryEnabled', current: false, defaultValue: true, effectiveTiming: 'immediate', isDefault: false },
    { key: 'onboardingMode', current: 'manual', defaultValue: 'invite', effectiveTiming: 'immediate', isDefault: false },
    { key: 'statsMode', current: 'off', defaultValue: 'hidden', effectiveTiming: 'immediate', isDefault: false },
    { key: 'statsEnabled', current: false, defaultValue: false, effectiveTiming: 'immediate', isDefault: true }
  ]
}

function mountCard() {
  return mount(SitePresetConfigCard, {
    global: {
      plugins: [i18n],
      stubs: {
        ElButton: {
          template: '<button type="button" :disabled="disabled" @click="$emit(\'click\')"><slot /></button>',
          props: ['disabled', 'loading', 'type', 'size'],
          emits: ['click']
        }
      }
    }
  })
}

describe('SitePresetConfigCard（REQ-045 T17 站点预设与配置中心）', () => {
  beforeEach(() => {
    apiMock.get.mockReset().mockResolvedValue(STUDIO_SNAPSHOT)
    apiMock.applyPreset.mockReset().mockResolvedValue(PERSONAL_SNAPSHOT)
    apiMock.reset.mockReset().mockResolvedValue(STUDIO_SNAPSHOT)
    confirmMock.mockReset().mockResolvedValue('confirm')
    messageMock.success.mockReset()
    messageMock.error.mockReset()
  })

  it('点击预设仅展示变更项预览与安全边界（零提前写入）；取消清空预览，确认才调用 applyPreset', async () => {
    const wrapper = mountCard()
    await flushPromises()

    expect(wrapper.find('[data-current-preset="studio"]').exists()).toBe(true)

    await wrapper.find('[data-site-preset="personal"]').trigger('click')
    expect(apiMock.applyPreset).not.toHaveBeenCalled()
    expect(wrapper.findAll('[data-diff-key]').map(n => n.attributes('data-diff-key'))).toEqual([
      'directoryEnabled',
      'onboardingMode',
      'statsMode'
    ])
    expect(wrapper.text()).toContain(zhCN.admin.siteConfig.previewSafeNote)

    // 取消预览不触发写入
    await wrapper.find('[data-spc="cancel-preset"]').trigger('click')
    expect(wrapper.find('.spc-preview').exists()).toBe(false)
    expect(apiMock.applyPreset).not.toHaveBeenCalled()

    // 重新选择并确认生效
    await wrapper.find('[data-site-preset="personal"]').trigger('click')
    await wrapper.find('[data-spc="confirm-preset"]').trigger('click')
    await flushPromises()

    expect(apiMock.applyPreset).toHaveBeenCalledWith('personal')
    expect(wrapper.emitted('updated')?.[0]).toEqual([PERSONAL_SNAPSHOT])
    expect(wrapper.find('[data-current-preset="personal"]').exists()).toBe(true)
  })

  it('全部为默认值时禁用恢复默认；偏离默认值时经二次确认恢复默认配置', async () => {
    apiMock.get.mockResolvedValueOnce(PERSONAL_SNAPSHOT)
    const wrapper = mountCard()
    await flushPromises()

    const resetBtn = wrapper.find('[data-spc="reset-defaults"]')
    expect(resetBtn.attributes('disabled')).toBeUndefined()

    await resetBtn.trigger('click')
    await flushPromises()

    expect(confirmMock).toHaveBeenCalledTimes(1)
    expect(apiMock.reset).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('updated')?.[0]).toEqual([STUDIO_SNAPSHOT])
    expect(wrapper.find('[data-spc="reset-defaults"]').attributes('disabled')).toBeDefined()
  })

  it('加载失败时展示错误横幅并支持重试', async () => {
    apiMock.get.mockRejectedValueOnce(new Error('network'))
    const wrapper = mountCard()
    await flushPromises()

    expect(wrapper.find('.spc-error').exists()).toBe(true)
    await wrapper.find('.spc-error button').trigger('click')
    await flushPromises()

    expect(wrapper.find('.spc-error').exists()).toBe(false)
    expect(wrapper.find('[data-current-preset="studio"]').exists()).toBe(true)
  })
})
