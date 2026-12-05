// D2：过程稿纯逻辑（排序口径 + 对比比例）单测
// 覆盖：时间倒序/同刻 id 倒序、默认最新两版、clampSplitPct 边界（0/负数/100/超界/非数字/字符串）
import { describe, it, expect } from 'vitest'
import { clampSplitPct, failingImageSrc, pickLatestTwo, sortPreviews } from '../previewModel'

type Row = { id: number; url: string; caption?: string | null; createdAt: string }

const row = (id: number, createdAt: string): Row => ({ id, url: `/p/${id}.png`, caption: null, createdAt })

describe('sortPreviews 排序口径（迁移 v81 原注释：时间倒序、同刻按 id 倒序）', () => {
  it('按时间倒序；同一时刻按 id 倒序', () => {
    const list = [
      row(1, '2026-11-01T10:00:00Z'),
      row(3, '2026-11-03T10:00:00Z'),
      row(2, '2026-11-01T10:00:00Z'),
      row(4, '2026-11-02T10:00:00Z')
    ]
    expect(sortPreviews(list).map(r => r.id)).toEqual([3, 4, 2, 1])
  })

  it('不可变：不排序调用方数组；空/缺省入参安全', () => {
    const list = [row(1, '2026-11-01T10:00:00Z'), row(2, '2026-11-02T10:00:00Z')]
    sortPreviews(list)
    expect(list.map(r => r.id)).toEqual([1, 2])
    expect(sortPreviews(null)).toEqual([])
    expect(sortPreviews(undefined)).toEqual([])
  })

  it('时间串非法时按 0 处理（不抛错，退化为 id 倒序）', () => {
    const list = [row(1, 'not-a-date'), row(2, 'also-bad')]
    expect(sortPreviews(list).map(r => r.id)).toEqual([2, 1])
  })

  it('pickLatestTwo：默认最新两版；不足两张时给全部', () => {
    const list = [row(1, '2026-11-01T10:00:00Z'), row(3, '2026-11-03T10:00:00Z'), row(2, '2026-11-02T10:00:00Z')]
    expect(pickLatestTwo(list).map(r => r.id)).toEqual([3, 2])
    expect(pickLatestTwo([row(9, '2026-11-01T10:00:00Z')]).map(r => r.id)).toEqual([9])
    expect(pickLatestTwo([])).toEqual([])
  })
})

describe('clampSplitPct 卷帘比例边界', () => {
  it('正常数字原样返回', () => {
    expect(clampSplitPct(0)).toBe(0)
    expect(clampSplitPct(37)).toBe(37)
    expect(clampSplitPct(100)).toBe(100)
  })

  it('负数钳到 0，超界钳到 100', () => {
    expect(clampSplitPct(-1)).toBe(0)
    expect(clampSplitPct(-999)).toBe(0)
    expect(clampSplitPct(101)).toBe(100)
    expect(clampSplitPct(1e9)).toBe(100)
  })

  it('非数字回落中位 50（NaN/Infinity/undefined/null/对象）', () => {
    expect(clampSplitPct(NaN)).toBe(50)
    expect(clampSplitPct(Infinity)).toBe(50)
    expect(clampSplitPct(-Infinity)).toBe(50)
    expect(clampSplitPct(undefined)).toBe(50)
    expect(clampSplitPct(null)).toBe(50)
    expect(clampSplitPct({})).toBe(50)
    expect(clampSplitPct('abc')).toBe(50)
  })

  it('数字字符串（range input 的 value）按数字处理', () => {
    expect(clampSplitPct('0')).toBe(0)
    expect(clampSplitPct('25')).toBe(25)
    expect(clampSplitPct('150')).toBe(100)
    expect(clampSplitPct('-5')).toBe(0)
  })
})

describe('failingImageSrc 裂图 src 反解', () => {
  it('取 <img> 的 src 属性原值（浏览器补全的绝对 URL 之前的那份）', () => {
    const target = { getAttribute: (name: string) => (name === 'src' ? '/uploads/previews/1/p.png?sig=old' : null) }
    expect(failingImageSrc({ target } as unknown as Event)).toBe('/uploads/previews/1/p.png?sig=old')
  })

  it('无 target / 无 src 时给空串（调用方据此跳过换签）', () => {
    expect(failingImageSrc({} as Event)).toBe('')
    expect(failingImageSrc({ target: { getAttribute: () => null } } as unknown as Event)).toBe('')
  })
})
