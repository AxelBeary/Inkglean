// I11：useDashboardPrefs 轻量内存撤销栈（Undo）单测
// 覆盖：重排 → 撤销恢复原序、切宽/隐藏 → 撤销恢复、多步连续撤销、空栈 canUndo=false 且不发请求、
//       saving 在途守卫（并发保护不越界）、撤销栈上限 15、undo PUT 失败快照回栈可重试、
//       恢复默认可撤销、撤销后旧 GET 不覆盖（#188-8 世代守卫同口径）。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { DashboardPrefs } from '../../api/types'
import {
  DASHBOARD_MODULE_IDS,
  DASHBOARD_PREFS_UNDO_LIMIT,
  PAGE_MAX_DEFAULT,
  clonePrefs,
  reorderModules,
  toggleModuleHidden,
  useDashboardPrefs
} from '../dashboard-prefs'

const h = vi.hoisted(() => ({
  getDashboardPrefs: vi.fn(),
  putDashboardPrefs: vi.fn(),
  msgError: vi.fn()
}))

vi.mock('../../api/index.js', () => ({
  artistApi: {
    getDashboardPrefs: (...args: unknown[]) => h.getDashboardPrefs(...args),
    putDashboardPrefs: (...args: unknown[]) => h.putDashboardPrefs(...args)
  }
}))
vi.mock('element-plus', () => ({ ElMessage: { error: h.msgError } }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

function fixture(over: Partial<DashboardPrefs> = {}): DashboardPrefs {
  return {
    v: 1,
    order: [...DASHBOARD_MODULE_IDS],
    hidden: [],
    width: {
      greet: 'full', stats: 'full', schedule: 'full',
      todo: 'half', guestbook: 'half', activity: 'half',
      announcement: 'half', onboarding: 'half', quick: 'half'
    },
    density: { todo: 0, guestbook: 0, activity: 0 },
    scheduleStyle: 'bars',
    greetStyle: 'plain',
    pageAlign: 'center',
    pageMax: PAGE_MAX_DEFAULT,
    ...over
  }
}

beforeEach(() => {
  h.getDashboardPrefs.mockReset()
  h.putDashboardPrefs.mockReset()
  h.msgError.mockReset()
  // 服务端回声口径：PUT 全量对象 → 返回同一份归一化值
  h.putDashboardPrefs.mockImplementation((p: DashboardPrefs) => Promise.resolve(clonePrefs(p)))
})

describe('I11 撤销栈：基础恢复', () => {
  it('重排 → 撤销恢复原序（撤销同样走 PUT 全量对象）', async () => {
    h.getDashboardPrefs.mockResolvedValueOnce(fixture())
    const ctrl = useDashboardPrefs()
    await ctrl.load()
    expect(ctrl.canUndo.value).toBe(false)

    const ok = await ctrl.mutate(d => { d.order = reorderModules(d.order, 'todo', 'greet', true) })
    expect(ok).toBe(true)
    expect(ctrl.prefs.value?.order[0]).toBe('todo')
    expect(ctrl.canUndo.value).toBe(true)

    expect(await ctrl.undo()).toBe(true)
    expect(ctrl.prefs.value?.order).toEqual([...DASHBOARD_MODULE_IDS])
    // 第二次 PUT 的载荷 = 恢复原序的完整 prefs（与 mutate 同一全量口径）
    expect(h.putDashboardPrefs).toHaveBeenCalledTimes(2)
    expect(h.putDashboardPrefs.mock.calls[1][0].order).toEqual([...DASHBOARD_MODULE_IDS])
    expect(ctrl.canUndo.value).toBe(false)
  })

  it('切宽 → 撤销恢复原宽度；隐藏 → 撤销恢复原显隐', async () => {
    h.getDashboardPrefs.mockResolvedValueOnce(fixture())
    const ctrl = useDashboardPrefs()
    await ctrl.load()

    await ctrl.mutate(d => { d.width = { ...d.width, todo: 'full' } })
    expect(ctrl.prefs.value?.width.todo).toBe('full')
    await ctrl.undo()
    expect(ctrl.prefs.value?.width.todo).toBe('half')

    await ctrl.mutate(d => { d.hidden = toggleModuleHidden(d.hidden, 'guestbook') })
    expect(ctrl.prefs.value?.hidden).toContain('guestbook')
    await ctrl.undo()
    expect(ctrl.prefs.value?.hidden).toEqual([])
    expect(ctrl.canUndo.value).toBe(false)
  })

  it('多步连续撤销：依次回到每一步之前的状态', async () => {
    h.getDashboardPrefs.mockResolvedValueOnce(fixture())
    const ctrl = useDashboardPrefs()
    await ctrl.load()

    await ctrl.mutate(d => { d.order = reorderModules(d.order, 'plaque', 'quick', false) })
    await ctrl.mutate(d => { d.width = { ...d.width, stats: 'half' } })
    await ctrl.mutate(d => { d.hidden = toggleModuleHidden(d.hidden, 'activity') })
    expect(ctrl.prefs.value?.hidden).toEqual(['activity'])

    // 撤销第三步：activity 回到可见，宽度改动仍在
    await ctrl.undo()
    expect(ctrl.prefs.value?.hidden).toEqual([])
    expect(ctrl.prefs.value?.width.stats).toBe('half')

    // 撤销第二步：stats 宽度回到 full，顺序改动仍在（plaque 仍在 quick 之后）
    await ctrl.undo()
    expect(ctrl.prefs.value?.width.stats).toBe('full')
    expect(ctrl.prefs.value?.order.indexOf('plaque')).toBe(
      (ctrl.prefs.value?.order.indexOf('quick') ?? -2) + 1
    )

    // 撤销第一步：顺序复原，栈空
    await ctrl.undo()
    expect(ctrl.prefs.value?.order).toEqual([...DASHBOARD_MODULE_IDS])
    expect(ctrl.canUndo.value).toBe(false)
  })

  it('恢复默认成功后可撤销回旧布局', async () => {
    h.getDashboardPrefs.mockResolvedValueOnce(fixture({ hidden: ['todo'], pageMax: 1500 }))
    const ctrl = useDashboardPrefs()
    await ctrl.load()

    h.putDashboardPrefs.mockResolvedValueOnce(fixture())
    h.getDashboardPrefs.mockResolvedValueOnce(fixture())
    expect(await ctrl.resetDefaults()).toBe(true)
    expect(ctrl.prefs.value?.hidden).toEqual([])
    expect(ctrl.prefs.value?.pageMax).toBe(PAGE_MAX_DEFAULT)
    expect(ctrl.canUndo.value).toBe(true)

    expect(await ctrl.undo()).toBe(true)
    expect(ctrl.prefs.value?.hidden).toEqual(['todo'])
    expect(ctrl.prefs.value?.pageMax).toBe(1500)
  })
})

describe('I11 撤销栈：边界与并发保护', () => {
  it('空栈：canUndo=false，undo 不发请求直接失败', async () => {
    h.getDashboardPrefs.mockResolvedValueOnce(fixture())
    const ctrl = useDashboardPrefs()
    await ctrl.load()

    expect(ctrl.canUndo.value).toBe(false)
    expect(await ctrl.undo()).toBe(false)
    expect(h.putDashboardPrefs).not.toHaveBeenCalled()
  })

  it('saving=true 在途 PUT 期间：undo 被在途守卫拒绝，不产生并发 PUT', async () => {
    h.getDashboardPrefs.mockResolvedValueOnce(fixture())
    const ctrl = useDashboardPrefs()
    await ctrl.load()
    await ctrl.mutate(d => { d.pageMax = 1600 })
    expect(ctrl.canUndo.value).toBe(true)

    // 第二次 mutate 挂起（在途 PUT 期间触发 undo）
    let resolvePut!: (v: DashboardPrefs) => void
    h.putDashboardPrefs.mockImplementationOnce(() => new Promise<DashboardPrefs>(r => { resolvePut = r }))
    const mutatePromise = ctrl.mutate(d => { d.pageMax = 1500 })
    expect(ctrl.saving.value).toBe(true)

    expect(await ctrl.undo()).toBe(false)
    expect(h.putDashboardPrefs).toHaveBeenCalledTimes(2) // 只有两次 mutate 的 PUT，没有第三次

    resolvePut(clonePrefs(fixture({ pageMax: 1500 })))
    expect(await mutatePromise).toBe(true)
    expect(ctrl.saving.value).toBe(false)

    // 在途结束后撤销恢复正常工作：回到 1600（mutate 前的已确认状态）
    expect(await ctrl.undo()).toBe(true)
    expect(ctrl.prefs.value?.pageMax).toBe(1600)
  })

  it('undo 的 PUT 失败：快照回栈顶可重试，本地状态不动 + ElMessage 报错', async () => {
    h.getDashboardPrefs.mockResolvedValueOnce(fixture())
    const ctrl = useDashboardPrefs()
    await ctrl.load()
    await ctrl.mutate(d => { d.pageMax = 1600 })

    h.putDashboardPrefs.mockRejectedValueOnce(new Error('boom'))
    expect(await ctrl.undo()).toBe(false)
    expect(ctrl.prefs.value?.pageMax).toBe(1600)
    expect(ctrl.canUndo.value).toBe(true)
    expect(h.msgError).toHaveBeenCalledWith('dashboardPrefs.saveFailed')

    // 重试成功：恢复原默认宽度，栈清空
    expect(await ctrl.undo()).toBe(true)
    expect(ctrl.prefs.value?.pageMax).toBe(PAGE_MAX_DEFAULT)
    expect(ctrl.canUndo.value).toBe(false)
  })

  it(`撤销栈上限 ${DASHBOARD_PREFS_UNDO_LIMIT} 步：最旧快照被挤出，仍可连撤到底`, async () => {
    h.getDashboardPrefs.mockResolvedValueOnce(fixture())
    const ctrl = useDashboardPrefs()
    await ctrl.load()
    for (let i = 1; i <= DASHBOARD_PREFS_UNDO_LIMIT + 1; i++) {
      const ok = await ctrl.mutate(d => { d.pageMax = 1000 + i * 20 })
      expect(ok).toBe(true)
    }
    expect(ctrl.prefs.value?.pageMax).toBe(1000 + (DASHBOARD_PREFS_UNDO_LIMIT + 1) * 20)

    // 最初一份（默认 1350）被挤出，栈内恰好剩上限份
    for (let i = 0; i < DASHBOARD_PREFS_UNDO_LIMIT; i++) {
      expect(await ctrl.undo()).toBe(true)
    }
    // 回到第一次 mutate 之前的状态（1020），而非被挤出的原始默认值
    expect(ctrl.prefs.value?.pageMax).toBe(1020)
    expect(ctrl.canUndo.value).toBe(false)
    expect(await ctrl.undo()).toBe(false)
  })

  it('撤销后旧 GET 不得覆盖刚回写的状态（#188-8 世代守卫同口径）', async () => {
    h.getDashboardPrefs.mockResolvedValueOnce(fixture({ pageMax: 1350 }))
    const ctrl = useDashboardPrefs()
    await ctrl.load()
    await ctrl.mutate(d => { d.pageMax = 1600 })

    // 撤销前抽屉重开触发一次挂起的旧 GET
    let resolveOld!: (v: DashboardPrefs) => void
    h.getDashboardPrefs.mockImplementationOnce(() => new Promise<DashboardPrefs>(r => { resolveOld = r }))
    void ctrl.load()

    expect(await ctrl.undo()).toBe(true)
    expect(ctrl.prefs.value?.pageMax).toBe(1350)

    // 旧 GET 后到（携带 1600）：不得覆盖撤销后的 1350
    resolveOld(fixture({ pageMax: 1600 }))
    await Promise.resolve()
    await Promise.resolve()
    expect(ctrl.prefs.value?.pageMax).toBe(1350)
  })
})
