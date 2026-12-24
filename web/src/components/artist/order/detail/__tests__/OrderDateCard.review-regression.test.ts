import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import OrderDateCard from '../OrderDateCard.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('element-plus', () => ({ ElMessage: { error: vi.fn() } }))

function mountCard() {
  return mount(OrderDateCard, {
    props: {
      disableDeadlineDate: () => false,
      disableStartDateDate: () => false,
      orderTimezone: 'Asia/Shanghai',
      confirmedDeliveryDate: '2027-01-15',
      deadlinePicker: '2027-01-12',
      savingDate: false,
      formatDate: (value: string | null | undefined) => value || ''
    },
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        ElCard: { template: '<div><slot name="header" /><slot /></div>' },
        ElDatePicker: { name: 'ElDatePicker', props: ['modelValue'], template: '<div />' },
        ElSelect: { name: 'ElSelect', props: ['modelValue'], template: '<div><slot /></div>' },
        ElOption: true,
        ElInput: true,
        ElButton: { template: '<button><slot /></button>' }
      }
    }
  })
}

describe('OrderDateCard 独立编辑草稿', () => {
  it('预计交付日自动保存结束后仍保留未提交的时区和双方确认日', async () => {
    const wrapper = mountCard()
    wrapper.findComponent({ name: 'ElSelect' }).vm.$emit('update:modelValue', 'America/Los_Angeles')
    wrapper.findAllComponents({ name: 'ElDatePicker' })[2]!.vm.$emit('update:modelValue', '2027-01-20')
    await wrapper.vm.$nextTick()
    wrapper.findAllComponents({ name: 'ElDatePicker' })[1]!.vm.$emit('change', '2027-01-13')
    await wrapper.setProps({ savingDate: true })
    await wrapper.setProps({ savingDate: false, deadlinePicker: '2027-01-13' })
    const save = wrapper.findAll('button').find(button => button.text() === 'orderDetail.saveDeadlineBtn')!
    await save.trigger('click')
    expect(wrapper.emitted('save-deadline')?.at(-1)).toEqual([{
      deadline: '2027-01-13',
      orderTimezone: 'America/Los_Angeles',
      confirmedDeliveryDate: '2027-01-20',
      dateNote: null
    }])
    wrapper.unmount()
  })

  it('明确保存失败后回正提交的日期字段，避免下次保存重发被拒值', async () => {
    const wrapper = mountCard()
    wrapper.findComponent({ name: 'ElSelect' }).vm.$emit('update:modelValue', 'America/Los_Angeles')
    wrapper.findAllComponents({ name: 'ElDatePicker' })[2]!.vm.$emit('update:modelValue', '2027-01-20')
    await wrapper.vm.$nextTick()
    const save = wrapper.findAll('button').find(button => button.text() === 'orderDetail.saveDeadlineBtn')!
    await save.trigger('click')
    await wrapper.setProps({ savingDate: true })
    await wrapper.setProps({ savingDate: false })
    await save.trigger('click')
    expect(wrapper.emitted('save-deadline')?.at(-1)).toEqual([{
      deadline: '2027-01-12', orderTimezone: 'Asia/Shanghai', dateNote: null
    }])
    wrapper.unmount()
  })
})
