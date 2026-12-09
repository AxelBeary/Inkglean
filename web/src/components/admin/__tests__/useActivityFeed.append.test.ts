// issue #145 条目 1：事件流水「加载更早」追加的旧行不得被 5s 轮询整屏覆盖
// 覆盖：轮询 replace 按 id 合并保留旧行、游标停在翻页断点、换筛选清空旧行；mergeFeedRows 纯函数去重
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { useActivityFeed, mergeFeedRows } from '../useActivityFeed'

const hoisted = vi.hoisted(() => ({ getActivityEvents: vi.fn() }))

vi.mock('../../../api/index.js', () => ({
  activityApi: {
    getActivityEvents: hoisted.getActivityEvents,
    getActivityFilters: vi.fn()
  }
}))

function row(id: number, action = 'login_success') {
  return {
    id,
    at: Date.parse('2026-12-01T00:00:00.000Z'),
    actorKind: 'admin' as const,
    actorId: 1,
    ip: '203.0.113.10',
    action,
    targetType: 'artist',
    targetId: 1,
    outcome: 'ok' as const,
    meta: {}
  }
}

function mountFeed() {
  let api: ReturnType<typeof useActivityFeed> | null = null
  const Host = defineComponent({
    setup() {
      api = useActivityFeed({ pollMs: 5000 })
      return () => h('div')
    }
  })
  mount(Host)
  return api!
}

describe('useActivityFeed：加载更早 vs 轮询（#145 条目 1）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    hoisted.getActivityEvents.mockReset()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('轮询 replace 保留已追加的旧行，并让游标停在「加载更早」断点', async () => {
    hoisted.getActivityEvents.mockResolvedValueOnce({ rows: [row(100)], nextBeforeId: 100, hasMore: true })
    const api = mountFeed()
    await flushPromises()
    expect(api.rows.value.map((r) => r.id)).toEqual([100])

    hoisted.getActivityEvents.mockResolvedValueOnce({ rows: [row(50)], nextBeforeId: 50, hasMore: true })
    await api.loadMore()
    expect(api.rows.value.map((r) => r.id)).toEqual([100, 50])

    // 一次轮询：服务端返回最新页（新事件 101）——已追加的旧行不得消失
    hoisted.getActivityEvents.mockResolvedValueOnce({ rows: [row(101)], nextBeforeId: 101, hasMore: true })
    await vi.advanceTimersByTimeAsync(5000)
    await flushPromises()

    expect(api.rows.value.map((r) => r.id)).toEqual([101, 100, 50])
    // 游标仍在翻页断点 50（被轮询重置到 101 的话，再点按钮会从最新页重新开始）
    expect(api.nextBeforeId.value).toBe(50)

    hoisted.getActivityEvents.mockResolvedValueOnce({ rows: [row(20)], nextBeforeId: 20, hasMore: false })
    await api.loadMore()
    expect(hoisted.getActivityEvents).toHaveBeenLastCalledWith(expect.objectContaining({ beforeId: 50 }))
    expect(api.rows.value.map((r) => r.id)).toEqual([101, 100, 50, 20])
  })

  it('切换筛选 = 全新时间轴：旧行清空、游标重置', async () => {
    hoisted.getActivityEvents.mockResolvedValueOnce({ rows: [row(100)], nextBeforeId: 100, hasMore: true })
    const api = mountFeed()
    await flushPromises()
    hoisted.getActivityEvents.mockResolvedValueOnce({ rows: [row(50)], nextBeforeId: 50, hasMore: true })
    await api.loadMore()
    expect(api.rows.value).toHaveLength(2)

    hoisted.getActivityEvents.mockResolvedValueOnce({ rows: [row(300, 'artist_ban')], nextBeforeId: null, hasMore: false })
    await api.applyFilters({ action: 'artist_ban' })
    expect(api.rows.value.map((r) => r.id)).toEqual([300])
    expect(api.nextBeforeId.value).toBeNull()
  })

  it('mergeFeedRows 纯函数：同 id 保留最新一页的版本，旧行不重复', () => {
    const merged = mergeFeedRows([row(3), row(2)], [row(2, 'old'), row(1)])
    expect(merged.map((r) => r.id)).toEqual([3, 2, 1])
    expect(merged[1].action).toBe('login_success')
  })
})
