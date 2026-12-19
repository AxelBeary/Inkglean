// REQ-045 I04：useWorkbenchMode 单测
// 覆盖：默认模式、切换、刷新持久化恢复、非法值回落、不触碰既有偏好/登录存储。
// 模块级单例 ref → 「刷新恢复」用例用 vi.resetModules + 动态 import 模拟冷启动重载。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

type Composable = {
  mode: { value: 'standard' | 'full' }
  isStandardMode: { value: boolean }
  setMode: (next: 'standard' | 'full') => void
  toggleMode: () => void
}

async function loadComposable(): Promise<
  Composable & { WORKBENCH_MODE_KEY: string; STANDARD_MODE_MENU_KEEP: readonly string[] }
> {
  const mod = await import('../useWorkbenchMode')
  const state = mod.useWorkbenchMode()
  return {
    ...state,
    WORKBENCH_MODE_KEY: mod.WORKBENCH_MODE_KEY,
    STANDARD_MODE_MENU_KEEP: mod.STANDARD_MODE_MENU_KEEP
  }
}

beforeEach(() => {
  localStorage.clear()
  vi.resetModules()
})

afterEach(() => {
  localStorage.clear()
})

describe('useWorkbenchMode 默认与切换', () => {
  it('无存储记录时默认完整模式（与既有 ArtistLayout 测试口径一致）', async () => {
    const wb = await loadComposable()
    expect(wb.mode.value).toBe('full')
    expect(wb.isStandardMode.value).toBe(false)
    expect(wb.WORKBENCH_MODE_KEY).toBe('inkglean_workbench_mode')
  })

  it('toggleMode 切到标准模式并持久化；再切回完整模式', async () => {
    const wb = await loadComposable()
    wb.toggleMode()
    expect(wb.mode.value).toBe('standard')
    expect(wb.isStandardMode.value).toBe(true)
    expect(localStorage.getItem(wb.WORKBENCH_MODE_KEY)).toBe('standard')

    wb.toggleMode()
    expect(wb.mode.value).toBe('full')
    expect(localStorage.getItem(wb.WORKBENCH_MODE_KEY)).toBe('full')
  })

  it('setMode 直设模式并持久化', async () => {
    const wb = await loadComposable()
    wb.setMode('standard')
    expect(wb.mode.value).toBe('standard')
    expect(localStorage.getItem(wb.WORKBENCH_MODE_KEY)).toBe('standard')
  })

  it('非法值被忽略（防手改 localStorage 注入脏态）', async () => {
    const wb = await loadComposable()
    wb.setMode('standard')
    // 刻意注入越界值验证运行时守卫（编译期类型经 unknown 收窄绕过，运行时不合法）
    const bad = 'super' as unknown as 'standard' | 'full'
    wb.setMode(bad)
    expect(wb.mode.value).toBe('standard')
    expect(localStorage.getItem(wb.WORKBENCH_MODE_KEY)).toBe('standard')
  })

  it('同会话多处调用共享同一份响应式状态', async () => {
    const a = await loadComposable()
    const b = await loadComposable()
    a.setMode('standard')
    expect(b.mode.value).toBe('standard')
  })
})

describe('useWorkbenchMode 刷新持久化恢复', () => {
  it('标准模式刷新后稳定恢复（resetModules 模拟冷启动重载）', async () => {
    const first = await loadComposable()
    first.setMode('standard')
    // 冷启动：模块重新加载，初始值应从 localStorage 读回
    vi.resetModules()
    const second = await loadComposable()
    expect(second.mode.value).toBe('standard')
    expect(second.isStandardMode.value).toBe(true)
  })

  it('localStorage 被写入脏值时回落完整模式', async () => {
    localStorage.setItem('inkglean_workbench_mode', 'weird-value')
    const wb = await loadComposable()
    expect(wb.mode.value).toBe('full')
  })
})

describe('useWorkbenchMode 不触碰既有偏好/登录存储', () => {
  it('切换模式只写自己的键：dashboardPrefs 快照、登录令牌、列表筛选记忆均原样', async () => {
    localStorage.setItem('artist_token', 'keep-me')
    localStorage.setItem('orderlist_filter_memory:1', '{"status":"pending"}')
    localStorage.setItem('queue_view_mode:1', 'timeline')
    localStorage.setItem('inkglean_announcement_read_at', '2026-01-01 00:00:00')
    const before = {
      artist_token: localStorage.getItem('artist_token'),
      filter: localStorage.getItem('orderlist_filter_memory:1'),
      queue: localStorage.getItem('queue_view_mode:1'),
      readAt: localStorage.getItem('inkglean_announcement_read_at')
    }

    const wb = await loadComposable()
    wb.toggleMode()
    wb.toggleMode()

    expect(localStorage.getItem('artist_token')).toBe(before.artist_token)
    expect(localStorage.getItem('orderlist_filter_memory:1')).toBe(before.filter)
    expect(localStorage.getItem('queue_view_mode:1')).toBe(before.queue)
    expect(localStorage.getItem('inkglean_announcement_read_at')).toBe(before.readAt)
    // 本 composable 全程只动过自己那一个键
    expect(wb.STANDARD_MODE_MENU_KEEP).toContain('/dashboard')
    expect(wb.STANDARD_MODE_MENU_KEEP).toContain('/orders')
    expect(wb.STANDARD_MODE_MENU_KEEP).toContain('/queue')
    expect(wb.STANDARD_MODE_MENU_KEEP).toContain('/tools')
  })
})
