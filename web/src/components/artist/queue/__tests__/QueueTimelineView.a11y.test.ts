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
