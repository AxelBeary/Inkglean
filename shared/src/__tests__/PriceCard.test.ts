// F3 约稿条哑组件挂载测试（shared-824 搬家批）
// 口径对齐 web 既有挂载测试：happy-dom + canvas Proxy stub；t 桩带回显参数；
// pickerEnabled=true、artworks 桩数组
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import PriceCard from '../components/PriceCard.vue'
import type { PriceCardDraft, ImportedTier } from '../index'

// F0173: canvas stub 已收敛到 src/test-setup.ts（vitest setupFiles 全局注入），此处不再逐字复制

/** t 桩：无参回 key，带参回 key:JSON（方便断言 importOk/importTruncated/contactLine 的参数） */
const t = (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key)

/** 作品库桩：5 张，src 为宿主组好的可直载地址 */
const artworks = [1, 2, 3, 4, 5].map(id => ({ id, title: `作品${id}`, src: `https://cdn.test/a${id}.png` }))

function mountCard(props: Record<string, unknown> = {}) {
  return mount(PriceCard, { props: { t, pickerEnabled: true, artworks, ...props } })
}

/** 组件 expose 面（最小必要断言） */
interface PriceCardExposed {
  buildCanvas: () => Promise<HTMLCanvasElement | null>
  applyImportedTiers: (tiers: ImportedTier[]) => void
}

function lastDraft(wrapper: ReturnType<typeof mountCard>): PriceCardDraft {
  const evts = wrapper.emitted('draft-change')
  expect(evts, 'draft-change 应已发出').toBeTruthy()
  return evts![evts!.length - 1][0] as PriceCardDraft
}

function notifies(wrapper: ReturnType<typeof mountCard>): Array<{ kind: string; text: string }> {
  return (wrapper.emitted('notify') ?? []).map(e => e[0] as { kind: string; text: string })
}

describe('PriceCard 约稿条哑组件（shared）', () => {
  it('挂载渲染标题与默认 3 行档位', () => {
    const wrapper = mountCard()
    expect(wrapper.find('.od-page-title').text()).toBe('priceCard.title')
    expect(wrapper.findAll('.pc-tier')).toHaveLength(3)
  })

  it('档位行可加至 12 行、减至 3 行钳制', async () => {
    const wrapper = mountCard()
    const addBtn = () => wrapper.findAll('.pc-tier-actions .pc-btn--ghost')[0]
    for (let i = 0; i < 9; i++) await addBtn().trigger('click')
    expect(wrapper.findAll('.pc-tier')).toHaveLength(12)
    expect(addBtn().attributes('disabled')).toBeDefined()
    await addBtn().trigger('click')
    expect(wrapper.findAll('.pc-tier')).toHaveLength(12) // 上限钳制

    for (let i = 0; i < 9; i++) await wrapper.find('.pc-tier-main .pc-mini-btn').trigger('click')
    expect(wrapper.findAll('.pc-tier')).toHaveLength(3)
    await wrapper.find('.pc-tier-main .pc-mini-btn').trigger('click')
    expect(wrapper.findAll('.pc-tier')).toHaveLength(3) // 下限钳制
  })

  it('applyImportedTiers 三态：空集警告不动表单 / 正常落值 / 超 12 截断', async () => {
    // 空集
    const w1 = mountCard()
    const vm1 = w1.vm as unknown as PriceCardExposed
    vm1.applyImportedTiers([])
    await w1.vm.$nextTick()
    expect(w1.findAll('.pc-tier')).toHaveLength(3)
    expect(notifies(w1).some(n => n.kind === 'warning' && n.text === 'priceCard.importEmpty')).toBe(true)

    // 正常：2 档落值（名称/价格/分组标签进 DOM）
    const w2 = mountCard()
    const vm2 = w2.vm as unknown as PriceCardExposed
    vm2.applyImportedTiers([
      { name: '大头', priceYuan: 180, note: '简单背景', group: '头像' },
      { name: '全身', priceYuan: 600 }
    ])
    await w2.vm.$nextTick()
    expect(w2.findAll('.pc-tier')).toHaveLength(2)
    const inputs = w2.findAll('.pc-tier-main .pc-input')
    expect((inputs[0].element as HTMLInputElement).value).toBe('大头')
    expect((inputs[1].element as HTMLInputElement).value).toBe('180')
    expect(w2.find('.pc-tier-group').text()).toBe('头像')
    expect(notifies(w2).some(n => n.kind === 'success' && n.text === 'priceCard.importOk:{"n":2}')).toBe(true)

    // 超 12 截断：14 → 12
    const w3 = mountCard()
    const vm3 = w3.vm as unknown as PriceCardExposed
    vm3.applyImportedTiers(Array.from({ length: 14 }, (_, i) => ({ name: `档${i + 1}`, priceYuan: 100 + i })))
    await w3.vm.$nextTick()
    expect(w3.findAll('.pc-tier')).toHaveLength(12)
    expect(notifies(w3).some(n => n.kind === 'info' && n.text === 'priceCard.importTruncated:{"n":12}')).toBe(true)
  })

  it('点「挑作品」发 request-artworks 并开弹窗，网格渲染 props.artworks', async () => {
    const wrapper = mountCard()
    await wrapper.find('.pc-example .pc-btn--file').trigger('click')
    expect(wrapper.emitted('request-artworks')).toHaveLength(1)
    expect(wrapper.find('.pc-modal-mask').exists()).toBe(true)
    expect(wrapper.findAll('.pc-picker-item')).toHaveLength(5)
  })

  it('弹窗内勾选 5 张只进 4 张（上限）且可移除，src 直用宿主地址', async () => {
    const wrapper = mountCard()
    await wrapper.find('.pc-example .pc-btn--file').trigger('click')
    for (const btn of wrapper.findAll('.pc-picker-item')) await btn.trigger('click')

    expect(wrapper.findAll('.pc-thumb')).toHaveLength(4) // 第 5 张被上限拦下
    expect(notifies(wrapper).some(n => n.kind === 'warning' && n.text === 'priceCard.pickLimit')).toBe(true)
    expect(lastDraft(wrapper).picks[0].src).toBe('https://cdn.test/a1.png') // 不再拼 /uploads

    await wrapper.find('.pc-picks .pc-mini-btn').trigger('click')
    expect(wrapper.findAll('.pc-thumb')).toHaveLength(3)
  })

  it('request-import 带出 hasContent：空表单 false，预填后 true', async () => {
    const wrapper = mountCard()
    const importBtn = () => wrapper.findAll('.pc-tier-actions .pc-btn--ghost')[1]
    await importBtn().trigger('click')
    expect(wrapper.emitted('request-import')![0][0]).toEqual({ hasContent: false })

    const tierInputs = wrapper.findAll('.pc-tier-main .pc-input')
    await tierInputs[0].setValue('头像')
    await tierInputs[1].setValue('180')
    await importBtn().trigger('click')
    const evts = wrapper.emitted('request-import')!
    expect(evts[evts.length - 1][0]).toEqual({ hasContent: true })
  })

  it.each([{ name: '原稿' }, { priceYuan: 88 }, { note: '待补\n备注' }, { group: '水彩' }])(
    '导入保护未填完的后续行 %o', async (tier) => {
      const wrapper = mountCard({ initialDraft: { tiers: [{}, {}, tier] } })
      await wrapper.findAll('.pc-tier-actions .pc-btn--ghost')[1].trigger('click')
      expect(wrapper.emitted('request-import')).toEqual([[{ hasContent: true }]])
    }
  )

  it('导入和恢复草稿按输入框长度保留完整表情，边界内的表情不丢', async () => {
    const name = '图'.repeat(23)
    const note = '注'.repeat(39)
    const group = '组'.repeat(22) + '🎨'
    const tier = { name: name + '🎨', note: note + '🎨', group: group + '甲', priceYuan: 88 }
    const wrapper = mountCard()
    const vm = wrapper.vm as unknown as PriceCardExposed
    vm.applyImportedTiers([tier])
    await wrapper.vm.$nextTick()
    expect(lastDraft(wrapper).tiers[0]).toMatchObject({ name, note, group })
    const restored = mountCard({ initialDraft: { tiers: [tier] } })
    await restored.vm.$nextTick()
    expect(lastDraft(restored).tiers[0]).toMatchObject({ name, note, group })
  })

  it('布局分段 A↔B 切换并入 draft-change', async () => {
    const wrapper = mountCard()
    expect(wrapper.findAll('.pc-seg-btn')[0].attributes('aria-pressed')).toBe('true')
    await wrapper.findAll('.pc-seg-btn')[1].trigger('click')
    expect(lastDraft(wrapper).layout).toBe('B')
    await wrapper.findAll('.pc-seg-btn')[0].trigger('click')
    expect(lastDraft(wrapper).layout).toBe('A')
  })

  it('copy-text 文本含标题/分组/¥金额/联系行', async () => {
    const wrapper = mountCard()
    const vm = wrapper.vm as unknown as PriceCardExposed
    vm.applyImportedTiers([
      { name: '大头', priceYuan: 120, group: '水彩' },
      { name: '半身', priceYuan: 200, group: '水彩' },
      { name: '全身', priceYuan: 350, note: '含背景', group: '水彩' }
    ])
    await wrapper.vm.$nextTick()
    await wrapper.find('#pc-title').setValue('头像价目')
    await wrapper.find('#pc-contact').setValue('QQ 123')
    await wrapper.findAll('.pc-actions button')[1].trigger('click')

    const evts = wrapper.emitted('copy-text')
    expect(evts).toBeTruthy()
    const { text } = evts![0][0] as { text: string }
    expect(text).toContain('头像价目')
    expect(text).toContain('【水彩】')
    expect(text).toContain('¥120.00')
    expect(text).toContain('¥350.00')
    expect(text).toContain('QQ 123')
  })
})

// ─── issue 51-3（拍3-A）：0 元为非法输入——min=0.01 + 行内提示 + 不计入已填档位 ───
describe('issue 51-3: 0 元档口径', () => {
  it('档位价格输入 min=0.01', () => {
    const wrapper = mountCard()
    for (const price of wrapper.findAll('.pc-tier-main .pc-price')) {
      expect(price.attributes('min')).toBe('0.01')
    }
  })

  it('输入 0 出 pc-tier-warn 行内提示；清空恢复未填态不告警', async () => {
    const wrapper = mountCard()
    expect(wrapper.findAll('.pc-tier-warn')).toHaveLength(0) // 空输入 = 未填，不告警
    const price = wrapper.findAll('.pc-tier-main .pc-price')[0]
    await price.setValue('0')
    expect(wrapper.findAll('.pc-tier-warn')).toHaveLength(1)
    expect(wrapper.find('.pc-tier-warn').text()).toBe('priceCard.zeroPriceHint')
    await price.setValue('80')
    expect(wrapper.findAll('.pc-tier-warn')).toHaveLength(0) // 合法价撤销提示
    await price.setValue('')
    expect(wrapper.findAll('.pc-tier-warn')).toHaveLength(0)
  })

  it('0 元档不计入已填：copyText 触发 tiersMinRequired，不发 copy-text', async () => {
    const wrapper = mountCard()
    await wrapper.find('#pc-title').setValue('头像价目')
    const inputs = wrapper.findAll('.pc-tier-main .pc-input')
    // 三档：两档合法 + 一档 0 元 → filled=2 < MIN_TIERS=3
    await inputs[0].setValue('大头')
    await inputs[1].setValue('180')
    await inputs[2].setValue('半身')
    await inputs[3].setValue('0')
    await inputs[4].setValue('全身')
    await inputs[5].setValue('350')
    expect(wrapper.findAll('.pc-tier-warn')).toHaveLength(1)

    await wrapper.findAll('.pc-actions button')[1].trigger('click')
    expect(notifies(wrapper).some(n => n.kind === 'warning' && n.text === 'priceCard.tiersMinRequired')).toBe(true)
    expect(wrapper.emitted('copy-text')).toBeFalsy()
  })

  it('0 元虽不计价，导入仍须确认；清空价格后恢复空行', async () => {
    const wrapper = mountCard()
    const price = wrapper.get('.pc-price')
    const importBtn = wrapper.findAll('.pc-tier-actions .pc-btn--ghost')[1]
    await price.setValue('0')
    await importBtn.trigger('click')
    await price.setValue('')
    await importBtn.trigger('click')
    expect(wrapper.emitted('request-import')).toEqual([[{ hasContent: true }], [{ hasContent: false }]])
  })
})

// ─── SHR-01 回归：布局 A 多分组画布高度预算（组间距 24×(g−1) 不漏算） ───
describe('SHR-01 drawLayoutA 画布高度预算回归', () => {
  /** 纯公式断言：canvasH 必须 >= 实际绘制消耗（head + rows + gaps + finalGap + footer + seal） */
  function expectedMinHeight(groupCount: number, tiersPerGroup: number): number {
    const headEnd = 192 // 80 + 72 + 40
    const rowsH = groupCount * (56 + tiersPerGroup * 92)
    const interGroupGaps = Math.max(0, groupCount - 1) * 24
    const finalGap = 24
    const footerToSeal = 64
    const sealHeight = 56
    return headEnd + rowsH + interGroupGaps + finalGap + footerToSeal + sealHeight
  }

  it('g=3 每组2档：画布高度 >= 落款底部（印章不被裁）', async () => {
    const w = mountCard()
    const vm = w.vm as unknown as PriceCardExposed
    vm.applyImportedTiers([
      { name: 'A1', priceYuan: 100, group: '水彩' },
      { name: 'A2', priceYuan: 200, group: '水彩' },
      { name: 'B1', priceYuan: 150, group: '油画' },
      { name: 'B2', priceYuan: 250, group: '油画' },
      { name: 'C1', priceYuan: 180, group: '素描' },
      { name: 'C2', priceYuan: 280, group: '素描' },
    ])
    await w.vm.$nextTick()
    const canvas = await vm.buildCanvas()
    expect(canvas).not.toBeNull()
    expect(canvas!.height).toBeGreaterThanOrEqual(expectedMinHeight(3, 2))
  })

  it('g=5 每组2档：画布高度充足', async () => {
    const w = mountCard()
    const vm = w.vm as unknown as PriceCardExposed
    const tiers = Array.from({ length: 5 }, (_, gi) =>
      Array.from({ length: 2 }, (_, ti) => ({
        name: `G${gi}T${ti}`, priceYuan: 100 + gi * 50 + ti * 10, group: `组${gi}`
      }))
    ).flat()
    vm.applyImportedTiers(tiers)
    await w.vm.$nextTick()
    const canvas = await vm.buildCanvas()
    expect(canvas).not.toBeNull()
    expect(canvas!.height).toBeGreaterThanOrEqual(expectedMinHeight(5, 2))
  })

  it('g=12 每组1档（极端场景）：画布高度充足', async () => {
    const w = mountCard()
    const vm = w.vm as unknown as PriceCardExposed
    const tiers = Array.from({ length: 12 }, (_, i) => ({
      name: `档${i + 1}`, priceYuan: 50 + i * 30, group: `风格${i + 1}`
    }))
    vm.applyImportedTiers(tiers)
    await w.vm.$nextTick()
    const canvas = await vm.buildCanvas()
    expect(canvas).not.toBeNull()
    expect(canvas!.height).toBeGreaterThanOrEqual(expectedMinHeight(12, 1))
  })

  it('g=1 单组：画布高度不回归（无多余间距）', async () => {
    const w = mountCard()
    const vm = w.vm as unknown as PriceCardExposed
    vm.applyImportedTiers([
      { name: '头像', priceYuan: 100, group: '水彩' },
      { name: '半身', priceYuan: 200, group: '水彩' },
      { name: '全身', priceYuan: 350, group: '水彩' },
    ])
    await w.vm.$nextTick()
    const canvas = await vm.buildCanvas()
    expect(canvas).not.toBeNull()
    expect(canvas!.height).toBeGreaterThanOrEqual(expectedMinHeight(1, 3))
    // 单组无组间距：gapsH=0，精确断言公式
    const expected = 192 + (56 + 3 * 92) + 0 + 24 + 64 + 88
    expect(canvas!.height).toBe(expected)
  })
})
