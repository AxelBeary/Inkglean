// /for-artists 试用台「自由收款节点」（2026-12-08 P1）
// 组件级用例走真实 LabPayPanel（mount + trigger），纯计算另测 labPayMath；口径与真实后台 PaymentBar / WorkflowPaymentEditor 对账
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import zhCN from '../../../../locales/zh-CN'
import en from '../../../../locales/en'
import LabPayPanel from '../LabPayPanel.vue'
import ForArtistsDemoLab from '../ForArtistsDemoLab.vue'
import { DETACH_BP, dragPair, settleElastic, splitAmounts, toggleNode } from '../labPayMath'
import { MIN_BP, NEW_BP } from '../../../../constants/workflow'
import paymentBarSource from '../../../artist/PaymentBar.vue?raw'

function i18n() {
  return createI18n({ legacy: false, locale: 'zh-CN', fallbackLocale: 'zh-CN', messages: { 'zh-CN': zhCN, en } })
}
const lab = zhCN.forArtists.lab
const mountPanel = () => mount(LabPayPanel, { global: { plugins: [i18n()] } })
const segPcts = (w: ReturnType<typeof mountPanel>) => w.findAll('.pay-seg-pct').map((s) => s.text())
const amounts = (w: ReturnType<typeof mountPanel>) => w.findAll('.pay-row-amt').map((s) => Number(s.text().replace('¥', '')))

describe('LabPayPanel 自由收款节点', () => {
  it('初始为 30/70 两期，客户手机清单合计恰为 ¥800，首期标「下期应付」', () => {
    const w = mountPanel()
    expect(segPcts(w)).toEqual(['30%', '70%'])
    expect(amounts(w)).toEqual([240, 560])
    expect(w.find('.pay-total b').text()).toBe('¥800')
    expect(w.find('.pay-row.is-next').text()).toContain(lab.payNextDue)
  })

  it('打开「线稿」收款：从尾款切出 NEW_BP（10%），出现第三段且合计仍 100%', async () => {
    const w = mountPanel()
    await w.findAll('.pay-switch')[1].trigger('click')
    expect(NEW_BP).toBe(1000)
    expect(segPcts(w)).toEqual(['30%', '10%', '60%'])
    expect(amounts(w)).toEqual([240, 80, 480])
    expect(w.findAll('.pay-switch')[1].attributes('aria-checked')).toBe('true')
  })

  it('关闭非尾款节点：其比例并入尾款；尾款开关禁用', async () => {
    const w = mountPanel()
    await w.findAll('.pay-switch')[0].trigger('click')
    expect(segPcts(w)).toEqual(['100%'])
    expect(amounts(w)).toEqual([800])
    const finalSwitch = w.findAll('.pay-switch')[4]
    expect((finalSwitch.element as HTMLButtonElement).disabled).toBe(true)
    expect(finalSwitch.attributes('title')).toBe(lab.payFinalLock)
  })

  it('尾款不足以再切一期时拒绝开启并提示（finalTooLow 同口径）', async () => {
    const w = mountPanel()
    // 尾款硬底线 5%：手柄一路 → 只能压到 95/5
    for (let i = 0; i < 70; i += 1) await w.find('.pay-handle').trigger('keydown', { key: 'ArrowRight' })
    expect(segPcts(w)).toEqual(['95%', '5%'])
    await w.findAll('.pay-switch')[1].trigger('click')
    expect(w.find('.pay-tip').text()).toBe(lab.payFinalTooLow)
    expect(w.findAll('.pay-switch')[1].attributes('aria-checked')).toBe('false')
    expect(segPcts(w)).toEqual(['95%', '5%'])
  })

  it('键盘：手柄 → 每次 1%（左增右减），← 每次 1%，被减的一段不低于 5%', async () => {
    const w = mountPanel()
    const h = w.find('.pay-handle')
    for (let i = 0; i < 3; i += 1) await h.trigger('keydown', { key: 'ArrowRight' })
    expect(segPcts(w)).toEqual(['33%', '67%'])
    await h.trigger('keydown', { key: 'ArrowLeft', shiftKey: true })
    expect(segPcts(w)).toEqual(['28%', '72%'])
    for (let i = 0; i < 40; i += 1) await w.find('.pay-handle').trigger('keydown', { key: 'ArrowLeft' })
    expect(segPcts(w)).toEqual(['5%', '95%'])
    expect(amounts(w)).toEqual([40, 760])
  })

  it('拖拽：弹性区松手回弹到 5%；拖过脱离线松手 = 关闭该期并入尾款；pointercancel 不提交', async () => {
    const w = mountPanel() // 无布局环境下轨道宽按 600px 计
    let h = w.find('.pay-handle')
    // −160px ≈ −27%：草稿 3% 落在弹性区
    await h.trigger('pointerdown', { clientX: 300 })
    await h.trigger('pointermove', { clientX: 140 })
    expect(segPcts(w)).toEqual(['3%', '97%'])
    expect(w.find('.pay-seg.is-elastic').exists()).toBe(true)
    expect(w.find('.pay-tip').text()).toBe(lab.payElasticHint)
    await h.trigger('pointerup', { clientX: 140 })
    expect(segPcts(w)).toEqual(['5%', '95%'])

    // 取消：拖动后系统打断，回到拖前
    h = w.find('.pay-handle')
    await h.trigger('pointerdown', { clientX: 300 })
    await h.trigger('pointermove', { clientX: 360 })
    expect(segPcts(w)).toEqual(['15%', '85%'])
    await h.trigger('pointercancel')
    expect(segPcts(w)).toEqual(['5%', '95%'])

    // 脱离：草稿拖到 <1.5%
    h = w.find('.pay-handle')
    await h.trigger('pointerdown', { clientX: 300 })
    await h.trigger('pointermove', { clientX: 270 })
    expect(w.find('.pay-seg.is-detach').exists()).toBe(true)
    expect(w.find('.pay-tip').text()).toBe(lab.payDetachHint)
    await h.trigger('pointerup', { clientX: 270 })
    expect(segPcts(w)).toEqual(['100%'])
    expect(w.findAll('.pay-switch')[0].attributes('aria-checked')).toBe('false')
    expect(w.find('.pay-handle').exists()).toBe(false)
  })

  it('恢复默认回到 30/70', async () => {
    const w = mountPanel()
    expect((w.find('.pay-reset').element as HTMLButtonElement).disabled).toBe(true)
    await w.findAll('.pay-switch')[3].trigger('click')
    await w.find('.pay-reset').trigger('click')
    expect(segPcts(w)).toEqual(['30%', '70%'])
  })

  it('试用台壳：收款 tab 排第 2 位并能切入', async () => {
    const w = mount(ForArtistsDemoLab, { global: { plugins: [i18n()] } })
    const tabs = w.findAll('.lab-tab')
    expect(tabs).toHaveLength(5)
    expect(tabs[1].text()).toContain(lab.tabPay)
    await w.find('#lab-tab-pay').trigger('click')
    expect(w.find('.pay-arena').exists()).toBe(true)
  })
})

describe('labPayMath 与真实后台同口径', () => {
  it('脱离线与 PaymentBar.ELASTIC_THRESHOLD 同值（源码对账防漂移）', () => {
    const m = paymentBarSource.match(/ELASTIC_THRESHOLD\s*=\s*(\d+)/)
    expect(m && Number(m[1])).toBe(DETACH_BP)
  })

  it('左段拖到 <1.5% = 脱离；1.5%~5% = 弹性，松手回弹 5%', () => {
    expect(dragPair(3000, 7000, -2900, true)).toMatchObject({ left: 100, right: 9900, detach: 'left', elastic: 'left' })
    const r = dragPair(3000, 7000, -2800, true)
    expect(r).toMatchObject({ left: 200, elastic: 'left', detach: null })
    expect(settleElastic(r.left, r.right, 'left')).toEqual([MIN_BP, 9500])
  })

  it('右段是尾款时硬底线 5%，不进弹性区', () => {
    expect(dragPair(3000, 7000, 6900, true)).toEqual({ left: 9500, right: 500, elastic: null, detach: null })
    expect(dragPair(3000, 1000, 900, false)).toMatchObject({ left: 3900, right: 100, detach: 'right' })
  })

  it('开启时尾款不足 NEW_BP+5% 只切到尾款剩 5%；切不出 5% 拒绝；尾款不可关', () => {
    expect(toggleNode([3000, null, null, null, 7000], 1, true)).toEqual({ bps: [3000, 1000, null, null, 6000], error: null })
    expect(toggleNode([8500, null, null, null, 1300], 1, true)).toEqual({ bps: [8500, 800, null, null, 500], error: null })
    expect(toggleNode([9200, null, null, null, 800], 1, true)).toEqual({ bps: [9200, null, null, null, 800], error: 'finalTooLow' })
    expect(toggleNode([3000, 1000, null, null, 6000], 1, false)).toEqual({ bps: [3000, null, null, null, 7000], error: null })
    expect(toggleNode([3000, null, null, null, 7000], 4, false).error).toBe('finalLocked')
  })

  it('拆金额：最后一期吃掉取整差，合计恒等于总价', () => {
    const parts = splitAmounts(999, [3300, 3300, 3400])
    expect(parts).toEqual([330, 330, 339])
    expect(parts.reduce((s, n) => s + n, 0)).toBe(999)
    expect(splitAmounts(100, [3333, 3333, 3334]).reduce((s, n) => s + n, 0)).toBe(100)
  })
})
