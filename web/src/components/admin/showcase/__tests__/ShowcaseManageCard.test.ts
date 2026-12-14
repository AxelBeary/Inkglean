// v88 门户展示位卡片（ShowcaseManageCard）单测
// 覆盖卡 t-mwzxgd9c-6w0kr6 验收第 4 条里可测的部分：
//   · 勾选加入 / 移出 / 上限 12 拦住第 13 位
//   · 拖拽换位真的改次序（含插入前/后两种落点）
//   · 保存 = 整体覆盖写（提交的就是本地次序）
//   · dirty / 还原
// 拖拽用原生 HTML5 drag，故直接调 vm 上的 onDragStart/onDragOver/onDrop 模拟
//（happy-dom 里 dragstart 的 DataTransfer 不保证可用，且 getBoundingClientRect 全 0，
//  靠事件坐标判上下半不可行——按 DashboardPrefsDrawer 同款把判定结果放在 dropInfo 上，
//  这里直接驱动 dropInfo 的前置条件，测的是换位算法与幂等，不是浏览器的 DnD 实现）。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import ShowcaseManageCard from '../ShowcaseManageCard.vue'
import type { ShowcaseAdminItem } from '../../../../api/types'

const h = vi.hoisted(() => ({
  getShowcase: vi.fn(),
  saveShowcase: vi.fn(),
  msgSuccess: vi.fn(),
  msgError: vi.fn(),
  msgWarning: vi.fn()
}))

vi.mock('../../../../api/index.js', () => ({
  adminApi: {
    getShowcase: h.getShowcase,
    saveShowcase: h.saveShowcase
  }
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? key + ':' + JSON.stringify(params) : key) })
}))

vi.mock('element-plus', () => ({
  ElMessage: { success: h.msgSuccess, error: h.msgError, warning: h.msgWarning }
}))

// http.ts 的错误链会动态 import i18n/index.js（真实模块会 createI18n），按 TotpBindDialog.test.ts 先例 mock
vi.mock('../../../../i18n/index.js', () => ({
  default: { global: { t: (key: string) => key } },
  i18n: { global: { t: (key: string) => key } },
  setLocale: vi.fn()
}))

const ElButtonStub = {
  name: 'ElButton',
  inheritAttrs: false,
  props: ['disabled', 'loading'],
  template: '<button type="button" :disabled="disabled || loading" @click="$emit(\'click\')"><slot /></button>'
}

const EP_STUBS = {
  'el-button': ElButtonStub,
  'el-tag': { template: '<span class="tag-stub"><slot /></span>' }
}

/** 造一行编排数据 */
function row(id: number, name: string, extra: Partial<ShowcaseAdminItem> = {}): ShowcaseAdminItem {
  return {
    id,
    name,
    subdomain: 'sub-' + id,
    avatar: null,
    status: 'open',
    is_banned: false,
    hidden: false,
    ready: true,
    rank: null,
    ...extra
  }
}

/** 组件实例的可测面（script setup 经 defineExpose 暴露） */
interface CardVM {
  selectedIds: number[]
  selected: ShowcaseAdminItem[]
  candidates: ShowcaseAdminItem[]
  dirty: boolean
  addCandidate: (item: ShowcaseAdminItem) => void
  removeAt: (idx: number) => void
  reset: () => void
  save: () => Promise<void>
  onDragStart: (e: unknown, id: number) => void
  onDragOver: (e: unknown, id: number) => void
  onDrop: (targetId: number) => void
}

const mountedWrappers: ReturnType<typeof mount>[] = []

async function mountCard() {
  const wrapper = mount(ShowcaseManageCard, {
    global: { stubs: EP_STUBS, mocks: { $t: (k: string) => k }, directives: { loading: {} } }
  })
  mountedWrappers.push(wrapper)
  await flushPromises()
  return { wrapper, vm: wrapper.vm as unknown as CardVM }
}

beforeEach(() => {
  h.getShowcase.mockReset()
  h.saveShowcase.mockReset()
  h.msgSuccess.mockReset()
  h.msgError.mockReset()
  h.msgWarning.mockReset()
  // 默认：已选 3 位（id 1,2,3），候选 2 位（id 4,5）
  h.getShowcase.mockResolvedValue({
    selected: [row(1, '甲'), row(2, '乙'), row(3, '丙')],
    candidates: [row(4, '丁'), row(5, '戊')]
  })
  h.saveShowcase.mockResolvedValue({ success: true, count: 3, items: [1, 2, 3] })
})

afterEach(() => {
  for (const wrapper of mountedWrappers.splice(0)) wrapper.unmount()
  vi.restoreAllMocks()
})

describe('ShowcaseManageCard：编排交互（v88）', () => {
  it('首屏标记跳过不可见和未就绪画师，编辑时按顺序递补', async () => {
    h.getShowcase.mockResolvedValue({
      selected: [row(1, '甲', { hidden: true }), row(2, '乙', { is_banned: true }), row(3, '丙', { ready: false }),
        ...[4, 5, 6, 7, 8].map(id => row(id, `画师${id}`))],
      candidates: []
    })
    const { wrapper, vm } = await mountCard()
    const marked = () => wrapper.findAll('.sc-item').filter(el => el.text().includes('admin.showcase.heroTag'))
      .map(el => el.attributes('data-sc-item'))
    expect(marked()).toEqual(['4', '5', '6', '7'])
    vm.removeAt(3)
    await flushPromises()
    expect(marked()).toEqual(['5', '6', '7', '8'])
  })

  it('TC-SC-01: 打开即拉编排面，已选按服务端次序、候选取未选中的', async () => {
    const { vm } = await mountCard()
    expect(h.getShowcase).toHaveBeenCalledTimes(1)
    expect(vm.selectedIds).toEqual([1, 2, 3])
    expect(vm.candidates.map(c => c.id)).toEqual([4, 5])
    expect(vm.dirty).toBe(false)
  })

  it('TC-SC-02: 勾选候选 → 追加到末尾并从候选里消失，dirty 变真', async () => {
    const { vm } = await mountCard()
    vm.addCandidate(vm.candidates[0])
    await flushPromises()

    expect(vm.selectedIds).toEqual([1, 2, 3, 4])
    expect(vm.candidates.map(c => c.id)).toEqual([5])
    expect(vm.dirty).toBe(true)
    // 还没保存——不能偷偷落库
    expect(h.saveShowcase).not.toHaveBeenCalled()
  })

  it('TC-SC-03: 上限 12——已满时再勾不进去，走 warning 提示', async () => {
    const full = Array.from({ length: 12 }, (_, i) => row(i + 1, '画师' + (i + 1)))
    h.getShowcase.mockResolvedValue({ selected: full, candidates: [row(99, '第 13 位')] })
    const { vm } = await mountCard()
    expect(vm.selectedIds).toHaveLength(12)

    vm.addCandidate(row(99, '第 13 位'))
    await flushPromises()

    expect(vm.selectedIds).toHaveLength(12)
    expect(vm.selectedIds).not.toContain(99)
    expect(h.msgWarning).toHaveBeenCalled()
    expect(vm.dirty).toBe(false)
  })

  it('TC-SC-04: 移出 → 从已选删除、回到候选池', async () => {
    const { vm } = await mountCard()
    vm.removeAt(1) // 移出「乙」(id=2)
    await flushPromises()

    expect(vm.selectedIds).toEqual([1, 3])
    // 已移出的回到候选（候选 = allCandidates − 本地已选）
    expect(vm.candidates.map(c => c.id)).toContain(2)
    expect(vm.dirty).toBe(true)
  })

  it('TC-SC-05: 拖拽换位（拖到目标行上半 → 插到它前面）', async () => {
    const { vm } = await mountCard()
    // 把 id=3 拖到 id=1 的上半 → [3,1,2]
    vm.onDragStart({ dataTransfer: null }, 3)
    // happy-dom 的 getBoundingClientRect 全 0 → clientY-top=0 < height/2=0 为 false；
    // 故直接按「插到前面」的目标走 dropInfo 的设置路径：clientY 取负值让判定为 before
    vm.onDragOver({ clientY: -1, currentTarget: { getBoundingClientRect: () => ({ top: 0, height: 20 }) } }, 1)
    vm.onDrop(1)
    await flushPromises()

    expect(vm.selectedIds).toEqual([3, 1, 2])
  })

  it('TC-SC-06: 拖拽换位（拖到目标行下半 → 插到它后面）', async () => {
    const { vm } = await mountCard()
    // 把 id=1 拖到 id=2 的下半 → [2,1,3]
    vm.onDragStart({ dataTransfer: null }, 1)
    vm.onDragOver({ clientY: 19, currentTarget: { getBoundingClientRect: () => ({ top: 0, height: 20 }) } }, 2)
    vm.onDrop(2)
    await flushPromises()

    expect(vm.selectedIds).toEqual([2, 1, 3])
  })

  it('TC-SC-07: 拖到自己身上 → 次序不变（no-op，不产生脏改动）', async () => {
    const { vm } = await mountCard()
    vm.onDragStart({ dataTransfer: null }, 2)
    vm.onDrop(2)
    await flushPromises()

    expect(vm.selectedIds).toEqual([1, 2, 3])
    expect(vm.dirty).toBe(false)
  })

  it('TC-SC-08: 拖拽只改本地次序，不自动保存', async () => {
    const { vm } = await mountCard()
    vm.onDragStart({ dataTransfer: null }, 3)
    vm.onDragOver({ clientY: -1, currentTarget: { getBoundingClientRect: () => ({ top: 0, height: 20 }) } }, 1)
    vm.onDrop(1)
    await flushPromises()

    expect(h.saveShowcase).not.toHaveBeenCalled()
  })

  it('TC-SC-09: 保存 = 整体覆盖写，提交的就是本地次序；成功后重拉编排面', async () => {
    const { vm } = await mountCard()
    vm.onDragStart({ dataTransfer: null }, 3)
    vm.onDragOver({ clientY: -1, currentTarget: { getBoundingClientRect: () => ({ top: 0, height: 20 }) } }, 1)
    vm.onDrop(1)
    await flushPromises()

    h.getShowcase.mockResolvedValue({
      selected: [row(3, '丙'), row(1, '甲'), row(2, '乙')],
      candidates: [row(4, '丁'), row(5, '戊')]
    })
    await vm.save()
    await flushPromises()

    expect(h.saveShowcase).toHaveBeenCalledWith([3, 1, 2])
    expect(h.msgSuccess).toHaveBeenCalled()
    // 保存后重拉，本地态与服务端对齐 → dirty 归零
    expect(h.getShowcase).toHaveBeenCalledTimes(2)
    expect(vm.selectedIds).toEqual([3, 1, 2])
    expect(vm.dirty).toBe(false)
  })

  it('TC-SC-10: 保存成功后前端收到的 count 用于提示（后端真值，不是本地长度猜的）', async () => {
    h.saveShowcase.mockResolvedValue({ success: true, count: 3, items: [1, 2, 3] })
    const { vm } = await mountCard()
    vm.addCandidate(row(4, '丁'))
    await vm.save()
    await flushPromises()
    // t mock 会把插值参数序列化出来，据此断言用的是后端返回的 count
    expect(h.msgSuccess.mock.calls[0][0]).toContain('"n":3')
  })

  it('TC-SC-11: 保存失败 → 不重拉、不改本地次序，错误如实提示', async () => {
    h.saveShowcase.mockRejectedValue(Object.assign(new Error('展示位最多 12 位'), { status: 400, code: 'SHOWCASE_LIMIT' }))
    const { vm } = await mountCard()
    const before = [...vm.selectedIds]
    await vm.save()
    await flushPromises()

    expect(h.msgError).toHaveBeenCalled()
    expect(vm.selectedIds).toEqual(before)
    expect(vm.dirty).toBe(false) // 原本就 dirty=false，失败不应把它改成 true
    expect(h.getShowcase).toHaveBeenCalledTimes(1) // 只算打开那次
  })

  it('TC-SC-12: STEP_UP_REQUIRED → 走 warning 提示（不自我弹窗、不重提交）', async () => {
    h.saveShowcase.mockRejectedValue(Object.assign(new Error('管理员验证已过期'), { status: 401, code: 'STEP_UP_REQUIRED' }))
    const { vm } = await mountCard()
    vm.addCandidate(row(4, '丁'))
    await vm.save()
    await flushPromises()

    expect(h.msgWarning).toHaveBeenCalled()
    expect(h.msgError).not.toHaveBeenCalled()
    // 只提交一次，不循环重试
    expect(h.saveShowcase).toHaveBeenCalledTimes(1)
  })

  it('TC-SC-13: 还原 → 回到服务端已存次序，dirty 归零', async () => {
    const { vm } = await mountCard()
    vm.addCandidate(row(4, '丁'))
    vm.removeAt(0)
    expect(vm.dirty).toBe(true)

    vm.reset()
    await flushPromises()
    expect(vm.selectedIds).toEqual([1, 2, 3])
    expect(vm.dirty).toBe(false)
  })

  it('TC-SC-14: 加载失败 → 出横幅 + 可重试（重试成功后恢复正常编排面）', async () => {
    h.getShowcase.mockRejectedValueOnce(new Error('网络错误'))
    const { wrapper, vm } = await mountCard()
    expect(h.msgError).toHaveBeenCalled()
    expect(wrapper.find('.sc-error').exists()).toBe(true)
    // 失败态不应露出编排列表（避免拿空/脏数据让人误操作）
    expect(wrapper.find('.sc-list').exists()).toBe(false)

    await (wrapper.vm as unknown as { load: () => Promise<void> }).load()
    await flushPromises()
    expect(wrapper.find('.sc-error').exists()).toBe(false)
    expect(vm.selectedIds).toEqual([1, 2, 3])
  })

  it('TC-SC-15: 上不了首页的三类画师在卡片里明确标出来（封禁 / 隐身 / 未开张）', async () => {
    h.getShowcase.mockResolvedValue({
      selected: [row(1, '甲'), row(2, '乙'), row(3, '丙')],
      candidates: [
        row(4, '丁', { is_banned: true }),
        row(5, '戊', { hidden: true }),
        row(6, '己', { ready: false })
      ]
    })
    const { wrapper } = await mountCard()
    const tags = wrapper.findAll('.tag-stub').map(t => t.text())
    expect(tags).toContain('compliance.admin.bannedTag')
    expect(tags).toContain('admin.showcase.hiddenTag')
    expect(tags).toContain('admin.showcase.notReadyTag')
  })
})
