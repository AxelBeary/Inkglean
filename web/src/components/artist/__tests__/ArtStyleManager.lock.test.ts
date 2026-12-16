// REQ-045 W6-PrefsLock · 独立啄虫审查 P2-3：ArtStyleManager 排序在途锁回归
// 1) bringToFront 必须持锁执行：在途（reordering=true）时并发触发直接返回 false，不发任何 PUT；
// 2) bringToFront 失败时 load() 回滚前端顺序并返回 false；
// 3) setAsDefault 只有在 bringToFront 真成功时才弹 ElMessage.success——失败绝不弹假成功。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { shallowMount, flushPromises } from '@vue/test-utils'

interface LockStyleRow {
  id: number
  name: string
  sort_order: number
  is_active: number
  sizes: unknown[]
  addons: unknown[]
}

interface ArtStyleManagerLockVm {
  styles: LockStyleRow[]
  reordering: boolean
  bringToFront(style: LockStyleRow): Promise<boolean>
  setAsDefault(style: LockStyleRow): Promise<unknown>
}

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

const h = vi.hoisted(() => ({
  getArtStyles: vi.fn(),
  getProfile: vi.fn(),
  getArtworks: vi.fn(),
  getAddonTemplates: vi.fn(),
  getAllSizeOverrides: vi.fn(),
  updateArtStyle: vi.fn(),
  updateProfile: vi.fn(),
  msgSuccess: vi.fn(),
  msgError: vi.fn()
}))

vi.mock('element-plus', () => ({
  ElMessage: { success: h.msgSuccess, error: h.msgError, info: vi.fn(), warning: vi.fn() },
  ElMessageBox: { confirm: vi.fn(() => Promise.resolve('confirm')) }
}))

vi.mock('../../../api/index.js', () => ({
  artistApi: {
    getArtStyles: h.getArtStyles,
    getProfile: h.getProfile,
    getArtworks: h.getArtworks,
    getAddonTemplates: h.getAddonTemplates,
    getAllSizeOverrides: h.getAllSizeOverrides,
    updateArtStyle: h.updateArtStyle,
    updateProfile: h.updateProfile,
    updateStyleSize: vi.fn(),
    deleteArtStyle: vi.fn(),
    deleteStyleSize: vi.fn(),
    setStyleAddons: vi.fn(),
    setSizeOverrides: vi.fn(),
    saveAddonSettings: vi.fn(),
    createAddonTemplate: vi.fn()
  }
}))

import ArtStyleManager from '../ArtStyleManager.vue'

/** 夹具：三条画风（s0 首位默认 + s1/s2 靠后），足够覆盖置顶持久化与回滚 */
const FIXTURE: LockStyleRow[] = [
  { id: 1, name: '首位', sort_order: 0, is_active: 1, sizes: [], addons: [] },
  { id: 2, name: '中位', sort_order: 1, is_active: 1, sizes: [], addons: [] },
  { id: 3, name: '末位', sort_order: 2, is_active: 1, sizes: [], addons: [] }
]

function cloneFixture(): LockStyleRow[] {
  return FIXTURE.map(s => ({ ...s, sizes: [], addons: [] }))
}

function mountManager() {
  const wrapper = shallowMount(ArtStyleManager, {
    global: {
      mocks: { $t: (key: string) => key },
      directives: { loading: () => {} }
    }
  })
  return wrapper.vm as unknown as ArtStyleManagerLockVm
}

/** 让逐条 PUT 全部挂在同一道门闸上：模拟持久化在途，放行后全部完成 */
function gatedPut(): { release: () => void } {
  let release!: () => void
  const gate = new Promise<void>(r => { release = r })
  h.updateArtStyle.mockImplementation(() => gate.then(() => ({})))
  return { release }
}

describe('ArtStyleManager 排序在途锁（P2-3）', () => {
  beforeEach(() => {
    h.getArtStyles.mockReset().mockImplementation(async () => cloneFixture())
    h.getProfile.mockReset().mockResolvedValue({ multi_style_enabled: 1 })
    h.getArtworks.mockReset().mockResolvedValue([])
    h.getAddonTemplates.mockReset().mockResolvedValue([])
    h.getAllSizeOverrides.mockReset().mockResolvedValue([])
    h.updateArtStyle.mockReset().mockResolvedValue({})
    h.updateProfile.mockReset().mockResolvedValue({})
    h.msgSuccess.mockClear()
    h.msgError.mockClear()
  })

  it('在途锁挡住并发 bringToFront：第二路直接 false，不发 PUT，锁最终复位', async () => {
    const vm = mountManager()
    await flushPromises()
    const gate = gatedPut()
    const target = vm.styles[2]

    // 第一路先进入在途（同步置锁），第二路并发触发必须被锁拒绝
    const first = vm.bringToFront(target)
    const second = vm.bringToFront(target)
    expect(await second).toBe(false)
    expect(vm.reordering).toBe(true)

    gate.release()
    expect(await first).toBe(true)
    expect(vm.reordering).toBe(false)
    // 被拒绝的一路没有产生任何额外 PUT
    expect(h.updateArtStyle).toHaveBeenCalledTimes(3) // 仅第一路的 0/1/2 三条
    h.updateArtStyle.mockClear()

    // 锁复位后允许下一次置顶
    expect(await vm.bringToFront(vm.styles[2])).toBe(true)
  })

  it('bringToFront 失败：返回 false 并 load() 回滚顺序，不弹成功提示', async () => {
    const vm = mountManager()
    await flushPromises()
    h.getArtStyles.mockClear()
    h.updateArtStyle.mockRejectedValueOnce(new Error('保存失败'))

    const ok = await vm.bringToFront(vm.styles[2])
    await flushPromises()

    expect(ok).toBe(false)
    // 回滚 = 重拉服务端权威顺序
    expect(h.getArtStyles).toHaveBeenCalledTimes(1)
    expect(vm.styles.map(s => s.id)).toEqual([1, 2, 3])
    expect(h.msgSuccess).not.toHaveBeenCalled()
    expect(h.msgError).toHaveBeenCalledWith('保存失败')
  })

  it('setAsDefault：置顶失败绝不弹假成功；成功才弹', async () => {
    const vm = mountManager()
    await flushPromises()

    // 失败路径
    h.updateArtStyle.mockRejectedValueOnce(new Error('保存失败'))
    await vm.setAsDefault(vm.styles[2])
    await flushPromises()
    expect(h.msgSuccess).not.toHaveBeenCalled()

    // 成功路径
    await vm.setAsDefault(vm.styles[2])
    await flushPromises()
    expect(h.msgSuccess).toHaveBeenCalledWith('styleManage.defaultChanged')
    expect(vm.styles[0]?.id).toBe(3)
  })
})
