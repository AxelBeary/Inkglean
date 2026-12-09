// ContactStep #145-23：昵称输入与服务端对齐 maxlength=50（服务端 maxLength: 50）。
// 回归口径：撤掉 maxlength 后属性为 null（本用例转红）。
import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import ElementPlus from 'element-plus'
import { createI18n } from 'vue-i18n'
import zhCN from '../../../../locales/zh-CN'
import ContactStep from '../ContactStep.vue'

vi.mock('element-plus', async (importOriginal) => {
  const actual = await importOriginal<typeof import('element-plus')>()
  return { ...actual, ElMessage: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }) }
})

const i18n = createI18n({ legacy: false, locale: 'zh-CN', fallbackLocale: 'zh-CN', messages: { 'zh-CN': zhCN } })

function mountStep() {
  return mount(ContactStep, {
    props: {
      notifyVisible: false,
      hasRules: false,
      sanitizedRules: '',
      submitPriceText: null,
      submitDisabled: false
    },
    global: {
      plugins: [ElementPlus, i18n],
      stubs: {
        ComplianceNote: { template: '<div><slot /></div>' },
        SanitizedRichText: true,
        RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' }
      }
    }
  })
}

describe('ContactStep 昵称长度（#145-23）', () => {
  it('昵称 input 的 maxlength = 50（与服务端一致），QQ 仍是 20', () => {
    const w = mountStep()
    const inputs = w.findAll('input.el-input__inner')
    expect(inputs).toHaveLength(2)
    expect(inputs[0].attributes('maxlength')).toBe('20')
    expect(inputs[1].attributes('maxlength')).toBe('50')
  })
})
