// D2：双版对比（PreviewCompare）组件级回归
// 覆盖：默认最新两版 / 版本可切换 / 卷帘 clip-path 实时裁剪（range 拖动真实调用形态）/
//      透明度模式滑杆 / 切模式不丢当前两版选择 / 比例纯函数边界 / 裂图回传
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { clampSplitPct } from '../previewModel'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key)
  })
}))

import PreviewCompare from '../PreviewCompare.vue'

type Row = { id: number; url: string; caption?: string | null; createdAt: string }

const ROWS: Row[] = [
  { id: 1, url: '/p/old.png', caption: '线稿', createdAt: '2026-11-01T10:00:00Z' },
  { id: 3, url: '/p/newest.png', caption: null, createdAt: '2026-11-03T10:00:00Z' },
  { id: 2, url: '/p/mid.png', caption: null, createdAt: '2026-11-02T10:00:00Z' }
]

function mountCompare(previews: Row[] = ROWS) {
  return mount(PreviewCompare, {
    props: { previews },
    global: { mocks: { $t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) } }
  })
}

/** 舞台上两张 <img>：第一张 A（底），第二张 B（顶，卷帘模式下被 clip-path 裁右半） */
function topImage(wrapper: ReturnType<typeof mountCompare>) {
  return wrapper.findAll('.cmp-img')[1]
}

beforeEach(() => {
  document.body.innerHTML = ''
})

describe('PreviewCompare 双版对比', () => {
  it('不足两张不渲染（没有可比的版本就不该出空壳）', () => {
    const wrapper = mountCompare([ROWS[0]])
    expect(wrapper.find('.cmp').exists()).toBe(false)
    wrapper.unmount()
  })

  it('默认选最新两版：A=最新、B=次新（与排序口径一致，与调用方传入顺序无关）', () => {
    const wrapper = mountCompare()
    const selects = wrapper.findAll('.cmp-select')
    expect(selects).toHaveLength(2)
    expect((selects[0].element as HTMLSelectElement).value).toBe('0')
    expect((selects[1].element as HTMLSelectElement).value).toBe('1')
    // 底层 A = 最新（11-03），顶层 B = 次新（11-02）
    expect(wrapper.findAll('.cmp-img')[0].attributes('src')).toBe('/p/newest.png')
    expect(topImage(wrapper).attributes('src')).toBe('/p/mid.png')
    // 序号标签与备注：有 caption 用 caption，无 caption 用「第 N 版」
    const options = wrapper.findAll('.cmp-select')[0].findAll('option')
    expect(options.map(o => o.text())).toEqual([
      'preview.compareVersion:{"n":1}',
      'preview.compareVersion:{"n":2}',
      '线稿'
    ])
    wrapper.unmount()
  })

  it('卷帘：range 拖动（input 事件）实时改分割线位置与 B 层裁剪', async () => {
    const wrapper = mountCompare()
    const range = wrapper.get('.cmp-slider')
    expect(range.attributes('type')).toBe('range')
    await range.setValue('30')

    expect(wrapper.get('.cmp-divider').attributes('style')).toContain('left: 30%')
    expect(topImage(wrapper).attributes('style')).toContain('inset(0 0 0 30%)')
    wrapper.unmount()
  })

  it('透明度模式：换模式后滑杆调上层不透明度', async () => {
    const wrapper = mountCompare()
    const modeButtons = wrapper.findAll('.cmp-mode')
    expect(modeButtons[0].attributes('aria-pressed')).toBe('true')

    await modeButtons[1].trigger('click')
    expect(modeButtons[1].attributes('aria-pressed')).toBe('true')
    expect(wrapper.find('.cmp-divider').exists()).toBe(false)

    const fadeRange = wrapper.get('.cmp-slider')
    await fadeRange.setValue('20')
    expect(topImage(wrapper).attributes('style')).toContain('opacity: 0.2')
    wrapper.unmount()
  })

  it('切换模式不丢当前两版选择', async () => {
    const wrapper = mountCompare()
    const selects = wrapper.findAll('.cmp-select')
    await selects[0].setValue('2') // A 换成第 3 版（线稿）
    await selects[1].setValue('0') // B 换成最新版

    expect((wrapper.findAll('.cmp-select')[0].element as HTMLSelectElement).value).toBe('2')
    expect((wrapper.findAll('.cmp-select')[1].element as HTMLSelectElement).value).toBe('0')

    await wrapper.findAll('.cmp-mode')[1].trigger('click')
    expect((wrapper.findAll('.cmp-select')[0].element as HTMLSelectElement).value).toBe('2')
    expect((wrapper.findAll('.cmp-select')[1].element as HTMLSelectElement).value).toBe('0')

    await wrapper.findAll('.cmp-mode')[0].trigger('click')
    expect((wrapper.findAll('.cmp-select')[0].element as HTMLSelectElement).value).toBe('2')
    expect((wrapper.findAll('.cmp-select')[1].element as HTMLSelectElement).value).toBe('0')
    wrapper.unmount()
  })

  it('A/B 选到同一版时自动错开（保留用户刚选的那一边，另一边挪开）', async () => {
    const wrapper = mountCompare()
    const selects = wrapper.findAll('.cmp-select')
    await selects[1].setValue('0') // B 选成与 A 相同
    const [a, b] = wrapper.findAll('.cmp-select').map(s => (s.element as HTMLSelectElement).value)
    expect(b).toBe('0') // 用户的选择保留
    expect(a).not.toBe(b) // 另一边自动错开，不跟自己比
    wrapper.unmount()
  })

  it('裂图：把失败图 src 回传父组件（对比图也走既有换签）', async () => {
    const wrapper = mountCompare()
    const img = topImage(wrapper)
    await img.trigger('error')
    expect(wrapper.emitted('image-error')).toEqual([['/p/mid.png']])
    wrapper.unmount()
  })

  it('clampSplitPct 边界（0 / 负数 / 100 / 超界 / 非数字）', () => {
    expect(clampSplitPct(0)).toBe(0)
    expect(clampSplitPct(-8)).toBe(0)
    expect(clampSplitPct(100)).toBe(100)
    expect(clampSplitPct(180)).toBe(100)
    expect(clampSplitPct(NaN)).toBe(50)
    expect(clampSplitPct('nope')).toBe(50)
  })
})
