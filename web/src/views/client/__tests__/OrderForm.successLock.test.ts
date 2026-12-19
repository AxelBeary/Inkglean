// PR146 审计 m1：下单成功后表单锁定（不得以新幂等键重提），但锁定不能是无反馈的死按钮——
// 成功弹窗可被 Esc 关掉，而订单号/追踪链接只在弹窗里展示。锁定后再点提交 = 重新打开成功弹窗，
// 不打开小票、不再进提交链路，且成交埋点只报一次（重开弹窗不得重复计成交）。
import { describe, it, expect, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'
import ElementPlus from 'element-plus'
import { polyfillResizeObserver, buildMockComposable } from './helpers/orderFormMock'

type MockComposable = ReturnType<typeof buildMockComposable>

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
  current: null as MockComposable | null,
  trackEvent: vi.fn(),
  flushNow: vi.fn(),
  createTrackCardPng: vi.fn(async () => new Blob(['png'], { type: 'image/png' })),
  downloadTrackCardPng: vi.fn()
}))

vi.mock('../../../utils/track', () => ({ trackEvent: h.trackEvent, flushNow: h.flushNow }))
vi.mock('../../../utils/track.js', () => ({ trackEvent: h.trackEvent, flushNow: h.flushNow }))
vi.mock('../order-form/trackCard', () => ({
  createTrackCardPng: h.createTrackCardPng,
  downloadTrackCardPng: h.downloadTrackCardPng
}))

vi.mock('../../../composables/useOrderForm.js', () => ({
  useOrderForm: () => (h.current = buildMockComposable('single'))
}))
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(() => Promise.resolve('data:image/png;base64,ZmFrZQ==')) } }))

vi.mock('../../../composables/useArtistAccent.js', () => ({ useArtistAccent: () => {} }))

import OrderForm from '../OrderForm.vue'
import ContactStep from '../order-form/ContactStep.vue'

async function mountForm() {
  h.current = null
  h.trackEvent.mockClear()
  const wrapper = mount(OrderForm, {
    global: {
      plugins: [ElementPlus],
      mocks: { $t: (key: string) => key, $tm: (key: string) => [key], $router: { push: () => {} } },
      stubs: {
        ClientFloatingActions: true,
        'el-dialog': { props: ['modelValue'], template: '<div v-if="modelValue"><slot /></div>' },
        RouterLink: { name: 'RouterLink', props: ['to'], template: '<a :href="to"><slot /></a>' }
      }
    }
  })
  await flushPromises()
  return wrapper
}

function successEvents() {
  return h.trackEvent.mock.calls.filter(c => c[0] === 'order_form_submit_success').length
}

describe('下单成功后锁定：再点提交重新打开成功弹窗（PR146 审计 m1）', () => {
  it('Esc 关掉成功弹窗后点提交 → 成功弹窗重开、不进小票/提交链路、成交埋点只报一次', async () => {
    const wrapper = await mountForm()
    const of = h.current!

    // 模拟一次真实成功：确认凭证只通过复制/按需二维码交付，不把 bearer token 印在票面。
    of.orderSubmitted.value = true
    of.resultNo.value = 'ALICE-001'
    of.submittedTotalCents.value = 12800
    of.trackUrl.value = '/artist/alice/track?no=ALICE-001&token=private-test-token'
    of.showSuccess.value = true
    await flushPromises()
    expect(successEvents()).toBe(1)
    expect(wrapper.find('.receipt--success').exists()).toBe(true)
    expect(wrapper.find('.receipt--success').text()).toContain('ALICE-001')
    expect(wrapper.find('.receipt--success').text()).toContain('¥128.00')
    expect(wrapper.html()).not.toContain('private-test-token')
    expect(wrapper.find('.success-track-qr').exists()).toBe(false)
    await wrapper.find('[data-testid="save-track-card"]').trigger('click')
    await flushPromises()
    expect(h.createTrackCardPng).toHaveBeenCalledWith(expect.objectContaining({
      orderNo: 'ALICE-001', artistName: 'Alice', qrDataUrl: 'data:image/png;base64,ZmFrZQ=='
    }))
    expect(h.downloadTrackCardPng).toHaveBeenCalledOnce()
    expect(wrapper.html()).not.toContain('private-test-token')
    await wrapper.find('.receipt-track-private [aria-controls="success-track-qr"]').trigger('click')
    expect(wrapper.find('.success-track-qr').exists()).toBe(true)

    // Esc 关闭成功弹窗
    of.showSuccess.value = false
    await nextTick()
    expect(wrapper.find('.success-track-qr').exists()).toBe(false)

    // 联系方式步的提交按钮（ContactStep @submit → openReceipt）
    wrapper.findComponent(ContactStep).vm.$emit('submit')
    await flushPromises()

    expect(of.showSuccess.value).toBe(true)
    expect(wrapper.find('.receipt--success').exists()).toBe(true)
    expect(wrapper.find('.success-track-qr').exists()).toBe(false)
    expect(of.submit).not.toHaveBeenCalled()
    expect(h.trackEvent.mock.calls.some(c => c[0] === 'order_form_submit_attempt')).toBe(false)
    expect(successEvents()).toBe(1)
    wrapper.unmount()
  })
})
