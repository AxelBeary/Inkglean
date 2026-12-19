// REQ-045 W7B（I20）：OrderDateCard 单元测试
// 覆盖：开工日/预计交付日/双方确认日只读渲染与导出摘要按钮、未设订单时区红线（不倒计不逾期）、
// 合法时区保存三件套 emit、useOrderDeadline 时区/终态口径、日期变更流水渲染
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref } from 'vue'
import type { Ref } from 'vue'
import { mount } from '@vue/test-utils'
import type { ComponentMountingOptions } from '@vue/test-utils'
import OrderDateCard from '../OrderDateCard.vue'
import { useOrderDeadline } from '../../../../../composables/useOrderDeadline'
import type { EnrichedOrderDetail, OrderDateEventDTO } from '../../../../../api/types'

// ─── Spies（vi.mock 自动提升，经 vi.hoisted 暴露） ───
const h = vi.hoisted(() => ({
  updateDeadline: vi.fn(() => Promise.resolve({ id: 1, version: 4 })),
  updateStartDate: vi.fn(() => Promise.resolve({ id: 1, version: 4 })),
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn()
}))

vi.mock('element-plus', () => ({
  ElMessage: { success: h.success, warning: h.warning, error: h.error }
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key)
  })
}))

vi.mock('../../../../../api/index', () => ({
  artistApi: {
    updateDeadline: h.updateDeadline,
    updateStartDate: h.updateStartDate
  }
}))

// ─── Element Plus 组件桩 ───
const globalOpts: ComponentMountingOptions<typeof OrderDateCard>['global'] = {
  mocks: {
    $t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key)
  },
  stubs: {
    'el-card': { template: '<div class="card-stub"><slot name="header" /><slot /></div>' },
    'el-date-picker': {
      name: 'ElDatePicker',
      props: ['modelValue', 'placeholder', 'disabledDate', 'clearable', 'size'],
      emits: ['update:modelValue', 'change'],
      template: '<input class="dp-stub" type="date" :value="modelValue" @change="$emit(\'change\', modelValue)" />'
    },
    'el-select': {
      name: 'ElSelect',
      props: ['modelValue', 'filterable', 'allowCreate', 'clearable', 'size', 'placeholder'],
      emits: ['update:modelValue'],
      template: '<select class="select-stub" :value="modelValue" @change="$emit(\'update:modelValue\', $event.target.value)"><slot /></select>'
    },
    'el-option': { props: ['label', 'value'], template: '<option :value="value">{{ label }}</option>' },
    'el-input': {
      name: 'ElInput',
      props: ['modelValue', 'maxlength', 'size', 'placeholder'],
      emits: ['update:modelValue'],
      template: '<input class="input-stub" type="text" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />'
    },
    'el-button': {
      name: 'ElButton',
      props: ['type', 'size', 'loading', 'plain', 'text', 'disabled'],
      emits: ['click'],
      template: '<button type="button" class="btn-stub" :disabled="loading" @click="$emit(\'click\')"><slot /></button>'
    }
  }
}

type CardProps = ComponentMountingOptions<typeof OrderDateCard>['props']

function mountCard(overrides: Record<string, unknown> = {}) {
  return mount(OrderDateCard, {
    props: {
      deadlineChip: null,
      disableDeadlineDate: () => false,
      disableStartDateDate: () => false,
      orderTimezone: null,
      buyerExpectedDate: null,
      confirmedDeliveryDate: null,
      dateHistory: null,
      summaryLoading: false,
      savingDate: false,
      formatDate: (v: string | null | undefined) => v || '',
      deadlinePicker: '2026-12-20',
      startDatePicker: '2026-12-06',
      ...overrides
    } as CardProps,
    global: globalOpts
  })
}

function findBtn(w: ReturnType<typeof mountCard>, textKey: string) {
  const btn = w.findAll('button').find(b => b.text().includes(textKey))
  expect(btn).toBeDefined()
  return btn!
}

// ─── useOrderDeadline 装配（I20 时区红线口径） ───
function setupDeadline(overrides: Record<string, unknown> = {}) {
  const order = ref({
    id: 1, version: 3, status: 'in_progress', deadline: '2999-01-01',
    orderTimezone: 'Asia/Shanghai', startDate: null, tier_work_days: null,
    ...overrides
  }) as unknown as Ref<EnrichedOrderDetail | null>
  return useOrderDeadline({ order, routeId: 1, applyOrder: () => {}, onConflict: () => {} })
}

/** 指定时区下的当天日历日（与实现同构：en-CA → YYYY-MM-DD） */
function calendarDayIn(tz: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date())
}

beforeEach(() => {
  h.updateDeadline.mockClear()
  h.updateStartDate.mockClear()
  h.success.mockClear()
  h.warning.mockClear()
  h.error.mockClear()
})

describe('OrderDateCard（REQ-045 W7B · I20 日期卡）', () => {
  it('带时刻历史按订单时区显示日历日', async () => {
    const history: OrderDateEventDTO[] = [{
      id: 10, orderId: 1, field: 'deadline', actorRole: 'artist',
      oldValue: '2026-12-24T02:00:00.000Z', newValue: '2026-12-25T02:00:00.000Z', note: null,
      orderTimezone: 'America/Los_Angeles', createdAt: '2026-12-02T08:00:00.000Z'
    }]
    const w = mountCard({ dateHistory: history, orderTimezone: 'America/Los_Angeles' })
    expect(w.find('.date-history-change').text()).toContain('2026-12-23 → 2026-12-24')
    await w.setProps({ orderTimezone: null })
    expect(w.find('.date-history-change').text()).toContain('2026-12-24 → 2026-12-25')
  })

  it('渲染开工日/预计交付日/双方确认日（只读）与剩余天数 chip，导出脱敏摘要按钮点击 emit open-summary', () => {
    const w = mountCard({
      deadlineChip: { type: 'doing', text: 'orderDetail.daysLeft:{"n":5}' },
      buyerExpectedDate: '2026-12-25',
      confirmedDeliveryDate: '2026-12-28'
    })
    const text = w.text()
    expect(text).toContain('orderDetail.colStartDate')
    expect(text).toContain('orderDetail.colDeadline')
    expect(text).toContain('orderDetail.buyerExpectedDateLabel')
    expect(text).toContain('2026-12-25')
    expect(text).toContain('orderDetail.confirmedDeliveryDateLabel')
    expect(text).toContain('2026-12-28')
    // 修改预计日期不会覆盖双方确认日（明确标示）
    expect(text).toContain('orderDetail.confirmedDateNote')
    // chip 经 StatusChip 渲染
    expect(w.find('.v-chip').text()).toContain('orderDetail.daysLeft')
    // 导出脱敏摘要按钮 → emit open-summary
    findBtn(w, 'orderDetail.exportSummaryBtn').trigger('click')
    expect(w.emitted('open-summary')).toHaveLength(1)
  })

  it('未设订单时区：显示克制提示；即使 deadline 已过去也绝不输出逾期 chip', () => {
    const w = mountCard({ orderTimezone: null })
    expect(w.text()).toContain('orderDetail.orderTimezoneUnsetNote')
    // 红线：未设时区时卡片不出现任何倒计/逾期 chip（父级 deadlineChip 应为 null）
    expect(w.find('.v-chip').exists()).toBe(false)
    // composable 同口径：deadline 已成过去时且无时区 → chip null
    const past = setupDeadline({ deadline: '2020-01-01', orderTimezone: null })
    expect(past.deadlineChip.value).toBeNull()
    expect(past.daysLeft.value).toBeNull()
  })

  it('设置合法 IANA 时区并点击保存：emit save-deadline 携带 deadline/orderTimezone/dateNote，且成功回执后才清空说明输入', async () => {
    const w = mountCard({ orderTimezone: 'Asia/Tokyo' })
    expect(w.text()).not.toContain('orderDetail.orderTimezoneUnsetNote')
    // 填买家可见变更说明
    const noteInput = w.find('input.input-stub')
    await noteInput.setValue('买家沟通后延期一周')
    // 时区选择可自填/切换（默认已带出 Asia/Tokyo）
    await w.find('select.select-stub').setValue('Asia/Tokyo')
    await findBtn(w, 'orderDetail.saveDeadlineBtn').trigger('click')
    const events = w.emitted('save-deadline')
    expect(events).toHaveLength(1)
    expect(events![0][0]).toEqual({
      deadline: '2026-12-20',
      orderTimezone: 'Asia/Tokyo',
      dateNote: '买家沟通后延期一周'
    })
    expect((noteInput.element as HTMLInputElement).value).toBe('买家沟通后延期一周')
    await w.setProps({ deadlineSaveSeq: 1 })
    expect((w.find('input.input-stub').element as HTMLInputElement).value).toBe('')
  })

  it.each(['Mars/Phobos', '+08'])('自填非法 IANA 时区 %s：保存被拦截并提示，不 emit save-deadline', async (zone) => {
    const w = mountCard({ orderTimezone: 'Asia/Shanghai' })
    // HTML <select> 不允许设置未列出的 option，allow-create 自填走组件 update:modelValue 契约
    w.findComponent({ name: 'ElSelect' }).vm.$emit('update:modelValue', zone)
    await w.vm.$nextTick()
    await findBtn(w, 'orderDetail.saveDeadlineBtn').trigger('click')
    expect(w.emitted('save-deadline')).toBeUndefined()
    expect(h.error).toHaveBeenCalledWith('orderDetail.orderTimezoneInvalid')
  })

  it('dateHistory 有记录时清晰渲染变更流水（字段/旧值→新值/说明/主体/时间）', () => {
    const history: OrderDateEventDTO[] = [{
      id: 9, orderId: 1, field: 'deadline', actorRole: 'artist',
      oldValue: '2026-12-01', newValue: '2026-12-15', note: '买家要求延期两周',
      orderTimezone: 'Asia/Shanghai', createdAt: '2026-12-02T08:00:00.000Z'
    }]
    const w = mountCard({ dateHistory: history })
    const region = w.find('.date-history')
    expect(region.exists()).toBe(true)
    const text = region.text()
    expect(text).toContain('orderDetail.dateHistoryTitle')
    expect(text).toContain('orderDetail.dateFieldDeadline')
    expect(text).toContain('orderDetail.dateHistoryActorArtist')
    expect(text).toContain('2026-12-01 → 2026-12-15')
    expect(text).toContain('买家要求延期两周')
    expect(text).toContain('2026-12-02T08:00:00.000Z')
  })
})

describe('useOrderDeadline（I20 订单时区红线口径）', () => {
  it('有合法 orderTimezone 且非终态：按该时区日历日输出 chip（今天=待确认 / 未来=进行中）', () => {
    const todayTokyo = setupDeadline({ orderTimezone: 'Asia/Tokyo', deadline: calendarDayIn('Asia/Tokyo') })
    expect(todayTokyo.deadlineChip.value).toEqual({ type: 'pend', text: 'orderDetail.daysToday' })
    const future = setupDeadline({ orderTimezone: 'Asia/Tokyo', deadline: '2999-01-01' })
    expect(future.deadlineChip.value?.type).toBe('doing')
    const past = setupDeadline({ orderTimezone: 'Asia/Tokyo', deadline: '2020-01-01' })
    const overdueDays = -(past.daysLeft.value ?? 0)
    expect(past.deadlineChip.value).toEqual({ type: 'over', text: `orderDetail.daysOverdue:{"n":${overdueDays}}` })
  })

  it('终态（delivered/cancelled）一律返回 null，非法时区同样返回 null', () => {
    expect(setupDeadline({ status: 'delivered' }).deadlineChip.value).toBeNull()
    expect(setupDeadline({ status: 'cancelled' }).deadlineChip.value).toBeNull()
    // 非法 IANA 字符串：不按设备本地时区推算，直接 null
    expect(setupDeadline({ orderTimezone: 'Not/AZone' }).deadlineChip.value).toBeNull()
    expect(setupDeadline({ orderTimezone: 'Not/AZone' }).daysLeft.value).toBeNull()
  })

  it('changeDeadline 透传 orderTimezone/dateNote 并携带 version；连续改期按新版本提交', async () => {
    let release!: (v: { id: number; version: number }) => void
    h.updateDeadline.mockImplementationOnce(() => new Promise((resolve) => { release = resolve }))
    const d = setupDeadline()
    const inFlight = d.changeDeadline('2026-12-20', { orderTimezone: 'Asia/Tokyo', dateNote: '延期说明' })
    // 在途：savingDate 置位，下一次改期排队
    expect(d.savingDate.value).toBe(true)
    await d.changeDeadline('2026-12-21')
    expect(h.updateDeadline).toHaveBeenCalledTimes(1)
    expect(h.updateDeadline).toHaveBeenCalledWith(1, '2026-12-20', {
      version: 3, orderTimezone: 'Asia/Tokyo', dateNote: '延期说明'
    })
    release({ id: 1, version: 4 })
    await inFlight
    expect(h.updateDeadline).toHaveBeenCalledTimes(2)
    expect(h.updateDeadline).toHaveBeenLastCalledWith(1, '2026-12-21', { version: 4 })
    expect(d.savingDate.value).toBe(false)
    expect(h.success).toHaveBeenCalledWith('orderDetail.deadlineSavedSync')
  })
})
