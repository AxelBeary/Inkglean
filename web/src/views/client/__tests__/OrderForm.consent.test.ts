// 2026-11-29 合规整改（裁决书 §4.2 U1–U7）界面回归：
//   1. 下单流程只剩 2 个必勾：A（第 1 步，18+ 并入条款同意）+ B（第 3 步参考图上传区，出境单独同意）
//   2. A 在第 1 步可见、离开第 1 步隐藏（前移，不再排在最后一步）
//   3. 最后一步没有任何 card/alert 容器装合规文字（橙色 Disclaimer 已删），只留 13 字夹注 + 条款链接
//   4. B 未勾：上传触发瓦片被遮罩挡住、按钮禁用、粘贴门禁由 composable 的 enabled 承担（此处验 UI）
// 锚点用 i18n 键名（本文件 mock 的 t 返回裸键），与文案解耦。
import { describe, it, expect, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'
import ElementPlus from 'element-plus'
import { polyfillResizeObserver, buildMockComposable } from './helpers/orderFormMock'

type MockComposable = ReturnType<typeof buildMockComposable>
type ComposableMode = 'single' | 'multi' | 'empty'

polyfillResizeObserver()

vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { subdomain: 'alice' }, query: {} }),
  useRouter: () => ({ push: () => {} }),
  onBeforeRouteLeave: vi.fn()
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: { value: 'zh-CN' } })
}))

vi.mock('../../../i18n/index.js', () => ({
  i18n: { global: { locale: { value: 'zh-CN' } } },
  setLocale: vi.fn(),
  default: { global: { locale: { value: 'zh-CN' } } }
}))

const h = vi.hoisted(() => ({
  mode: 'multi' as ComposableMode,
  current: null as MockComposable | null,
  build: null as ((mode: ComposableMode) => MockComposable) | null
}))

vi.mock('../../../composables/useOrderForm.js', () => ({
  useOrderForm: () => (h.current = h.build!(h.mode))
}))

vi.mock('../../../composables/useArtistAccent.js', () => ({ useArtistAccent: () => {} }))

import OrderForm from '../OrderForm.vue'

h.build = (mode: ComposableMode) => buildMockComposable(mode)

interface OrderFormVM { step: number }

async function mountForm(mode: ComposableMode) {
  h.mode = mode
  h.current = null
  const wrapper = mount(OrderForm, {
    global: {
      plugins: [ElementPlus],
      mocks: {
        $t: (key: string) => key,
        $tm: (key: string) => [key],
        $router: { push: () => {} }
      },
      stubs: {
        ClientFloatingActions: true,
        // 本文件不装 vue-router：条款/隐私链接用最小 stub 验 href（同 ComplianceFooterLinks.hit 口径）
        RouterLink: { name: 'RouterLink', props: ['to'], template: '<a :href="to"><slot /></a>' }
      }
    }
  })
  await flushPromises()
  return wrapper
}

/**
 * 找到包含勾选框的步骤面板，v-show 由 step 控制。
 */
function consentPanel(wrapper: ReturnType<typeof mount>, selector = '.consent-adult') {
  let el = wrapper.get(selector).element as HTMLElement | null
  while (el && el.parentElement && el.parentElement.tagName !== 'FORM') el = el.parentElement
  return el as HTMLElement
}

it.each([
  { mode: 'single', field: 'termsAgreed', step: 1 },
  { mode: 'multi', field: 'termsAgreed', step: 1 },
  { mode: 'single', field: 'crossBorderAgreed', step: 3 },
  { mode: 'multi', field: 'crossBorderAgreed', step: 4 }
] as const)('$mode 漏勾 $field 时先显示第 $step 步再滚动', async ({ mode, field, step }) => {
  const wrapper = await mountForm(mode)
  const vm = wrapper.vm as unknown as OrderFormVM & {
    openReceipt: () => Promise<void>
    formRef: { validate: () => Promise<boolean>, scrollToField: (key: string) => void }
  }
  vm.step = mode === 'multi' ? 5 : 4
  await nextTick()
  const panel = consentPanel(wrapper, field === 'termsAgreed' ? '.consent-adult' : '.ref-consent-check')
  expect(panel.style.display).toBe('none')
  const scrollToField = vi.fn(() => panel.style.display)
  vm.formRef.validate = () => Promise.reject({ [field]: [] })
  vm.formRef.scrollToField = scrollToField
  await vm.openReceipt()
  expect(scrollToField).toHaveBeenCalledWith(field)
  expect(scrollToField.mock.results[0]?.value).not.toBe('none')
  expect(vm.step).toBe(step)
  wrapper.unmount()
})

describe('下单流程只剩 2 个必勾（U1/U2）', () => {
  it('全流程 checkbox 恰好 2 个：A（第 1 步）+ B（上传区），没有第三个', async () => {
    const wrapper = await mountForm('multi')
    const boxes = wrapper.findAll('input[type="checkbox"]')
    expect(boxes).toHaveLength(2)
    wrapper.unmount()
  })

  it('A 在第 1 步可见、位于「下一步」之上；离开第 1 步后随面板隐藏（前移生效）', async () => {
    const wrapper = await mountForm('multi')
    const vm = wrapper.vm as unknown as OrderFormVM
    expect(consentPanel(wrapper).style.display).not.toBe('none')
    expect(wrapper.find('.consent-adult').text()).toContain('legal.termsAdult')
    // A 下方小字：18+ 单一口径
    expect(wrapper.find('.consent-adult-line').text()).toContain('legal.adultOnly')
    // 顺序：同意在「下一步」之前（先看到再行动，不是点完才发现没勾）
    const panelHtml = consentPanel(wrapper).outerHTML
    expect(panelHtml.indexOf('consent-adult')).toBeLessThan(panelHtml.indexOf('step-nav'))

    vm.step = 2
    await nextTick()
    expect(consentPanel(wrapper).style.display).toBe('none')
    wrapper.unmount()
  })

  it('单画风（第 1 步=选尺寸）同样在第 1 步底部渲染 A', async () => {
    const wrapper = await mountForm('single')
    expect(consentPanel(wrapper).style.display).not.toBe('none')
    expect(wrapper.find('.consent-adult').text()).toContain('legal.termsAdult')
    // 单画风：SizePickStep 注入的那一份 A 生效（多画风时被 v-if 挡掉，全流程仍只有 2 个勾）
    expect(wrapper.findAll('input[type="checkbox"]')).toHaveLength(2)
    wrapper.unmount()
  })
})

describe('最后一步不再有法务墙（U3/U7）', () => {
  it('没有橙色 Disclaimer（el-alert）；只有 13 字夹注 + 条款/隐私链接', async () => {
    const wrapper = await mountForm('multi')
    expect(wrapper.find('.el-alert').exists()).toBe(false)
    expect(wrapper.find('.inline-notice').exists()).toBe(true)
    expect(wrapper.find('.inline-notice').text()).toBe('legal.inlineNotice')
    const links = wrapper.findAll('.inline-links a')
    expect(links.map(a => a.attributes('href'))).toEqual(['/terms', '/privacy'])
    wrapper.unmount()
  })

  it('右栏摘要卡也不承载合规文字（合规只在步骤内夹注）', async () => {
    const wrapper = await mountForm('multi')
    expect(wrapper.find('.summary-card .compliance-note').exists()).toBe(false)
    wrapper.unmount()
  })
})

describe('B 出境同意门禁（U2）', () => {
  it('未勾：上传触发瓦片被遮罩挡住、按钮禁用、给出 uploadLocked 提示', async () => {
    const wrapper = await mountForm('multi')
    expect(h.current!.form.crossBorderAgreed).toBe(false)

    expect(wrapper.find('.ref-consent').exists()).toBe(true)
    expect(wrapper.find('.ref-consent-check').text()).toContain('legal.crossBorder.checkbox')
    expect(wrapper.find('.note-locked').text()).toContain('legal.crossBorder.uploadLocked')
    expect(wrapper.find('.upload-lock-mask').exists()).toBe(true)

    const trigger = wrapper.find('.upload-trigger-btn')
    expect(trigger.attributes('disabled')).toBeDefined()
    expect(trigger.attributes('aria-disabled')).toBe('true')
    wrapper.unmount()
  })

  it('勾上后：遮罩消失、按钮可用；before-upload 兜底放行', async () => {
    const wrapper = await mountForm('multi')
    h.current!.form.crossBorderAgreed = true
    await nextTick()

    expect(wrapper.find('.upload-lock-mask').exists()).toBe(false)
    expect(wrapper.find('.note-locked').exists()).toBe(false)
    expect(wrapper.find('.upload-trigger-btn').attributes('disabled')).toBeUndefined()

    const upload = wrapper.findComponent({ name: 'ElUpload' })
    const beforeUpload = upload.props('beforeUpload') as () => boolean
    expect(beforeUpload()).toBe(true)
    wrapper.unmount()
  })

  it('未勾时 before-upload 拒绝（EP 会移除该条），不走上传', async () => {
    const wrapper = await mountForm('multi')
    const upload = wrapper.findComponent({ name: 'ElUpload' })
    const beforeUpload = upload.props('beforeUpload') as () => boolean
    expect(beforeUpload()).toBe(false)
    wrapper.unmount()
  })
})
