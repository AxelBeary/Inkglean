// 可点 div 的键盘等价（2026-12-10 debug 批 f76a0bcf 的回归）：
// 时间条是 div，必须 role=button + tabindex=0，Enter/Space 与点击走同一个 goOrder（router.push）。
// 删掉任一 keydown 处理器本用例必红。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'

const push = vi.hoisted(() => vi.fn())

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: { value: 'zh-CN' } })
}))
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }))
vi.mock('element-plus', () => ({
  ElMessage: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() }
}))
vi.mock('../../../../api/index.js', () => ({
  artistApi: { updateDeadline: vi.fn(), updateStartDate: vi.fn() }
}))

import { artistApi } from '../../../../api/index'
import { parseDate } from '../queue-band'
import QueueTimelineView from '../QueueTimelineView.vue'

const STUBS = {
  'el-tooltip': { template: '<div><slot /></div>' },
  'el-dialog': true,
  'el-form': true,
  'el-form-item': true,
  'el-date-picker': true,
  'el-button': true,
  'el-radio-group': true,
  'el-radio-button': true,
  UndoToast: true,
  InkEmpty: true
}

const ORDER = {
  id: 1,
  status: 'wip',
  order_no: 'A-001',
  deadline: '2026-12-20',
  startDate: '2026-12-01',
  client_name: '客户甲',
  tier_name: '半身',
  _zone: 'formal'
}

async function mountTimeline() {
  const w = mount(QueueTimelineView, {
    props: { queue: [ORDER] },
    global: { stubs: STUBS, mocks: { $t: (key: string) => key } }
  })
  await nextTick()
  return w
}

describe('排期时间条的本地日', () => {
  beforeEach(() => { vi.clearAllMocks() })

  it('纯日期保留本地零点，SQLite UTC 和带偏移的 ISO 保留原时刻', () => {
    expect(parseDate('2026-12-13')).toEqual(new Date(2026, 11, 13))
    expect(parseDate('2026-12-12 17:30:00')).toEqual(new Date('2026-12-12T17:30:00Z'))
    expect(parseDate('2026-12-13T01:30:00+08:00')).toEqual(new Date('2026-12-12T17:30:00Z'))
    expect(parseDate('2026-02-30')).toBeNull()
  })

  it('拖截稿端按日历加一天，撤销恢复原 UTC 时刻', async () => {
    const w = await mountTimeline()
    const instant = new Date(2026, 10, 1, 1, 30)
    const deadline = instant.toISOString().slice(0, 19).replace('T', ' ')
    await w.setProps({ queue: [{ ...ORDER, startDate: '2026-10-20', deadline }] })
    const vm = w.vm as unknown as {
      tlRows: unknown[]
      tlDayWidth: number
      onTlHandleDown(e: object, row: unknown, edge: string): void
      onTlHandleMove(e: object): void
      onTlHandleUp(): Promise<void>
      onTlUndo(): Promise<void>
    }
    vm.onTlHandleDown({ clientX: 0, stopPropagation() {}, currentTarget: { setPointerCapture() {} } }, vm.tlRows[0], 'deadline')
    vm.onTlHandleMove({ clientX: vm.tlDayWidth })
    await vm.onTlHandleUp()
    expect(artistApi.updateDeadline).toHaveBeenLastCalledWith(1, '2026-11-02', expect.anything())
    await vm.onTlUndo()
    expect(artistApi.updateDeadline).toHaveBeenLastCalledWith(1, instant.toISOString(), expect.anything())
    w.unmount()
  })

  it.each(['created_at', 'confirmed_at'])('%s 兜底和截稿按本地日落位，读屏、改期与横条一致', async (field) => {
    const w = await mountTimeline()
    const raw = (day: number) => new Date(2026, 11, day, 1, 30).toISOString().slice(0, 19).replace('T', ' ')
    await w.setProps({ queue: [{ ...ORDER, startDate: null, [field]: raw(13), deadline: raw(18) }] })
    const vm = w.vm as unknown as {
      tlRows: { startDate: Date; endDate: Date }[]
      dateEditStart: string
      dateEditDeadline: string
      dateEditStartDisabled(d: Date): boolean
      saveDateEdit(): Promise<void>
    }
    expect(vm.tlRows[0].startDate).toEqual(new Date(2026, 11, 13))
    expect(vm.tlRows[0].endDate).toEqual(new Date(2026, 11, 18))
    expect(w.get('.tl-bar').attributes('aria-label')).toContain('2026-12-18')
    await w.get('.tl-edit-btn').trigger('click')
    expect(vm.dateEditStart).toBe('')
    expect(vm.dateEditDeadline).toBe('2026-12-18')
    expect(vm.dateEditStartDisabled(new Date(2026, 11, 19))).toBe(true)
    await vm.saveDateEdit()
    expect(artistApi.updateDeadline).not.toHaveBeenCalled()
    w.unmount()
  })
})

describe('QueueTimelineView 时间条键盘等价', () => {
  beforeEach(() => push.mockClear())

  it('时间条 role=button + tabindex=0，Enter / Space 与点击同走 goOrder', async () => {
    const w = await mountTimeline()
    const bar = w.get('.tl-bar')
    expect(bar.attributes('role')).toBe('button')
    expect(bar.attributes('tabindex')).toBe('0')

    await bar.trigger('click')
    expect(push).toHaveBeenLastCalledWith('/orders/1?from=queue')

    push.mockClear()
    await bar.trigger('keydown', { key: 'Enter' })
    expect(push).toHaveBeenLastCalledWith('/orders/1?from=queue')

    push.mockClear()
    await bar.trigger('keydown', { key: ' ' })
    expect(push).toHaveBeenLastCalledWith('/orders/1?from=queue')
  })
})
