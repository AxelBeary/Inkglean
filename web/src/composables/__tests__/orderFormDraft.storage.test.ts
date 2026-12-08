// 存储被禁用（隐私模式 / 全禁 cookie）时草稿单元必须静默降级：
// sessionStorage.removeItem 抛 SecurityError 不得冒泡（深调 m-10）。
// 背景：读写路径早已 catch 降级，只有两处删键裸调；下单成功后 discardDraft 抛错会被 submit 的
// catch 接住，已成功的一单反而弹错误提示。
// PR146 审计 m4/n4：补「500ms 定时落盘里的删键」路径；桩换成整块替换全局 sessionStorage——
// happy-dom 的 Storage 首次读方法时会把当时的原型方法 bind 到实例上，spy 原型依赖读取时序，易假绿。
import { describe, it, expect, vi, afterEach } from 'vitest'
import { computed, nextTick, reactive, ref } from 'vue'
import { useOrderFormDraft, type OrderFormDraftState } from '../orderFormHelpers'

function makeState(): OrderFormDraftState {
  return {
    form: reactive({ description: '', clientQq: '', clientName: '', notifyEnabled: false }),
    refFileList: ref([]),
    styles: ref([]),
    selectedStyleId: ref(null),
    selectedSizeId: ref(null),
    isMultiStyle: computed(() => false),
    regularAddons: computed(() => []),
    usageAddons: computed(() => []),
    rushAddons: computed(() => []),
    styleAddonSelections: reactive({}),
    selectedUsageId: ref(null),
    selectedRushId: ref(null),
    queryPreselect: reactive({ styleId: null, sizeId: null }),
    initStyleAddonDefaults: () => {},
    scheduleStyleCalc: () => {}
  }
}

/** 存储全禁：任何访问都抛 SecurityError（同 Firefox 禁 cookie / Safari 隐私模式口径） */
function stubDeniedStorage() {
  const deny = () => { throw new DOMException('denied', 'SecurityError') }
  const denied = { getItem: vi.fn(deny), setItem: vi.fn(deny), removeItem: vi.fn(deny), clear: vi.fn(deny), key: vi.fn(deny), length: 0 }
  vi.stubGlobal('sessionStorage', denied)
  return denied
}

describe('草稿单元存储禁用降级', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('discardDraft：removeItem 抛 SecurityError 时不冒泡', () => {
    const denied = stubDeniedStorage()
    const draft = useOrderFormDraft('alice', makeState())
    expect(() => draft.discardDraft()).not.toThrow()
    expect(denied.removeItem).toHaveBeenCalledWith('orderForm_draft_alice')
  })

  it('500ms 定时落盘：表单清空后删键抛 SecurityError 不得成为定时器里的未捕获异常', async () => {
    vi.useFakeTimers()
    const denied = stubDeniedStorage()
    const state = makeState()
    const draft = useOrderFormDraft('alice', state)

    // 先有内容再清空 → 节流到点后 saveDraft 走「无内容即删键」分支
    state.form.description = '想要一张头像'
    await nextTick()
    state.form.description = ''
    await nextTick()
    // 定时器回调里同步抛出会被 advanceTimers 直接抛给调用方：不抛 = 已在 saveDraft 内降级
    expect(() => vi.advanceTimersByTime(600)).not.toThrow()
    expect(denied.removeItem).toHaveBeenCalledWith('orderForm_draft_alice')
    draft.clearDraftTimers()
  })
})
