// /for-artists 算价器「客户视角 ⇄ 画师视角」（2026-12-08 P2）
// 走真实 LabCalcPanel（壳 + LabCalcClient + LabCalcArtist 共享状态），mount + trigger；quote() 另做纯函数单测
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import zhCN from '../../../../locales/zh-CN'
import en from '../../../../locales/en'
import LabCalcPanel from '../LabCalcPanel.vue'
import { quote } from '../labCalcModel'

function i18n() {
  return createI18n({ legacy: false, locale: 'zh-CN', fallbackLocale: 'zh-CN', messages: { 'zh-CN': zhCN, en } })
}
const lab = zhCN.forArtists.lab
const mountPanel = () => mount(LabCalcPanel, { global: { plugins: [i18n()] } })
type W = ReturnType<typeof mountPanel>
const toArtist = (w: W) => w.find('[data-view="artist"]').trigger('click')
const toClient = (w: W) => w.find('[data-view="client"]').trigger('click')
const sizeRow = (w: W, id: string) => w.find(`.ca-size[data-size="${id}"]`)
const setSizeState = (w: W, id: string, st: string) => sizeRow(w, id).find(`.ca-tri-btn[data-state="${st}"]`).trigger('click')
const sizePills = (w: W) => w.findAll('.c-pill--size')
const price = (w: W) => w.find('.quote-price').text()

describe('LabCalcPanel 画师视角配置 → 客户视角即时生效', () => {
  it('尺寸设「关闭」→ 客户侧该尺寸不渲染', async () => {
    const w = mountPanel()
    expect(sizePills(w)).toHaveLength(3)
    await toArtist(w)
    await setSizeState(w, 'cel-full', 'off')
    await toClient(w)
    expect(sizePills(w)).toHaveLength(2)
    expect(sizePills(w).some((p) => p.text().includes(lab.sizeFull))).toBe(false)
  })

  it('尺寸设「展示」→ 客户侧可见但不可选，带展示标签', async () => {
    const w = mountPanel()
    await toArtist(w)
    await setSizeState(w, 'cel-head', 'show')
    expect(sizeRow(w, 'cel-head').find('.ca-tri-btn[data-state="show"]').attributes('aria-checked')).toBe('true')
    await toClient(w)
    const head = sizePills(w).find((p) => p.text().includes(lab.sizeHead))!
    expect((head.element as HTMLButtonElement).disabled).toBe(true)
    expect(head.find('.show-tag').text()).toBe(lab.calcShowcaseTag)
  })

  it('当前选中尺寸被关闭 → 自动落到第一个可约尺寸并提示；最后一个可约尺寸不许关', async () => {
    const w = mountPanel() // 默认选中半身 ¥420
    await toArtist(w)
    await setSizeState(w, 'cel-half', 'off')
    expect(w.find('.calc-notice').text()).toContain(lab.sizeHead)
    await toClient(w)
    expect(price(w)).toBe('¥220')
    expect(sizePills(w).find((p) => p.classes('is-on'))!.text()).toContain(lab.sizeHead)

    await toArtist(w)
    await setSizeState(w, 'cel-full', 'show')
    await setSizeState(w, 'cel-head', 'off') // 头像是唯一可约尺寸 → 拒绝
    expect(sizeRow(w, 'cel-head').find('.ca-tri-btn[data-state="open"]').attributes('aria-checked')).toBe('true')
    expect(w.find('.calc-notice').text()).toBe(lab.calcLastOpen)
  })

  it('「+ 增项」菜单停用精细背景 → 客户侧该增项消失、已勾选的金额同步退出总价', async () => {
    const w = mountPanel()
    await w.find('.addon-row[data-addon="bg"] .c-pill--sm').trigger('click')
    expect(price(w)).toBe('¥504') // 420 + 20%×420
    await toArtist(w)
    await sizeRow(w, 'cel-half').find('.ca-add').trigger('click')
    await sizeRow(w, 'cel-half').find('.ca-menu input[data-addon="bg"]').setValue(false)
    expect(sizeRow(w, 'cel-half').find('.ca-chip[data-addon="bg"]').exists()).toBe(false)
    await toClient(w)
    expect(w.find('.addon-row[data-addon="bg"]').exists()).toBe(false)
    expect(price(w)).toBe('¥420')
  })

  it('拖拽：胶囊从尺寸行拖回增项库 = 停用；从库拖到尺寸行 = 启用', async () => {
    const w = mountPanel()
    await toArtist(w)
    const dt = { effectAllowed: '', setData: () => {} }
    await sizeRow(w, 'cel-half').find('.ca-chip[data-addon="costume"]').trigger('dragstart', { dataTransfer: dt })
    await w.find('.ca-pool').trigger('drop')
    expect(sizeRow(w, 'cel-half').find('.ca-chip[data-addon="costume"]').exists()).toBe(false)
    await w.find('.ca-chip--pool[data-addon="costume"]').trigger('dragstart', { dataTransfer: dt })
    await sizeRow(w, 'cel-half').trigger('drop')
    expect(sizeRow(w, 'cel-half').find('.ca-chip[data-addon="costume"]').exists()).toBe(true)
  })

  it('差异价：头像尺寸「复杂服饰」改 ¥50 只作用于头像，半身仍 ¥80', async () => {
    const w = mountPanel()
    await toArtist(w)
    await sizeRow(w, 'cel-head').find('.ca-diff').trigger('click')
    expect(sizeRow(w, 'cel-head').find('.ca-chip[data-addon="costume"]').text()).toContain('¥50')
    expect(sizeRow(w, 'cel-half').find('.ca-chip[data-addon="costume"]').text()).toContain('¥80')
    await toClient(w)
    await w.find('.addon-row[data-addon="costume"] .c-pill--sm').trigger('click')
    expect(price(w)).toBe('¥500') // 半身 420 + 80
    await sizePills(w).find((p) => p.text().includes(lab.sizeHead))!.trigger('click')
    expect(w.find('.addon-row[data-addon="costume"]').text()).toContain('¥50')
    expect(price(w)).toBe('¥270') // 头像 220 + 50
  })
})

describe('labCalcModel.quote 真公式', () => {
  it('百分比只按基础价：叠了固定增项后百分比金额不变', () => {
    const a = quote({ base: 420, fixed: [], percents: [20], usage: 1, rush: 1 })
    const b = quote({ base: 420, fixed: [80, 360], percents: [20], usage: 1, rush: 1 })
    expect(a.percent).toBe(84)
    expect(b.percent).toBe(84)
    expect(b.finalPrice).toBe(420 + 80 + 360 + 84)
  })

  it('用途 × 加急逐个取整（与后台引擎同序；演示以整元计，不比到分）', () => {
    expect(quote({ base: 220, fixed: [50], percents: [20], usage: 2, rush: 1.5 }).finalPrice).toBe(942)
    expect(quote({ base: 123, fixed: [], percents: [], usage: 1, rush: 1.5 }).finalPrice).toBe(185)
    // 一次取整会算成 round(101*2.25)=227；后台 applyMultipliersAndDiscount 是先乘用途取整、
    // 再乘加急取整：round(151.5)=152 → round(228)=228。半档倍率下差 1，演示必须与后台同序
    expect(quote({ base: 101, fixed: [], percents: [], usage: 1.5, rush: 1.5 }).finalPrice).toBe(228)
  })
})
