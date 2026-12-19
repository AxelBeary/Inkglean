// REQ-045 · I21：买家单次日历提醒文件生成器回归
// 覆盖红线：① 时区缺失/非法拒生成且绝不静默推断设备时区；② 日期非法拒生成；③ 已取消订单拒生成；
// ④ 合法订单产出单笔全天事件（DATE 值、DTEND 为下一日历日、注明订单时区与改期提示、CRLF）；
// ⑤ RFC 5545 文本转义；⑥ 输出绝不包含私密查单 token 或联系方式。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { canGenerateBuyerIcs, buildBuyerOrderIcs, downloadBuyerOrderIcs } from '../buyerCalendarIcs'
import { orderCalendarDay } from '../orderCalendarDay'

const validInput = {
  orderNo: 'INK-20261224-001',
  orderTimezone: 'Asia/Shanghai',
  calendarDate: '2026-12-24',
  orderStatus: 'confirmed',
}

describe('canGenerateBuyerIcs / buildBuyerOrderIcs 的拒生成边界', () => {
  it('固定偏移不是命名时区，不能计算订单日或生成日历', () => {
    for (const orderTimezone of ['+08', '-04:00']) {
      expect(orderCalendarDay(validInput.calendarDate, orderTimezone)).toBeNull()
      expect(buildBuyerOrderIcs({ ...validInput, orderTimezone })).toEqual({ ok: false, reason: 'invalid_timezone' })
    }
  })

  it('时区缺失或空串拒生成（missing_timezone），不从设备时区推断', () => {
    expect(canGenerateBuyerIcs({ ...validInput, orderTimezone: undefined })).toBe(false)
    expect(canGenerateBuyerIcs({ ...validInput, orderTimezone: null })).toBe(false)
    expect(canGenerateBuyerIcs({ ...validInput, orderTimezone: '' })).toBe(false)
    expect(canGenerateBuyerIcs({ ...validInput, orderTimezone: '   ' })).toBe(false)
    expect(buildBuyerOrderIcs({ ...validInput, orderTimezone: undefined })).toEqual({ ok: false, reason: 'missing_timezone' })
  })

  it('非合法 IANA 时区拒生成（invalid_timezone）', () => {
    expect(canGenerateBuyerIcs({ ...validInput, orderTimezone: 'Mars/Olympus' })).toBe(false)
    expect(buildBuyerOrderIcs({ ...validInput, orderTimezone: 'GMT+8' })).toEqual({ ok: false, reason: 'invalid_timezone' })
  })

  it('交付日期缺失或非法拒生成（invalid_date）', () => {
    expect(canGenerateBuyerIcs({ ...validInput, calendarDate: undefined })).toBe(false)
    expect(canGenerateBuyerIcs({ ...validInput, calendarDate: '2026-02-30' })).toBe(false)
    expect(canGenerateBuyerIcs({ ...validInput, calendarDate: '2026/12/24' })).toBe(false)
    expect(buildBuyerOrderIcs({ ...validInput, calendarDate: '2026-13-01' })).toEqual({ ok: false, reason: 'invalid_date' })
  })

  it('已取消订单拒生成（cancelled_order）', () => {
    expect(canGenerateBuyerIcs({ ...validInput, orderStatus: 'cancelled' })).toBe(false)
    expect(buildBuyerOrderIcs({ ...validInput, orderStatus: 'cancelled' })).toEqual({ ok: false, reason: 'cancelled_order' })
  })

  it('未取消且未交付状态（wip/done）可提醒；已交付终态（delivered）拒生成', () => {
    expect(canGenerateBuyerIcs({ ...validInput, orderStatus: 'wip' })).toBe(true)
    expect(canGenerateBuyerIcs({ ...validInput, orderStatus: 'done' })).toBe(true)
    expect(canGenerateBuyerIcs({ ...validInput, orderStatus: 'delivered' })).toBe(false)
    expect(buildBuyerOrderIcs({ ...validInput, orderStatus: 'delivered' })).toEqual({ ok: false, reason: 'delivered_order' })
  })
})

describe('buildBuyerOrderIcs 的合法生成路径', () => {
  const result = buildBuyerOrderIcs(validInput)

  it('返回 ok 并产出单笔全天事件', () => {
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const lines = result.content.split('\r\n').filter((l) => l !== '')
    expect(lines[0]).toBe('BEGIN:VCALENDAR')
    expect(lines.at(-1)).toBe('END:VCALENDAR')
    expect(result.content).toContain('BEGIN:VEVENT')
    expect(result.content.match(/BEGIN:VEVENT/g)).toHaveLength(1)
    expect(result.content).toContain('DTSTART;VALUE=DATE:20261224')
    expect(result.content).toContain('DTEND;VALUE=DATE:20261225')
  })

  it('明确注明订单时区与改期提示', () => {
    const unfolded = result.ok ? result.content.replace(/\r\n /g, '') : ''
    expect(unfolded).toContain('Asia/Shanghai')
    expect(unfolded).toContain('订单时区')
    expect(unfolded).toContain('重新添加日历提醒')
  })

  it('行折叠遵守 RFC 5545 CRLF 且超长中文行按八位组折叠', () => {
    const longDesc = buildBuyerOrderIcs({
      ...validInput,
      orderNo: `INK-${'很长'.repeat(20)}`,
    })
    expect(longDesc.ok).toBe(true)
    if (!longDesc.ok) return
    for (const line of longDesc.content.split('\r\n')) {
      // 折叠后每物理行不超过 75 个八位组（TextEncoder 统一计权）
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
    }
    // 接续行以折叠空格开头
    const physical = longDesc.content.split('\r\n')
    const folded = physical.filter((l) => l.startsWith(' '))
    expect(folded.length).toBeGreaterThan(0)
  })

  it('SUMMARY/UID 中的特殊字符按 RFC 5545 转义', () => {
    const special = buildBuyerOrderIcs({
      ...validInput,
      orderNo: 'INK;逗号,反斜\\杠',
    })
    expect(special.ok).toBe(true)
    if (!special.ok) return
    expect(special.content).toContain('INK\\;逗号\\,反斜\\\\杠')
    expect(special.content).toContain('UID:INK\\;逗号\\,反斜\\\\杠-20261224@inkglean')
  })

  it('绝不包含私密查单 token 或联系方式', () => {
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const lowered = result.content.toLowerCase()
    for (const leak of ['token', 'contact', 'email', '@qq.com', '@gmail', 'phone']) {
      // UID 域名后缀 @inkglean 是产品署名，不属于联系方式
      const body = lowered.replace('uid:ink-20261224-001-20261224@inkglean', '')
      expect(body).not.toContain(leak)
    }
  })
  it('已交付终态（delivered）同样拒生成（P2-1 工具层兜底）', () => {
    const deliveredInput = { orderNo: 'INK-20261224-002', orderTimezone: 'Asia/Tokyo', calendarDate: '2026-12-24', orderStatus: 'delivered' }
    expect(canGenerateBuyerIcs(deliveredInput)).toBe(false)
    expect(buildBuyerOrderIcs(deliveredInput)).toEqual({ ok: false, reason: 'delivered_order' })
  })
})

describe('downloadBuyerOrderIcs 的浏览器下载链路', () => {
  const createObjectURL = vi.fn((_obj: Blob | MediaSource) => 'blob:mock-ics')
  const revokeObjectURL = vi.fn((_url: string) => {})
  let clickSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    createObjectURL.mockReset().mockImplementation(() => 'blob:mock-ics')
    revokeObjectURL.mockReset()
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true })
    clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    delete (URL as unknown as { createObjectURL?: unknown }).createObjectURL
    delete (URL as unknown as { revokeObjectURL?: unknown }).revokeObjectURL
  })

  it('blob → a.click → 延迟注销，文件名含订单号', async () => {
    downloadBuyerOrderIcs('BEGIN:VCALENDAR\r\n', 'INK-1')
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    const blob = createObjectURL.mock.calls[0]![0] as Blob
    expect(blob.type).toBe('text/calendar;charset=utf-8')
    const anchor = clickSpy.mock.contexts[0] as HTMLAnchorElement
    expect(anchor?.download).toBe('inkglean-order-INK-1.ics')
    expect(revokeObjectURL).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-ics')
  })
})
