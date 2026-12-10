// #188-8：useDashboardPrefs.load 的在途守卫（回归）
// 缺陷形态：抽屉重开触发的 GET 在 PUT 之后返回 → prefs 被旧值覆盖，用户刚改的宽度「自己消失」。
// 修复后：PUT 成功刷新世代，之前发出的 GET 一律作废；load 之间也按序号取最新。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { DashboardPrefs } from '../../api/types'
import { DASHBOARD_MODULE_IDS, PAGE_MAX_DEFAULT, useDashboardPrefs } from '../dashboard-prefs'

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
})

describe('#188-8 dashboard-prefs load 在途守卫', () => {
  it('在途 load 的旧响应不得覆盖刚成功的 mutate 结果', async () => {
    const ctrl = useDashboardPrefs()
    h.getDashboardPrefs.mockResolvedValueOnce(fixture({ pageMax: 1350 }))
    await ctrl.load()
    expect(ctrl.prefs.value?.pageMax).toBe(1350)

    // 第二次 GET 挂起（抽屉重开触发的 load），此时用户改宽度并 PUT
    let resolveOld!: (v: DashboardPrefs) => void
    h.getDashboardPrefs.mockImplementationOnce(() => new Promise(r => { resolveOld = r }))
    void ctrl.load()

    h.putDashboardPrefs.mockResolvedValueOnce(fixture({ pageMax: 1600 }))
    const ok = await ctrl.mutate(d => { d.pageMax = 1600 })
    expect(ok).toBe(true)
    expect(ctrl.prefs.value?.pageMax).toBe(1600)

    // 旧 GET 后到：不得把 1600 覆盖回 1350（缺陷形态）
    resolveOld(fixture({ pageMax: 1350 }))
    await Promise.resolve()
    await Promise.resolve()
    expect(ctrl.prefs.value?.pageMax).toBe(1600)
  })

  it('复位默认后紧接着的 load 不被 saving 挡掉（PUT 后立刻 load 是既有路径）', async () => {
    const ctrl = useDashboardPrefs()
    ctrl.prefs.value = fixture({ pageMax: 1500 })
    h.putDashboardPrefs.mockResolvedValueOnce(fixture())
    h.getDashboardPrefs.mockResolvedValueOnce(fixture())

    const ok = await ctrl.resetDefaults()
    expect(ok).toBe(true)
    expect(h.getDashboardPrefs).toHaveBeenCalledTimes(1)
    expect(ctrl.prefs.value?.pageMax).toBe(PAGE_MAX_DEFAULT)
  })
})
