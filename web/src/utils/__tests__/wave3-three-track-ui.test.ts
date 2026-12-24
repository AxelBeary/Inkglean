import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { ref, type Ref } from 'vue'
import OrderDateTimezoneFields from '../../components/shared/OrderDateTimezoneFields.vue'
import OrderDateCard from '../../components/artist/order/detail/OrderDateCard.vue'
import { useOrderDeadline } from '../../composables/useOrderDeadline'
import { orderApi } from '../../api/modules/order'
import type { EnrichedOrderDetail } from '../../api/types'

const h = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
  updateDeadline: vi.fn(() => Promise.resolve({ id: 1, version: 4 })),
  updateStartDate: vi.fn(() => Promise.resolve({ id: 1, version: 4 })),
  getJson: vi.fn()
}))

vi.mock('element-plus', () => ({
  ElMessage: { error: h.error, success: h.success, warning: h.warning }
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
    locale: ref('zh-CN')
  })
}))

vi.mock('../../api/index', () => ({
  artistApi: {
    updateDeadline: h.updateDeadline,
    updateStartDate: h.updateStartDate
  }
}))

vi.mock('../../api/modules/http', () => ({
  getJson: h.getJson,
  postJson: vi.fn()
}))

enableAutoUnmount(afterEach)

const stubs = {
  'el-card': { template: '<div><slot name="header" /><slot /></div>' },
  'el-form-item': { props: ['label'], template: '<div class="fi-stub"><label>{{ label }}</label><slot /></div>' },
  'el-date-picker': {
    name: 'ElDatePicker',
    props: ['modelValue'],
    emits: ['update:modelValue', 'change'],
    template: '<input class="dp-stub" type="date" :value="modelValue || \'\'" @input="$emit(\'update:modelValue\', $event.target.value || null)" />'
  },
  'el-select': {
    name: 'ElSelect',
    props: ['modelValue'],
    emits: ['update:modelValue', 'change'],
    template: '<select class="select-stub" :value="modelValue || \'\'" @change="$emit(\'update:modelValue\', $event.target.value || null); $emit(\'change\', $event.target.value || null)"><slot /></select>'
  },
  'el-option': { props: ['label', 'value'], template: '<option :value="value">{{ label }}</option>' },
  'el-input': {
    name: 'ElInput',
    props: ['modelValue'],
    emits: ['update:modelValue'],
    template: '<input class="input-stub" :value="modelValue || \'\'" @input="$emit(\'update:modelValue\', $event.target.value)" />'
  },
  'el-button': {
    name: 'ElButton',
    emits: ['click'],
    template: '<button type="button" class="btn-stub" @click="$emit(\'click\')"><slot /></button>'
  }
}

describe('Wave 3 三轨日期与买家摘要前端接线回归', () => {
  beforeEach(() => {
    h.error.mockReset()
    h.success.mockReset()
    h.warning.mockReset()
    h.updateDeadline.mockClear()
    h.getJson.mockReset()
  })

  it('OrderDateTimezoneFields 默认留空（严禁推断设备时区），接收合法时区并拒绝非法时区', async () => {
    const w = mount(OrderDateTimezoneFields, {
      global: { mocks: { $t: (k: string) => k }, stubs }
    })
    // 默认无任何自动填充
    expect(w.emitted('update:orderTimezone')).toBeUndefined()
    expect(w.emitted('update:buyerExpectedDate')).toBeUndefined()

    // 选合法日期与时区
    const dateInput = w.find('input[type="date"]')
    await dateInput.setValue('2027-02-14')
    expect(w.emitted('update:buyerExpectedDate')?.at(-1)).toEqual(['2027-02-14'])

    const tzInput = w.find('input[type="text"]')
    await tzInput.setValue('Asia/Tokyo')
    await tzInput.trigger('change')
    expect(w.emitted('update:orderTimezone')?.at(-1)).toEqual(['Asia/Tokyo'])
    expect(h.error).not.toHaveBeenCalled()

    // 填非法时区 → 报错并清回 null
    await tzInput.setValue('Mars/Olympus')
    await tzInput.trigger('change')
    expect(h.error).toHaveBeenCalledWith('orderDetail.orderTimezoneInvalid')
    expect(w.emitted('update:orderTimezone')?.at(-1)).toEqual([null])
  })

  it('OrderDateCard 仅在修改或清空双方确认交付日时才随 save-deadline 下发 confirmedDeliveryDate', async () => {
    const w = mount(OrderDateCard, {
      props: {
        deadlineChip: null,
        disableDeadlineDate: () => false,
        disableStartDateDate: () => false,
        orderTimezone: 'Asia/Shanghai',
        buyerExpectedDate: '2027-01-10',
        confirmedDeliveryDate: '2027-01-15',
        dateHistory: null,
        summaryLoading: false,
        savingDate: false,
        formatDate: (v: string | null | undefined) => v || '',
        deadlinePicker: '2027-01-12',
        startDatePicker: '2027-01-01'
      },
      global: { mocks: { $t: (k: string) => k }, stubs }
    })

    const saveBtn = w.findAll('button').find(b => b.text().includes('orderDetail.saveDeadlineBtn'))!
    // 未动 confirmedDeliveryDate：不携带该键
    await saveBtn.trigger('click')
    expect(w.emitted('save-deadline')?.[0]?.[0]).toEqual({
      deadline: '2027-01-12',
      orderTimezone: 'Asia/Shanghai',
      dateNote: null
    })

    // 修改第三个 date-picker（双方确认交付日）→ 携带新值
    const pickers = w.findAllComponents({ name: 'ElDatePicker' })
    expect(pickers).toHaveLength(3)
    pickers[2]!.vm.$emit('update:modelValue', '2027-01-20')
    await w.vm.$nextTick()
    await saveBtn.trigger('click')
    expect(w.emitted('save-deadline')?.[1]?.[0]).toEqual({
      deadline: '2027-01-12',
      orderTimezone: 'Asia/Shanghai',
      confirmedDeliveryDate: '2027-01-20',
      dateNote: null
    })

    // useOrderDeadline 透传 confirmedDeliveryDate 到 artistApi.updateDeadline
    const order = ref({
      id: 1, version: 3, status: 'confirmed', deadline: '2027-01-12',
      orderTimezone: 'Asia/Shanghai', startDate: null, tier_work_days: null
    }) as unknown as Ref<EnrichedOrderDetail | null>
    const d = useOrderDeadline({ order, routeId: 1, applyOrder: () => {} })
    await d.changeDeadline('2027-01-12', { orderTimezone: 'Asia/Shanghai', confirmedDeliveryDate: '2027-01-20', dateNote: null })
    expect(h.updateDeadline).toHaveBeenCalledWith(1, '2027-01-12', {
      version: 3,
      orderTimezone: 'Asia/Shanghai',
      confirmedDeliveryDate: '2027-01-20',
      dateNote: null
    })
  })

  it('orderApi.getTrackSummary 通过 x-order-token header 与可选 locale 请求买家脱敏摘要（令牌绝不入 URL）', async () => {
    h.getJson.mockResolvedValueOnce({ format: 'inkglean-order-summary-v1' })
    await orderApi.getTrackSummary('IG-2026-001', 'secret-tok', 'en')
    await flushPromises()
    expect(h.getJson).toHaveBeenCalledWith('/orders/track/IG-2026-001/summary', {
      headers: { 'x-order-token': 'secret-tok' },
      params: { locale: 'en' }
    })
  })
})
