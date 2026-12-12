// 2026-12-05 审计收口批回归：A10-03（价目卡 groupRange / filledTiers 非法价防护）
// + A10-04（PriceCard 实例级 AbortController 隔离，卸载/重绘不误杀其他实例）
import { describe, it, expect, vi, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import PriceCard from '../../PriceCard.vue'
import { drawCard, groupRange, cancelPendingImageLoads } from '../draw'
import type { DrawCardInput } from '../draw'
import { filledTiers } from '../tiers'
import type { PriceCardTier } from '../types'

function tier(overrides: Partial<PriceCardTier> = {}): PriceCardTier {
  return {
    id: overrides.id ?? 't-1',
    name: overrides.name ?? '头像',
    priceYuan: 'priceYuan' in overrides ? (overrides.priceYuan ?? null) : 100,
    note: overrides.note ?? '',
    group: overrides.group ?? ''
  }
}

function makeRecordingCtx() {
  const texts: string[] = []
  let drawImageCalls = 0
  const ctx = {
    measureText: (s: string) => ({ width: s.length * 8 }),
    fillText: (text: string) => { texts.push(text) },
    fillRect: () => {},
    strokeRect: () => {},
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    stroke: () => {},
    drawImage: () => { drawImageCalls += 1 },
    save: () => {},
    restore: () => {},
    rotate: () => {},
    translate: () => {},
    setLineDash: () => {}
  } as unknown as CanvasRenderingContext2D
  return { ctx, texts, getDrawImageCalls: () => drawImageCalls }
}

class TrackedImage {
  static instances: TrackedImage[] = []
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  private _src = ''
  naturalWidth = 120
  naturalHeight = 120
  constructor() {
    TrackedImage.instances.push(this)
  }
  set src(v: string) { this._src = v }
  get src() { return this._src }
}

const tStub = (key: string, params?: Record<string, unknown>) =>
  (params ? `${key}:${JSON.stringify(params)}` : key)

afterEach(() => {
  TrackedImage.instances = []
  cancelPendingImageLoads()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('画布对档位文字加省略号时不留下半个表情', async () => {
  const { ctx, texts } = makeRecordingCtx()
  const name = '图'.repeat(22)
  ctx.measureText = text => ({ width: text.length * 21 } as TextMetrics)
  await drawCard(ctx, document.createElement('canvas'), {
    title: '价目卡', contact: '', layout: 'B', picks: [], t: tStub,
    groups: [{ name: '档位', tiers: [tier({ name: name + '🎨' })] }]
  })
  expect(texts).toContain(name + '…')
})

describe('A10-03 · groupRange / filledTiers 非法价格防护', () => {
  it('groupRange 空数组安全返回 { min: 0, max: 0 }，不产出 ±Infinity', () => {
    expect(groupRange([])).toEqual({ min: 0, max: 0 })
  })

  it('groupRange 过滤 NaN / Infinity / -Infinity / 负数，保留有效非负价', () => {
    expect(groupRange([
      tier({ priceYuan: Number.NaN }),
      tier({ priceYuan: Number.POSITIVE_INFINITY }),
      tier({ priceYuan: Number.NEGATIVE_INFINITY }),
      tier({ priceYuan: -88 })
    ])).toEqual({ min: 0, max: 0 })

    expect(groupRange([
      tier({ priceYuan: Number.NaN }),
      tier({ priceYuan: Number.POSITIVE_INFINITY }),
      tier({ priceYuan: -50 }),
      tier({ priceYuan: 120 }),
      tier({ priceYuan: 360 })
    ])).toEqual({ min: 120, max: 360 })
  })

  it('filledTiers 拦截 Infinity / -Infinity / NaN / 0 / 负数', () => {
    const res = filledTiers([
      tier({ id: 'ok', name: '半身', priceYuan: 180 }),
      tier({ id: 'inf', name: '无限', priceYuan: Number.POSITIVE_INFINITY }),
      tier({ id: 'ninf', name: '负无限', priceYuan: Number.NEGATIVE_INFINITY }),
      tier({ id: 'nan', name: '非数', priceYuan: Number.NaN }),
      tier({ id: 'zero', name: '零元', priceYuan: 0 }),
      tier({ id: 'neg', name: '负价', priceYuan: -10 }),
      tier({ id: 'empty', name: '空价', priceYuan: null })
    ])
    expect(res.map(item => item.id)).toEqual(['ok'])
  })

  it('drawCard 在空档位与 NaN/Infinity 脏价下不抛错且不绘制 Infinity/NaN', async () => {
    for (const layout of ['A', 'B'] as const) {
      const { ctx, texts } = makeRecordingCtx()
      const canvas = document.createElement('canvas')
      const input: DrawCardInput = {
        title: '价目卡',
        contact: '',
        layout,
        groups: [
          { name: '空组', tiers: [] },
          {
            name: '脏价组',
            tiers: [
              tier({ name: '异常一', priceYuan: Number.POSITIVE_INFINITY }),
              tier({ name: '异常二', priceYuan: Number.NaN })
            ]
          }
        ],
        picks: [],
        t: tStub
      }
      await drawCard(ctx, canvas, input)
      expect(texts.some(s => s.includes('Infinity') || s.includes('NaN'))).toBe(false)
    }
  })
})

describe('A10-04 · 双画布与双组件 AbortController 实例隔离', () => {
  it('双画布各自持 AbortController：中止画布 A 不影响画布 B 完成加载与落笔', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('Image', TrackedImage)

    const recA = makeRecordingCtx()
    const recB = makeRecordingCtx()
    const canvasA = document.createElement('canvas')
    const canvasB = document.createElement('canvas')
    const ctrlA = new AbortController()
    const ctrlB = new AbortController()

    const baseGroup = [{ name: '水彩', tiers: [tier({ name: '头像', priceYuan: 120 })] }]
    let settledA = false
    let settledB = false
    const pA = drawCard(recA.ctx, canvasA, {
      title: 'A', contact: '', layout: 'A', groups: baseGroup,
      picks: [{ kind: 'local', src: 'https://iso-canvas.test/a.png' }], t: tStub
    }, ctrlA.signal).then(() => { settledA = true })
    const pB = drawCard(recB.ctx, canvasB, {
      title: 'B', contact: '', layout: 'A', groups: baseGroup,
      picks: [{ kind: 'local', src: 'https://iso-canvas.test/b.png' }], t: tStub
    }, ctrlB.signal).then(() => { settledB = true })

    await Promise.resolve()
    expect(TrackedImage.instances).toHaveLength(2)
    const [imgA, imgB] = TrackedImage.instances

    // 仅中止 A：A 立即 settle 且不落笔；B 仍在等待加载，未被误杀
    ctrlA.abort()
    await pA
    expect(settledA).toBe(true)
    expect(recA.getDrawImageCalls()).toBe(0)
    expect(settledB).toBe(false)
    expect(imgB.onload).toBeTypeOf('function')
    expect(imgA.onload).toBeNull()

    // B 的图片加载完成后正常落笔
    imgB.onload?.()
    await pB
    expect(settledB).toBe(true)
    expect(recB.getDrawImageCalls()).toBe(1)
  })

  it('双 PriceCard 实例：卸载实例 A 仅中止自身预览加载，不误杀实例 B 的在途例图', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('Image', TrackedImage)

    const w1 = mount(PriceCard, {
      props: {
        t: tStub,
        initialDraft: {
          title: '卡一',
          contact: '',
          layout: 'A',
          tiers: [tier({ name: '头像', priceYuan: 100 })],
          picks: [{ kind: 'local', src: 'https://iso-comp.test/comp-a.png' }]
        }
      }
    })
    const w2 = mount(PriceCard, {
      props: {
        t: tStub,
        initialDraft: {
          title: '卡二',
          contact: '',
          layout: 'A',
          tiers: [tier({ name: '半身', priceYuan: 200 })],
          picks: [{ kind: 'local', src: 'https://iso-comp.test/comp-b.png' }]
        }
      }
    })

    // 触发两个实例各自的 150ms 防抖预览绘制
    vi.advanceTimersByTime(150)
    await Promise.resolve()
    const imgA = TrackedImage.instances.find(img => img.src === 'https://iso-comp.test/comp-a.png')
    const imgB = TrackedImage.instances.find(img => img.src === 'https://iso-comp.test/comp-b.png')
    expect(imgA).toBeDefined()
    expect(imgB).toBeDefined()
    expect(imgA!.onload).toBeTypeOf('function')
    expect(imgB!.onload).toBeTypeOf('function')

    // 卸载实例 A：只清 A 的在途加载，B 保持挂起不受影响
    w1.unmount()
    expect(imgA!.onload).toBeNull()
    expect(imgB!.onload).toBeTypeOf('function')

    w2.unmount()
    expect(imgB!.onload).toBeNull()
  })
})
