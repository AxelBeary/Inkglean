import { describe, it, expect } from 'vitest'
import { buildBuyerOrderIcs } from '../buyerCalendarIcs'
import { formatBeijingTime } from '../trackLinkHelper'
import { rememberWorkbenchRoute, lastWorkbenchRoute } from '../workbenchContext'

describe('Audit P1 Hotfix Web 回归（2026-12-23）', () => {
  it('买家 .ics 改期后沿用同一 UID 避免日历重复事件，且 DTSTAMP 为合法 UTC 时间', () => {
    const first = buildBuyerOrderIcs({
      orderNo: 'ORD-2026-001',
      orderTimezone: 'Asia/Shanghai',
      calendarDate: '2026-12-25',
      orderStatus: 'wip',
      locale: 'zh-CN'
    })
    const rescheduled = buildBuyerOrderIcs({
      orderNo: 'ORD-2026-001',
      orderTimezone: 'Asia/Shanghai',
      calendarDate: '2026-12-30',
      orderStatus: 'wip',
      locale: 'zh-CN'
    })
    expect(first.ok && rescheduled.ok).toBe(true)
    if (!first.ok || !rescheduled.ok) return
    expect(first.content).toContain('UID:ORD-2026-001@inkglean')
    expect(rescheduled.content).toContain('UID:ORD-2026-001@inkglean')
    expect(first.content).toMatch(/DTSTAMP:\d{8}T\d{6}Z/)
  })

  it('formatBeijingTime 保留显式 +08:00 时区偏移，不重复加 8 小时', () => {
    const out = formatBeijingTime('2026-08-20T12:00:00+08:00')
    expect(out).toContain('12:00')
    expect(out).not.toContain('20:00')
  })

  it('workbenchContext 白名单覆盖 6 个高频画师管理路由，不再回落 /dashboard', () => {
    const routes = ['/tiers', '/artworks', '/slots', '/guestbook', '/stats', '/account']
    for (const r of routes) {
      rememberWorkbenchRoute(r, 42)
      expect(lastWorkbenchRoute(42)).toBe(r)
    }
  })
})
