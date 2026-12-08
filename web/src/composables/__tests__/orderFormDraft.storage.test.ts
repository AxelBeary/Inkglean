// 存储被禁用（隐私模式 / 全禁 cookie）时草稿单元必须静默降级：
// sessionStorage.removeItem 抛 SecurityError 不得冒泡（深调 m-10）。
// 背景：读写路径早已 catch 降级，只有两处删键裸调；下单成功后 discardDraft 抛错会被 submit 的
// catch 接住，已成功的一单反而弹错误提示。
import { describe, it, expect, vi, afterEach } from 'vitest'
import { computed, reactive, ref } from 'vue'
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

describe('草稿单元存储禁用降级', () => {
  afterEach(() => vi.restoreAllMocks())

  it('discardDraft：removeItem 抛 SecurityError 时不冒泡', () => {
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    const draft = useOrderFormDraft('alice', makeState())
    expect(() => draft.discardDraft()).not.toThrow()
  })
})
