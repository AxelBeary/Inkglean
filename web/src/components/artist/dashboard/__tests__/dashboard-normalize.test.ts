// 仪表盘纯逻辑函数示范测试（v0.18 第三批技术债：前端测试基建）
// 覆盖纯逻辑（tagKey / normalizeActivity / relativeTime），不测 DOM 渲染
import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  tagKey, KNOWN_TAG_KEYS,
  normalizeActivity, relativeTime
} from '../../../../utils/dashboard-normalize'
import en from '../../../../locales/en'
import zhCN from '../../../../locales/zh-CN'

afterEach(() => { vi.useRealTimers() })

// ─── 合并待办列表 ───

describe('tagKey', () => {
  it('后端中文标签映射为英文 i18n 键', () => {
    expect(tagKey('逾期')).toBe('overdue')
    expect(tagKey('截稿')).toBe('dueToday')
    expect(tagKey('新单')).toBe('pending')
    expect(tagKey('修改')).toBe('revision')
    // 后端对 status=done 打「待交付」（不算终态），漏映射会让界面直出 dashboard.tag_待交付
    expect(tagKey('待交付')).toBe('done')
    expect(tagKey('进行中')).toBe('inProgress')
  })

  it('英文键直接透传，空值兜底 inProgress', () => {
    expect(tagKey('overdue')).toBe('overdue')
    expect(tagKey(null)).toBe('inProgress')
    expect(tagKey('')).toBe('inProgress')
  })
})

// ─── 最近活动流 ───

describe('normalizeActivity', () => {
  it('对齐后端实际返回（content 字段）', () => {
    const raw = {
      items: [
        { id: 1, orderId: 10, orderNo: 'A-001', content: '状态变更为 线稿确认', createdAt: '2026-08-01 10:30:00' }
      ]
    }
    const items = normalizeActivity(raw)
    expect(items[0].description).toBe('状态变更为 线稿确认')
    expect(items[0].orderId).toBe(10)
    expect(items[0].orderNo).toBe('A-001')
  })

  it('超过 10 条截断（C54）', () => {
    const raw = { items: Array.from({ length: 15 }, (_, i) => ({ id: i, content: `e${i}` })) }
    expect(normalizeActivity(raw)).toHaveLength(10)
  })
})

// ─── 相对时间 ───

describe('relativeTime', () => {
  // 惰性求值：timeJustNow 无 params，模板字符串不能提前展开
  const t = (key: string, params?: Record<string, number>) => {
    const map: Record<string, () => string> = {
      'dashboard.timeJustNow': () => '刚刚',
      'dashboard.timeMinutesAgo': () => `${params!.n} 分钟前`,
      'dashboard.timeHoursAgo': () => `${params!.n} 小时前`,
      'dashboard.timeDaysAgo': () => `${params!.n} 天前`
    }
    const fn = map[key]
    return fn ? fn() : key
  }

  it('各时间档位格式化', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-01T12:00:00'))
    expect(relativeTime('2026-08-01T11:59:30', t, 'zh-CN')).toBe('刚刚')
    expect(relativeTime('2026-08-01T11:30:00', t, 'zh-CN')).toBe('30 分钟前')
    expect(relativeTime('2026-08-01T09:00:00', t, 'zh-CN')).toBe('3 小时前')
    expect(relativeTime('2026-07-30T12:00:00', t, 'zh-CN')).toBe('2 天前')
  })

  it('空值返回空串，超 30 天显示日期', () => {
    expect(relativeTime(null as unknown as string, t, 'zh-CN')).toBe('')
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-01T12:00:00'))
    const result = relativeTime('2026-05-01T12:00:00', t, 'zh-CN')
    expect(result).not.toContain('天前') // 超 30 天走日期格式
    expect(result).toBeTruthy()
  })
})

describe('标签词条完整性（PR146 审计 V13）', () => {
  it('每个已知标签键在中英 locale 都有 dashboard.tag_* 词条（漏词条会让界面直出裸键）', () => {
    const enDash = (en as unknown as { dashboard: Record<string, unknown> }).dashboard
    const zhDash = (zhCN as unknown as { dashboard: Record<string, unknown> }).dashboard
    for (const k of KNOWN_TAG_KEYS) {
      expect(typeof enDash[`tag_${k}`], `en dashboard.tag_${k}`).toBe('string')
      expect(typeof zhDash[`tag_${k}`], `zh-CN dashboard.tag_${k}`).toBe('string')
    }
  })
})
