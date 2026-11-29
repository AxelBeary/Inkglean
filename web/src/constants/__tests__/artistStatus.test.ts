// 状态标签单一事实源（B2 / t-mwzxgnvm-o3sbix）
//
// 为什么要有这张表：三份 AI 原型的暗色模式全是空的，人眼看不出来。
// 这里锁的是「枚举 + 文案 key」这一半；CSS token 的另一半在
// web/scripts/__tests__/portal-tokens.test.ts（那边走 node 环境读盘）。
import { describe, it, expect } from 'vitest'
import {
  ARTIST_STATUSES,
  ARTIST_STATUS_META,
  artistStatusMeta,
  isArtistStatus
} from '../artistStatus'
import zhCN from '../../locales/zh-CN'
import en from '../../locales/en'

describe('状态标签单一事实源（artistStatus.ts）', () => {
  it('枚举就是这四个，且叫 break 不叫 rest', () => {
    expect([...ARTIST_STATUSES]).toEqual(['open', 'full', 'break', 'hidden'])
    expect(ARTIST_STATUSES as readonly string[]).not.toContain('rest')
    expect(Object.keys(ARTIST_STATUS_META).sort()).toEqual(['break', 'full', 'hidden', 'open'])
  })

  it('文案 key 在中英词条里都真的存在（复用既有 common.status.*，不新造文案）', () => {
    const resolve = (obj: unknown, key: string): unknown =>
      key.split('.').reduce<unknown>((acc, p) => (acc ? (acc as Record<string, unknown>)[p] : undefined), obj)
    for (const status of ARTIST_STATUSES) {
      const meta = ARTIST_STATUS_META[status]
      expect(meta.labelKey).toBe('common.status.' + status)
      expect(meta.shortLabelKey).toBe('common.statusShort.' + status)
      expect(resolve(zhCN, meta.labelKey), 'zh 缺 ' + meta.labelKey).toBeTruthy()
      expect(resolve(en, meta.labelKey), 'en 缺 ' + meta.labelKey).toBeTruthy()
      expect(resolve(zhCN, meta.shortLabelKey), 'zh 缺 ' + meta.shortLabelKey).toBeTruthy()
      expect(resolve(en, meta.shortLabelKey), 'en 缺 ' + meta.shortLabelKey).toBeTruthy()
    }
  })

  it('四个状态的 dotVar 互不相同（防复制粘贴漏改）', () => {
    const vars = ARTIST_STATUSES.map((s) => ARTIST_STATUS_META[s].dotVar)
    expect(new Set(vars).size).toBe(4)
    for (const status of ARTIST_STATUSES) expect(ARTIST_STATUS_META[status].dotVar).toBe('--st-' + status)
  })

  it('未知/脏数据回落 hidden，不把脏值画成「可约稿」', () => {
    expect(artistStatusMeta('rest').labelKey).toBe('common.status.hidden')
    expect(artistStatusMeta(undefined).labelKey).toBe('common.status.hidden')
    expect(artistStatusMeta(null).dotVar).toBe('--st-hidden')
    expect(isArtistStatus('open')).toBe(true)
    expect(isArtistStatus('rest')).toBe(false)
    expect(isArtistStatus(0)).toBe(false)
  })
})
