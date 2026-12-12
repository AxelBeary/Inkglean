// 价目分享卡 oimimo 吸纳批三测试：导入真实档位 / 作品库例图 / 双布局持久化
// shared-824 路 B 适配：确认弹窗/取数/转换已迁宿主壳，导入经
// 子组件 emit('request-import') → 宿主取数 → expose.applyImportedTiers 回灌；
// 内部状态断言改经 wrapper.findComponent(PriceCardCore).vm（断言语义不变）
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import PriceCard from '../PriceCard.vue'
import { PriceCard as PriceCardCore } from '@inkglean/shared'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) })
}))

const getPricing = vi.fn()
const getArtworks = vi.fn()
vi.mock('../../../api/index.js', () => ({
  artistApi: { getArtworks: (...args: unknown[]) => getArtworks(...args) },
  artistPublicApi: { getPricing: (...args: unknown[]) => getPricing(...args) }
}))

vi.mock('../../../stores/artist.js', () => ({
  useArtistStore: () => ({ subdomain: 'alice' })
}))

const msgBoxConfirm = vi.fn(() => Promise.resolve('confirm'))
vi.mock('element-plus', () => ({
  ElMessage: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  // 参数不消费（断言只看调用与结果），避开宽类型透传
  ElMessageBox: { confirm: () => msgBoxConfirm() }
}))

// happy-dom 无 canvas 2d 实现：统一 stub（与既有挂载测试同口径）
function canvasContextStub() {
  return new Proxy({}, {
    get(_target, prop) {
      if (prop === 'measureText') return () => ({ width: 10 })
      if (prop === 'canvas') return { width: 0, height: 0 }
      return () => undefined
    },
    set() {
      return true
    }
  })
}

/** 微任务/宏任务冲刷：宿主事件处理器（取数/确认）为异步，等链路落定再断言 */
const flushAsync = () => new Promise(r => setTimeout(r, 0))

interface TierLike { name: string; priceYuan: number | null; note: string; group: string }
interface PickLike { kind: string; artworkId?: number; src: string }
interface ArtworkLike { id: number; title: string; src: string }
interface PriceCardCoreVM {
  form: { title: string; layout: string; tiers: TierLike[] }
  picks: PickLike[]
  requestImport: () => void
  openPicker: () => void
  togglePick: (art: ArtworkLike) => void
  removePick: (i: number) => void
  pickedArtworkIds: Set<number>
}

function mountPriceCard() {
  const wrapper = mount(PriceCard, {
    global: { mocks: { $t: (key: string) => key, $tm: () => [] } }
  })
  // 内部状态住在共享子组件：经 findComponent 取子组件 vm
  const vm = wrapper.findComponent(PriceCardCore).vm as unknown as PriceCardCoreVM
  return { wrapper, vm }
}

beforeEach(() => {
  HTMLCanvasElement.prototype.getContext = vi.fn(() => canvasContextStub()) as unknown as typeof HTMLCanvasElement.prototype.getContext
  localStorage.clear()
  vi.clearAllMocks()
  msgBoxConfirm.mockResolvedValue('confirm')
})

describe('PriceCard oimimo 吸纳批三', () => {
  // U130: 后端 CHECK 只有 available/showcase/closed（server/src/db/schema.ts），
  // 本用例曾用不存在的 'visible' 造数据 → 过滤恒假也照样绿，掩盖了「一键导入永远 0 条」。
  it('TC-PL3-01: 导入真实档位——按画风分组带出，只取 available（showcase/closed 不进价目）', async () => {
    getPricing.mockResolvedValue({
      styles: [
        {
          name: '头像', sizes: [
            { name: '大头', base_price: 180, description: '简单背景', display_status: 'available' },
            { name: '展示档', base_price: 999, description: null, display_status: 'showcase' },
            { name: '关闭档', base_price: 888, description: null, display_status: 'closed' }
          ]
        },
        { name: '立绘', sizes: [{ name: '全身', base_price: 600, description: '拆件', display_status: 'available' }] }
      ]
    })
    const { vm } = mountPriceCard()
    vm.requestImport()
    await flushAsync()

    expect(getPricing).toHaveBeenCalledWith('alice')
    expect(vm.form.tiers).toHaveLength(2)
    expect(vm.form.tiers[0]).toMatchObject({ name: '大头', priceYuan: 180, note: '简单背景', group: '头像' })
    expect(vm.form.tiers[1]).toMatchObject({ name: '全身', priceYuan: 600, group: '立绘' })
    // 展示用（showcase）与关闭（closed）档位不得被导入
    const names = vm.form.tiers.map(t => t.name)
    expect(names).not.toContain('展示档')
    expect(names).not.toContain('关闭档')
  })

  it('TC-PL3-02: 已有内容导入需两步确认——取消则不覆盖', async () => {
    getPricing.mockResolvedValue({ styles: [{ name: '头像', sizes: [{ name: '大头', base_price: 180, description: null, display_status: 'available' }] }] })
    const { vm } = mountPriceCard()
    // 预填 1 行内容（触发确认分支）
    vm.form.tiers[0].name = '私设'
    vm.form.tiers[0].priceYuan = 100

    msgBoxConfirm.mockRejectedValueOnce(new Error('cancel'))
    vm.requestImport()
    await flushAsync()
    expect(vm.form.tiers[0]).toMatchObject({ name: '私设', priceYuan: 100 })

    msgBoxConfirm.mockResolvedValueOnce('confirm')
    vm.requestImport()
    await flushAsync()
    expect(vm.form.tiers[0]).toMatchObject({ name: '大头', priceYuan: 180, group: '头像' })
  })

  it('取消导入保护未定价草稿，确认后名称、说明、分组均不拆开表情', async () => {
    const name = '图'.repeat(23)
    const group = '组'.repeat(23)
    const note = '注'.repeat(39)
    getPricing.mockResolvedValue({ styles: [{ name: group + '🎨', sizes: [
      { name: name + '🎨', base_price: 180, description: note + '🎨', display_status: 'available' }
    ] }] })
    const { vm, wrapper } = mountPriceCard()
    await wrapper.get('.pc-note').setValue('待补')
    const key = 'huiyue_price_card_draft'
    const before = localStorage.getItem(key)
    expect(before).toContain('待补')
    msgBoxConfirm.mockRejectedValueOnce(new Error('cancel'))
    vm.requestImport()
    await flushAsync()
    expect(msgBoxConfirm).toHaveBeenCalledTimes(1)
    expect(getPricing).not.toHaveBeenCalled()
    expect(localStorage.getItem(key)).toBe(before)

    vm.requestImport()
    await flushAsync()
    expect(vm.form.tiers[0]).toMatchObject({ name, note, group, priceYuan: 180 })
  })

  it('TC-PL3-03: 作品库例图勾选最多 4 张，可移除', async () => {
    getArtworks.mockResolvedValue(
      [1, 2, 3, 4, 5].map(id => ({ id, image_path: `images/a${id}.png`, title: `作品${id}`, size_tag_ids: [] }))
    )
    const { wrapper, vm } = mountPriceCard()
    vm.openPicker()
    await flushAsync()
    expect(getArtworks).toHaveBeenCalledTimes(1)

    // 宿主已组好 src 直载地址回灌：取回灌后的作品列表进共享子组件勾选
    const arts = wrapper.findComponent(PriceCardCore).props('artworks') as ArtworkLike[]
    for (const art of arts) {
      vm.togglePick(art)
    }
    expect(vm.picks).toHaveLength(4) // 第 5 张被上限拦下
    expect(vm.pickedArtworkIds.has(4)).toBe(true)
    expect(vm.pickedArtworkIds.has(5)).toBe(false)
    expect(vm.picks[0].src).toBe('/uploads/images/a1.png')

    vm.removePick(0)
    expect(vm.picks).toHaveLength(3)
  })

  it('TC-PL3-04: 布局切换随草稿持久化（B 画风卡片）', async () => {
    const { vm, wrapper } = mountPriceCard()
    expect(vm.form.layout).toBe('A')
    vm.form.layout = 'B'
    // watch 深监听 → draft-change → 宿主同步写 localStorage（无防抖）
    await wrapper.vm.$nextTick()
    const saved = JSON.parse(localStorage.getItem('huiyue_price_card_draft')!) as { layout: string }
    expect(saved.layout).toBe('B')
  })
})
