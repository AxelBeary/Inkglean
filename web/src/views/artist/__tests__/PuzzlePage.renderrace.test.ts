// issue #188-12 回归：PuzzlePage 渲染竞态——旧一轮 buildCanvas 晚到后不得改写画布。
// 根因：buildCanvas 是 async（逐张 await loadImage），改宽高与绘制都在它自己的 await 链末尾完成，
// 而序号守卫在 buildCanvas 返回**之后**才比较 renderSeq —— 只能挡住 previewReady/previewBusy 回写，
// 挡不住旧像素覆盖新画布。典型触发：先选 6 张再快速减到 2 张（A 等 6 张、B 只等 2 张，A 必然后完成）。
// 修法：把「本轮是否过期」下沉到 buildCanvas 触碰 canvas 之前（isStale 回调）。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { shallowMount, flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
}))

const h = vi.hoisted(() => ({
  getAllOrders: vi.fn(),
  getOrder: vi.fn(),
  msgError: vi.fn()
}))

vi.mock('element-plus', () => ({
  ElMessage: { error: h.msgError, success: vi.fn(), warning: vi.fn(), info: vi.fn() }
}))

vi.mock('../../../api/index.js', () => ({
  artistApi: {
    getAllOrders: h.getAllOrders,
    getOrder: h.getOrder
  }
}))

import PuzzlePage from '../PuzzlePage.vue'

// 与组件内常量同口径（组件未导出）
const TARGET_H = 400
const GAP = 8
// 每张 1000×1000 → 拼接宽度 = TARGET_H；2 张 = 808，6 张（两行各 3 张）= 1216
const IMG_DIM = 1000

interface PickLike {
  key: string
  kind: 'deliverable' | 'reference'
  name: string
  url: string
}

/** 受控 Image：src 只登记实例，onload 由测试手动触发（用于制造“旧轮晚到”） */
class ControlledImage {
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  crossOrigin = ''
  naturalWidth = 0
  naturalHeight = 0
  private _src = ''
  set src(v: string) {
    this._src = v
    pending.push(this)
  }
  get src() {
    return this._src
  }
}

const pending: ControlledImage[] = []

/** 放行「某个 url 的最新一个在途实例」（新轮次总在旧轮次之后创建） */
async function resolveLatest(url: string) {
  const idx = pending.map((im) => im.src).lastIndexOf(url)
  expect(idx, `no pending image for ${url}`).toBeGreaterThanOrEqual(0)
  const im = pending.splice(idx, 1)[0]
  im.naturalWidth = IMG_DIM
  im.naturalHeight = IMG_DIM
  im.onload?.()
  await flushPromises()
}

/** 依次放行剩余全部在途实例（旧轮的图最后才加载完） */
async function drainPending() {
  while (pending.length) {
    const im = pending.shift() as ControlledImage
    im.naturalWidth = IMG_DIM
    im.naturalHeight = IMG_DIM
    im.onload?.()
    await flushPromises()
  }
}

interface PuzzleVM {
  order: { id: number } | null
  picked: PickLike[]
  previewReady: boolean
  doExport: () => Promise<void>
  onOrderChange: (id: number) => Promise<void>
}

function pickItems(urls: string[]): PickLike[] {
  return urls.map((u, i) => ({ key: 'd-' + i, kind: 'deliverable' as const, name: u, url: u }))
}

async function mountOrder(deliverableUrls: string[]) {
  h.getAllOrders.mockResolvedValue([{ id: 1, order_no: 'A', tier_name: 'T', client_name: 'x' }])
  h.getOrder.mockResolvedValue({
    id: 1,
    order_no: 'A',
    deliverables: deliverableUrls.map((u, i) => ({ id: i + 1, url: u, original_name: u })),
    references: []
  })
  const wrapper = shallowMount(PuzzlePage, {
    global: { mocks: { $t: (key: string) => key, $tm: () => [] } }
  })
  await flushPromises()
  const vm = wrapper.vm as unknown as PuzzleVM
  await vm.onOrderChange(1)
  await flushPromises()
  return { wrapper, vm }
}

function canvasEl(wrapper: ReturnType<typeof shallowMount>) {
  return wrapper.find('canvas').element as HTMLCanvasElement
}

describe('PuzzlePage 渲染竞态（#188-12）', () => {
  let ctx: { fillStyle: string; fillRect: ReturnType<typeof vi.fn>; drawImage: ReturnType<typeof vi.fn> }

  beforeEach(() => {
    h.getAllOrders.mockReset()
    h.getOrder.mockReset()
    h.msgError.mockClear()
    pending.length = 0
    vi.stubGlobal('Image', ControlledImage)
    ctx = { fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn() }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('导出中途换签重绘预览，仍用独立画布按点击时的选图下载一次', async () => {
    const urls = ['/a.png', '/b.png']
    const { wrapper, vm } = await mountOrder(urls)
    vm.picked = pickItems(urls)
    await nextTick()
    await drainPending()
    const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AA==')
    const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const exporting = vm.doExport()
    vm.picked[0].url = '/new-a.png'
    await nextTick()
    await resolveLatest('/new-a.png')
    await resolveLatest('/b.png')
    const preview = canvasEl(wrapper)
    expect(preview.width).toBe(2 * TARGET_H + GAP)
    await drainPending()
    await exporting
    expect(download).toHaveBeenCalledTimes(1)
    expect(encode.mock.contexts[0]).not.toBe(preview)
    expect(preview.width).toBe(2 * TARGET_H + GAP)
    wrapper.unmount()
  })

  it('预览成功后若导出时有一张加载失败，提示失败且不下载残图', async () => {
    const urls = ['/a.png', '/b.png']
    const { wrapper, vm } = await mountOrder(urls)
    vm.picked = pickItems(urls)
    await nextTick()
    await drainPending()
    expect(vm.previewReady).toBe(true)

    const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const exporting = vm.doExport()
    await resolveLatest(urls[0])
    pending.shift()!.onerror?.()
    await exporting
    expect(h.msgError).toHaveBeenCalledWith('puzzle.exportImagesFailed')
    expect(download).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('6 张先选、快速减到 2 张：旧轮晚到不得改写画布（宽高与绘制次数保持第二轮结果）', async () => {
    const six = ['/a1.png', '/a2.png', '/a3.png', '/a4.png', '/a5.png', '/a6.png']
    const { wrapper, vm } = await mountOrder(six)

    // 第一轮：6 张（全部卡在加载）
    vm.picked = pickItems(six)
    await nextTick()
    await flushPromises()

    // 第二轮：快速减到 2 张
    vm.picked = pickItems(['/a1.png', '/a2.png'])
    await nextTick()
    await flushPromises()

    // 先放行第二轮的两张 → 画布按 2 张绘制
    await resolveLatest('/a1.png')
    await resolveLatest('/a2.png')

    const canvas = canvasEl(wrapper)
    const widthAfterB = canvas.width
    const drawsAfterB = ctx.drawImage.mock.calls.length
    expect(widthAfterB).toBe(2 * TARGET_H + GAP) // 808
    expect(drawsAfterB).toBe(2)
    expect(vm.previewReady).toBe(true)

    // 再放行第一轮的 6 张（旧轮晚到）→ 画布必须原样不动
    await drainPending()

    expect(canvas.width).toBe(widthAfterB)
    expect(canvas.height).toBe(TARGET_H)
    expect(ctx.drawImage.mock.calls.length).toBe(drawsAfterB)
    // 状态仍对应最后一轮
    expect(vm.previewReady).toBe(true)

    wrapper.unmount()
  })

  it('先选 6 张再减到 1 张：旧轮晚到不得复活已归零的画布', async () => {
    const six = ['/a1.png', '/a2.png', '/a3.png', '/a4.png', '/a5.png', '/a6.png']
    const { wrapper, vm } = await mountOrder(six)

    vm.picked = pickItems(six)
    await nextTick()
    await flushPromises()

    vm.picked = pickItems(['/a1.png'])
    await nextTick()
    await flushPromises()

    // 第二轮只有 1 张 → 不足 2 张，画布归零并保持隐藏
    await resolveLatest('/a1.png')
    const canvas = canvasEl(wrapper)
    expect(canvas.width).toBe(0)
    expect(canvas.height).toBe(0)
    expect(vm.previewReady).toBe(false)
    const drawsAfterB = ctx.drawImage.mock.calls.length

    // 旧轮晚到：不得把画布重新撑开、更不得绘制
    await drainPending()
    expect(canvas.width).toBe(0)
    expect(canvas.height).toBe(0)
    expect(ctx.drawImage.mock.calls.length).toBe(drawsAfterB)
    expect(vm.previewReady).toBe(false)

    wrapper.unmount()
  })
})
