// REQ-046 W2：ArtStyleManager + StyleCard 连续排序竞态回归
// 覆盖：首次 sort_order 保存尚未返回时用户再次调序，延迟首个响应后，
// 最终界面渲染顺序与服务端（模拟数据库）sort_order 均保留最后一次顺序。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import type { ManagerSizeRow, ManagerStyleRow } from '../style-manage/types'

interface Deferred {
  promise: Promise<Record<string, never>>
  resolve: () => void
}

function createDeferred(): Deferred {
  let resolve!: () => void
  const promise = new Promise<Record<string, never>>((r) => {
    resolve = () => r({})
  })
  return { promise, resolve }
}

const h = vi.hoisted(() => ({
  getArtStyles: vi.fn(),
  getProfile: vi.fn(),
  getArtworks: vi.fn(),
  getAddonTemplates: vi.fn(),
  getAllSizeOverrides: vi.fn(),
  updateArtStyle: vi.fn(),
  updateStyleSize: vi.fn(),
  msgSuccess: vi.fn(),
  msgError: vi.fn()
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key })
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
    updateStyleSize: h.updateStyleSize,
    updateProfile: vi.fn(),
    deleteArtStyle: vi.fn(),
    deleteStyleSize: vi.fn(),
    setStyleAddons: vi.fn(),
    setSizeOverrides: vi.fn(),
    saveAddonSettings: vi.fn(),
    createAddonTemplate: vi.fn()
  }
}))

import ArtStyleManager from '../ArtStyleManager.vue'
import StyleCard from '../style-manage/StyleCard.vue'
import SortableList from '../../common/SortableList.vue'

interface FakeDb {
  styles: Array<{ id: number; name: string; sort_order: number; is_active: number; sizes: Array<{ id: number; name: string; base_price: number; sort_order: number }>; addons: [] }>
}

function makeDb(): FakeDb {
  return {
    styles: [
      {
        id: 1,
        name: 'Q版',
        sort_order: 0,
        is_active: 1,
        sizes: [
          { id: 10, name: '头像', base_price: 100, sort_order: 0 },
          { id: 20, name: '半身', base_price: 200, sort_order: 1 },
          { id: 30, name: '全身', base_price: 300, sort_order: 2 }
        ],
        addons: []
      },
      { id: 2, name: '水彩', sort_order: 1, is_active: 1, sizes: [], addons: [] },
      { id: 3, name: '赛璐璐', sort_order: 2, is_active: 1, sizes: [], addons: [] }
    ]
  }
}

function cloneDbStyles(db: FakeDb): ManagerStyleRow[] {
  return [...db.styles]
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((s) => ({
      ...s,
      addons: [],
      sizes: [...s.sizes]
        .sort((a, b) => a.sort_order - b.sort_order)
        .map((sz) => ({ ...sz })) as ManagerSizeRow[]
    }))
}

function mountRealManager() {
  return mount(ArtStyleManager, {
    global: {
      mocks: { $t: (key: string) => key },
      directives: { loading: () => {} },
      stubs: {
        // 保持 StyleCard 与 SortableList 为真实组件；仅 stub Element Plus 与无关弹窗
        StyleCard: false,
        'el-card': { template: '<div class="el-card-stub"><slot name="header" /><slot /></div>' },
        'el-button': { template: '<button type="button" v-bind="$attrs"><slot /></button>' },
        'el-switch': { template: '<input type="checkbox" class="el-switch-stub" />' },
        'el-tag': { template: '<span class="el-tag-stub"><slot /></span>' },
        'el-image': { template: '<div class="el-image-stub" />' },
        'el-empty': { template: '<div class="el-empty-stub" />' },
        'el-select': { template: '<select><slot /></select>' },
        'el-option': { template: '<option />' },
        StyleEditDialog: { template: '<div />' },
        SizeEditDialog: { template: '<div />' },
        AddonCreateDialog: { template: '<div />' },
        AddonSettingsDialog: { template: '<div />' },
        AddonImportDialog: { template: '<div />' },
        StyleAddonPreviewDialog: { template: '<div />' }
      }
    }
  })
}

describe('ArtStyleManager + StyleCard 连续排序竞态（REQ-046 W2）', () => {
  let db: FakeDb

  beforeEach(() => {
    db = makeDb()
    h.getArtStyles.mockReset().mockImplementation(async () => cloneDbStyles(db))
    h.getProfile.mockReset().mockResolvedValue({ multi_style_enabled: 1 })
    h.getArtworks.mockReset().mockResolvedValue([])
    h.getAddonTemplates.mockReset().mockResolvedValue([])
    h.getAllSizeOverrides.mockReset().mockResolvedValue([])
    h.updateArtStyle.mockReset()
    h.updateStyleSize.mockReset()
    h.msgSuccess.mockClear()
    h.msgError.mockClear()
  })

  it('尺寸连续调序：首轮首个 PUT 延迟返回期间再次调序，最终 UI 与 DB 均为最后一次顺序', async () => {
    const firstWrite = createDeferred()
    let sizeCallCount = 0
    h.updateStyleSize.mockImplementation(async (styleId: number, sizeId: number, patch: { sort_order: number }) => {
      sizeCallCount += 1
      const callIdx = sizeCallCount
      if (callIdx === 1) await firstWrite.promise
      const style = db.styles.find((s) => s.id === styleId)
      const size = style?.sizes.find((sz) => sz.id === sizeId)
      if (size) size.sort_order = patch.sort_order
      return {}
    })

    const wrapper = mountRealManager()
    await flushPromises()

    const firstCard = wrapper.findAllComponents(StyleCard)[0]
    expect(firstCard.findAll('.size-row-name').map((n) => n.text())).toEqual(['头像', '半身', '全身'])

    // 第一次调序：头像(10) 下移 → [半身(20), 头像(10), 全身(30)]；首条 PUT 挂起
    await firstCard.findAll('.size-drag-handle')[0].trigger('keydown.down')
    expect(h.updateStyleSize).toHaveBeenCalledTimes(1)
    expect(firstCard.findAll('.size-row-name').map((n) => n.text())).toEqual(['半身', '头像', '全身'])

    // 第一次尚未返回，用户立刻再次调序：头像(10, 现索引 1) 再下移 → [半身(20), 全身(30), 头像(10)]
    await firstCard.findAll('.size-drag-handle')[1].trigger('keydown.down')
    expect(firstCard.findAll('.size-row-name').map((n) => n.text())).toEqual(['半身', '全身', '头像'])

    // 放行延迟的首条响应，等待串行队列跑完
    firstWrite.resolve()
    await flushPromises()

    const finalDomNames = firstCard.findAll('.size-row-name').map((n) => n.text())
    const finalDbOrder = [...db.styles[0].sizes]
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((s) => ({ id: s.id, name: s.name, sort_order: s.sort_order }))

    expect(finalDomNames).toEqual(['半身', '全身', '头像'])
    expect(finalDbOrder).toEqual([
      { id: 20, name: '半身', sort_order: 0 },
      { id: 30, name: '全身', sort_order: 1 },
      { id: 10, name: '头像', sort_order: 2 }
    ])
    expect(h.msgError).not.toHaveBeenCalled()
    expect(h.msgSuccess).toHaveBeenCalledTimes(1)
  })

  it('画风连续调序：首轮首个 PUT 延迟返回期间再次点击下移，最终 UI 与 DB 均为最后一次顺序', async () => {
    const firstWrite = createDeferred()
    let styleCallCount = 0
    h.updateArtStyle.mockImplementation(async (styleId: number, patch: { sort_order: number }) => {
      styleCallCount += 1
      const callIdx = styleCallCount
      if (callIdx === 1) await firstWrite.promise
      const style = db.styles.find((s) => s.id === styleId)
      if (style) style.sort_order = patch.sort_order
      return {}
    })

    const wrapper = mountRealManager()
    await flushPromises()

    const getStyleNames = () => wrapper.findAll('.style-card-name').map((n) => n.text().replace('⠿', '').trim())
    expect(getStyleNames()).toEqual(['Q版', '水彩', '赛璐璐'])

    // 第一次调序：Q版(1) 下移 → [水彩(2), Q版(1), 赛璐璐(3)]；首条 PUT 挂起
    await wrapper.findAllComponents(StyleCard)[0].findAll('.style-move-btn')[1].trigger('click')
    expect(h.updateArtStyle).toHaveBeenCalledTimes(1)
    expect(getStyleNames()).toEqual(['水彩', 'Q版', '赛璐璐'])

    // 第一次尚未返回，用户立刻再次调序：Q版(1, 现索引 1) 再下移 → [水彩(2), 赛璐璐(3), Q版(1)]
    await wrapper.findAllComponents(StyleCard)[1].findAll('.style-move-btn')[1].trigger('click')
    expect(getStyleNames()).toEqual(['水彩', '赛璐璐', 'Q版'])

    // 放行延迟的首条响应，等待串行队列跑完
    firstWrite.resolve()
    await flushPromises()

    const finalDbOrder = [...db.styles]
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((s) => ({ id: s.id, name: s.name, sort_order: s.sort_order }))

    expect(getStyleNames()).toEqual(['水彩', '赛璐璐', 'Q版'])
    expect(finalDbOrder).toEqual([
      { id: 2, name: '水彩', sort_order: 0 },
      { id: 3, name: '赛璐璐', sort_order: 1 },
      { id: 1, name: 'Q版', sort_order: 2 }
    ])
    expect(h.msgError).not.toHaveBeenCalled()
    expect(h.msgSuccess).toHaveBeenCalledTimes(1)
  })

  it('bringToFront 在途期间禁用画风 SortableList，并按快照写完后恢复可用', async () => {
    h.getProfile.mockReset().mockResolvedValue({ multi_style_enabled: 0 })
    const firstWrite = createDeferred()
    let callCount = 0
    h.updateArtStyle.mockImplementation(async (styleId: number, patch: { sort_order: number }) => {
      callCount += 1
      if (callCount === 1) await firstWrite.promise
      const style = db.styles.find((s) => s.id === styleId)
      if (style) style.sort_order = patch.sort_order
      return {}
    })

    const wrapper = mountRealManager()
    await flushPromises()

    const styleList = wrapper.findAllComponents(SortableList).find((c) => c.classes().includes('style-grid'))
    expect(styleList).toBeDefined()
    const isStyleListDisabled = () => (styleList!.props() as { disabled?: boolean }).disabled
    expect(isStyleListDisabled()).toBe(false)

    const secondCard = wrapper.findAllComponents(StyleCard).find((c) => c.props('style').id === 2)!
    const setDefaultBtn = secondCard.findAll('button').find((b) => b.text().trim() === 'styleManage.setAsDefault')
    expect(setDefaultBtn).toBeDefined()

    await setDefaultBtn!.trigger('click')
    expect(h.updateArtStyle).toHaveBeenCalledTimes(1)
    expect(isStyleListDisabled()).toBe(true)

    firstWrite.resolve()
    await flushPromises()

    expect(isStyleListDisabled()).toBe(false)
    const finalDbOrder = [...db.styles]
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((s) => ({ id: s.id, sort_order: s.sort_order }))
    expect(finalDbOrder).toEqual([
      { id: 2, sort_order: 0 },
      { id: 1, sort_order: 1 },
      { id: 3, sort_order: 2 }
    ])
    expect(h.msgError).not.toHaveBeenCalled()
  })

  it('bringToFront 在途期间调整默认画风尺寸顺序不被静默丢弃，UI 与 DB 均落新顺序', async () => {
    h.getProfile.mockReset().mockResolvedValue({ multi_style_enabled: 0 })
    db.styles[1].sizes = [
      { id: 21, name: '水彩头像', base_price: 120, sort_order: 0 },
      { id: 22, name: '水彩半身', base_price: 220, sort_order: 1 },
      { id: 23, name: '水彩全身', base_price: 320, sort_order: 2 }
    ]
    const artStyleWrite = createDeferred()
    let artStyleCalls = 0
    h.updateArtStyle.mockImplementation(async (styleId: number, patch: { sort_order: number }) => {
      artStyleCalls += 1
      if (artStyleCalls === 1) await artStyleWrite.promise
      const style = db.styles.find((s) => s.id === styleId)
      if (style) style.sort_order = patch.sort_order
      return {}
    })
    h.updateStyleSize.mockImplementation(async (styleId: number, sizeId: number, patch: { sort_order: number }) => {
      const style = db.styles.find((s) => s.id === styleId)
      const size = style?.sizes.find((sz) => sz.id === sizeId)
      if (size) size.sort_order = patch.sort_order
      return {}
    })

    const wrapper = mountRealManager()
    await flushPromises()

    // 触发画风 #2 设为默认（bringToFront 置顶后 #2 成为新的未锁定默认画风，首个 art_styles PUT 挂起）
    const secondCard = wrapper.findAllComponents(StyleCard).find((c) => c.props('style').id === 2)!
    const setDefaultBtn = secondCard.findAll('button').find((b) => b.text().trim() === 'styleManage.setAsDefault')
    expect(setDefaultBtn).toBeDefined()
    await setDefaultBtn!.trigger('click')
    expect(h.updateArtStyle).toHaveBeenCalledTimes(1)

    const promotedCard = wrapper.findAllComponents(StyleCard).find((c) => c.props('style').id === 2)!
    expect(promotedCard.props('locked')).toBe(false)
    await promotedCard.findAll('.size-drag-handle')[0].trigger('keydown.down')

    artStyleWrite.resolve()
    await flushPromises()

    expect(h.updateStyleSize).toHaveBeenCalled()
    expect(promotedCard.findAll('.size-row-name').map((n) => n.text())).toEqual(['水彩半身', '水彩头像', '水彩全身'])
    const finalDbSizes = [...db.styles.find((s) => s.id === 2)!.sizes]
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((sz) => sz.name)
    expect(finalDbSizes).toEqual(['水彩半身', '水彩头像', '水彩全身'])
    expect(h.msgError).not.toHaveBeenCalled()
  })
})
