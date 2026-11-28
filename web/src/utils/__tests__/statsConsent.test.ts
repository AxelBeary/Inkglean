// 统计同意（2026-11-29 合规整改 / 裁决书冲突 8）回归：
//   1. 默认关：没有任何存储标记 = 不同意（不因缺键而默认放行）
//   2. 页脚开关写 allow/deny，可来回切换
//   3. 未同意时 trackEvent 不入队、不发 /api/events，且**不碰 anon-token**（上传/下单复用同一凭证）
//   4. 撤销同意即清空未发队列（关闭即停发）
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  isStatsAllowed, getStatsConsent, setStatsConsent, STATS_CONSENT_KEY, STATS_CONSENT_EVENT
} from '../statsConsent'

const fetchMock = vi.fn(() => Promise.resolve(new Response('{}', { status: 200 })))

import { trackEvent, flushNow } from '../track'

beforeEach(() => {
  localStorage.clear()
  fetchMock.mockClear()
  globalThis.fetch = fetchMock as unknown as typeof fetch
})
afterEach(() => {
  localStorage.clear()
})

describe('statsConsent 默认关与写入', () => {
  it('无存储标记 → 默认不同意（deny），不是「默认允许」', () => {
    expect(isStatsAllowed()).toBe(false)
    expect(getStatsConsent()).toBe('deny')
  })

  it('setStatsConsent(true/false) 写 allow/deny，并广播变化事件', () => {
    const events: boolean[] = []
    const onChange = (e: Event) => events.push((e as CustomEvent<{ allowed: boolean }>).detail.allowed)
    window.addEventListener(STATS_CONSENT_EVENT, onChange)

    setStatsConsent(true)
    expect(localStorage.getItem(STATS_CONSENT_KEY)).toBe('allow')
    expect(isStatsAllowed()).toBe(true)

    setStatsConsent(false)
    expect(localStorage.getItem(STATS_CONSENT_KEY)).toBe('deny')
    expect(isStatsAllowed()).toBe(false)

    window.removeEventListener(STATS_CONSENT_EVENT, onChange)
    expect(events).toEqual([true, false])
  })

  it('存储里是脏值（非 allow/deny）一律按不同意处理', () => {
    localStorage.setItem(STATS_CONSENT_KEY, 'yes-please')
    expect(isStatsAllowed()).toBe(false)
  })
})

describe('trackEvent 受统计同意门禁（只 gate /api/events）', () => {
  it('未同意：trackEvent 不入队、flushNow 不发请求，也不签发 anon-token', async () => {
    trackEvent('page_view', { path: '/' })
    flushNow()
    await Promise.resolve()
    expect(fetchMock).not.toHaveBeenCalled()
    // 匿名凭证是上传/下单必需的独立链路，统计同意为关时也不应被签发
    expect(localStorage.getItem('huiyue_anon_token')).toBeNull()
  })

  it('撤销同意：未发队列被清空，此后不再发送', async () => {
    setStatsConsent(true)
    trackEvent('page_view', { path: '/a' })
    // 关闭开关 → 监听器清空队列
    setStatsConsent(false)
    flushNow()
    await Promise.resolve()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
