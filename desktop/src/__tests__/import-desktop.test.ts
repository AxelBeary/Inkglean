// 波2 DSK-02/03/08/09 桌面路径回归：mock 桥层，验证导入整库覆写的真实顺序与口径——
// DSK-02 备份打包走 readBackupB64（100MB）绝不走 readFileB64（5MB）；
// DSK-03 替换前自动备份名带时分秒；DSK-08 五类数据任一即触发备份；
// DSK-09 覆写前「跨窗广播关连接 → 关本窗连接 → 边车预检 → 原生桥校验后覆写库」。
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('../bridge', () => ({
  isDesktop: () => true,
  emitDesktopEvent: vi.fn(),
  localDbPath: vi.fn(async () => '/appdata/local.db'),
  readBackupB64: vi.fn(async () => btoa('backup-db-bytes')),
  // DSK-02 哨兵：旧 5MB 通道一旦被调用即让测试炸（导出/备份不应再走它）
  readFileB64: vi.fn(async () => { throw new Error('DSK-02：不应再走 5MB readFileB64 通道') }),
  fileSizes: vi.fn(async () => [] as number[]),
  // #22-1：buildBackupBlob 读库前先折叠 WAL；返回 0 字节＝边车已并入主库，快照自足
  checkpointWalForBackup: vi.fn(async () => 0),
  saveFile: vi.fn(async () => {}),
  shihuiHome: vi.fn(async () => 'C:\\Users\\me\\Documents\\拾绘'),
  closeLocalDb: vi.fn(async () => {}),
  // 自动备份写入仍走 saveFile。
  exportSaveB64: vi.fn(async () => ({ savedPath: null })),
  importReadB64: vi.fn(async () => null)
}))

vi.mock('../bridge/db', () => ({
  openLocalDb: async () => ({ select: async () => [] }),
  broadcastCloseAllDb: vi.fn(async () => ({ missing: [] as string[] })),
  broadcastUnfreezeAllDb: vi.fn(async () => {}),
  validateBackupDb: vi.fn<(dataB64: string) => Promise<void>>(async () => {}),
  restoreBackupDb: vi.fn<(dataB64: string) => Promise<void>>(async () => {}),
  DB_CLOSE_ALL_EVENT: 'desktop-db-close-all'
}))

vi.mock('vue-router', () => ({ useRouter: () => ({}) }))
vi.mock('../tools/confirm', () => ({ confirmDialog: vi.fn() }))
vi.mock('@tauri-apps/plugin-dialog', () => ({ message: vi.fn() }))

import { makeZipBase64, readZipText } from './zipTestHelper'
import { message } from '@tauri-apps/plugin-dialog'
import { createPinia } from 'pinia'
import { createApp, nextTick } from 'vue'
import ExportTool from '../views/tools/ExportTool.vue'
import { confirmDialog } from '../tools/confirm'
import { writeDraft } from '../tools/host'
import { listenForBackupRestore, takeBackupReceipt } from '../tools/backupRestore'
import { useTimerStore } from '../stores/timer'
import { usePrefsStore } from '../stores/prefs'
import { useModulesStore } from '../modules/store'
import { useAuthStore } from '../stores/auth'
import { runImport } from '../tools/importData'
import type { BackupPreview } from '../tools/importData'
import { importReadB64, readBackupB64, readFileB64, saveFile, closeLocalDb, checkpointWalForBackup } from '../bridge'
import { broadcastCloseAllDb, restoreBackupDb, validateBackupDb } from '../bridge/db'

const DB_PATH = '/appdata/local.db'

function windowStores() {
  const pinia = createPinia()
  return { prefs: usePrefsStore(pinia), modules: useModulesStore(pinia), auth: useAuthStore(pinia) }
}

describe('备份设置与运行中的窗口', () => {
  it('已有数据先备份，导入后本窗口再改一项仍保留包内字号、主题和模块设置', async () => {
    let current = windowStores()
    let floating = windowStores()
    const reopened = Promise.all([new Promise<void>(resolve => {
      const close = listenForBackupRestore(() => { close(); current = windowStores(); resolve() })
    }), new Promise<void>(resolve => {
      const close = listenForBackupRestore(() => { close(); floating = windowStores(); resolve() })
    })])
    current.prefs.setFontSize(14)
    current.modules.setSetting('paint', 'ink', 'old')
    await nextTick()
    const preview = validPreview()
    preview.prefs = {
      'shihui-desktop-prefs-v1': JSON.stringify({ fontSize: 20, theme: 'dark' }),
      'shihui-module-prefs-v1': JSON.stringify({ settings: { paint: { ink: 'blue' } } }),
      'shihui-desktop-local-mode-v1': '1'
    }
    const r = await runImport([], [], preview, true)
    expect(r.backupPath).toContain('替换前')
    await reopened
    expect(takeBackupReceipt()).toContain('自动备份')
    expect(takeBackupReceipt()).toBeNull()
    expect(floating.prefs.prefs.fontSize).toBe(20)
    expect(floating.modules.getSetting('paint', 'ink', '')).toBe('blue')
    expect(floating.auth.localMode).toBe(true)
    expect(current.prefs.prefs.fontSize).toBe(20)
    expect(current.modules.getSetting('paint', 'ink', '')).toBe('blue')
    expect(current.auth.localMode).toBe(true)
    current.prefs.setFocus(true)
    await nextTick()
    expect(JSON.parse(localStorage.getItem('shihui-desktop-prefs-v1')!)).toMatchObject({ theme: 'dark', fontSize: 20, focus: true })
  })

  it('空设置快照清除本机偏好，旧窗口的关窗心跳不能复活已移除的计时器', async () => {
    const timer = useTimerStore(createPinia())
    timer.start()
    const current = windowStores()
    current.auth.enterLocalMode()
    current.prefs.setTheme('dark')
    await nextTick()
    expect((await runImport([], [], { ...validPreview(), prefs: {} }, false)).ok).toBe(true)
    window.dispatchEvent(new Event('pagehide'))
    const reopened = windowStores()
    expect(reopened.prefs.prefs.theme).toBe('auto')
    expect(reopened.auth.localMode).toBe(false)
    expect(localStorage.getItem('shihui-desktop-timer-v1')).toBeNull()
    expect(takeBackupReceipt()).toBe('导入成功')
  })

  it.each(['清除', '暂停', '在跑', '写库失败'])('在跑计时导入：%s，写库期间和完成后不复活旧心跳', async scenario => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(new Date(2026, 11, 13, 10))
    const key = 'shihui-desktop-timer-v1'
    const timer = useTimerStore(createPinia())
    timer.start()
    const before = localStorage.getItem(key)
    const running = scenario === '在跑'
    const imported = JSON.stringify({
      ...timer.state, acc: 3600, running,
      startedAt: running ? Date.now() - 60_000 : null, beatAt: running ? Date.now() : null
    })
    const prefs: Record<string, string> = scenario === '清除' ? {} : { [key]: imported }
    let during: string | null = null
    vi.mocked(restoreBackupDb).mockImplementationOnce(async () => {
      vi.advanceTimersByTime(scenario === '写库失败' ? 316_000 : 16_000)
      during = localStorage.getItem(key)
      if (scenario === '写库失败') throw new Error('disk full')
    })
    try {
      const r = await runImport([], [], { ...validPreview(), prefs }, true)
      expect(r.ok).toBe(scenario !== '写库失败')
      expectDbRestore(true)
      const prefsText = await readZipText(vi.mocked(saveFile).mock.calls[0][1], 'prefs.json')
      expect(JSON.parse(prefsText)[key]).toBe(before)
      if (running) expect(JSON.parse(during ?? '{}')).toMatchObject({ acc: 3600, running: true })
      else expect(during).toBe(scenario === '清除' ? null : imported)
      if (scenario === '写库失败') {
        const reopened = useTimerStore(createPinia())
        expect(reopened.running).toBe(true)
        expect(reopened.todaySeconds).toBe(316)
      }
      vi.advanceTimersByTime(31_000)
      if (scenario === '写库失败') {
        expect(timer.running).toBe(true)
        expect(timer.todaySeconds).toBe(347)
        const resumed = JSON.parse(localStorage.getItem(key)!)
        expect(resumed).toMatchObject({ acc: 0, running: true })
        expect(resumed.beatAt).toBeGreaterThan(Date.now() - 15_000)
      } else if (running) {
        expect(timer.todaySeconds).toBe(3707)
        expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ acc: 3600, running: true })
      } else {
        expect(timer.running).toBe(false)
        expect(timer.todaySeconds).toBe(scenario === '清除' ? 0 : 3600)
        expect(localStorage.getItem(key)).toBe(scenario === '清除' ? null : imported)
      }
    } finally {
      vi.useRealTimers()
    }
  })

  it('快速写库成功后无需等页面重载，旧计时立刻停止且下个心跳不回写', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    const timer = useTimerStore(createPinia())
    timer.start()
    try {
      vi.advanceTimersByTime(14_000)
      const result = await runImport([], [], { ...validPreview(), prefs: {} }, true)
      expect(result.ok).toBe(true)
      expect(timer.running).toBe(false)
      vi.advanceTimersByTime(32_000)
      expect(localStorage.getItem('shihui-desktop-timer-v1')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('只有数据库的旧备份保留本机设置', async () => {
    const current = windowStores()
    current.prefs.setFontSize(18)
    current.auth.enterLocalMode()
    await nextTick()
    expect((await runImport([], [], validPreview(), false)).ok).toBe(true)
    expect(current.prefs.prefs.fontSize).toBe(18)
    expect(current.auth.localMode).toBe(true)
    expect(windowStores().prefs.prefs.fontSize).toBe(18)
    expect(takeBackupReceipt()).toBeNull()
  })
})

function validPreview(): BackupPreview {
  // #22-2：runImport 现在先验 SQLite 文件头，夹具得带真的 16 字节主库魔数
  return {
    ok: true,
    reason: '',
    dbB64: btoa('SQLite format 3\0' + 'pad'.repeat(32)),
    prefs: null,
    manifestCount: null
  }
}

function expectDbRestore(backup: boolean): void {
  expect(restoreBackupDb).toHaveBeenCalledExactlyOnceWith(validPreview().dbB64)
  expect(saveFile).toHaveBeenCalledTimes(backup ? 1 : 0)
  if (backup) {
    expect(vi.mocked(saveFile).mock.calls[0][0]).toContain('替换前')
    expect(saveFile).toHaveBeenCalledBefore(vi.mocked(restoreBackupDb))
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  sessionStorage.clear()
})

describe('数据导入按钮 · 空库的本地数据', () => {
  const moduleKey = 'shihui-module-storage:test'
  const timerKey = 'shihui-desktop-timer-v1'
  const moduleData = JSON.stringify({ name: '🎨', amount: null })
  const paused = JSON.stringify({ v: 1, date: '2026-12-13', acc: 3600, running: false, startedAt: null, beatAt: null })
  const receipt = 'huiyue_receipt_draft'
  const priceCard = 'huiyue_price_card_draft'
  const local = { title: '本地草稿' }

  async function importFromPage(prefs: Record<string, string> | null, accept = true) {
    const entries = [
      { name: 'local.db', base64: validPreview().dbB64! },
      ...(prefs ? [{ name: 'prefs.json', text: JSON.stringify(prefs) }] : [])
    ]
    vi.mocked(importReadB64).mockResolvedValueOnce({ path: 'test.zip', dataB64: await makeZipBase64(entries) })
    vi.mocked(confirmDialog).mockResolvedValue(accept)
    const root = document.createElement('div')
    const app = createApp(ExportTool).use(createPinia())
    app.mount(root)
    try {
      const button = Array.from(root.querySelectorAll('button')).find(b => b.textContent?.includes('选择备份包并导入'))!
      button.click()
      await nextTick()
      expect(button.disabled).toBe(true)
      await vi.waitFor(() => expect(button.disabled).toBe(false))
    } finally {
      app.unmount()
    }
  }

  it.each([
    [moduleKey, moduleData, '模块'],
    ['shihui-module-prefs-v1', JSON.stringify({ settings: { paint: { ink: 'blue' } } }), '模块'],
    ['shihui-module-prefs-v1', JSON.stringify({ disabled: ['paint'] }), '模块'],
    ['shihui-desktop-prefs-v1', JSON.stringify({ theme: 'dark' }), '偏好'],
    ['shihui-desktop-close-behavior-v1', 'tray', '偏好'],
    ['shihui-desktop-plaque-v1', 'break', '偏好'],
    ['shihui-desktop-local-mode-v1', '1', '偏好'],
    ['shihui-future-setting', 'original', '偏好'],
    ['huiyue_future_setting', 'original', '偏好'],
    [timerKey, paused, '计时'],
    [timerKey, JSON.stringify({ acc: 0, running: true, startedAt: Date.now() }), '计时']
  ])('%s 将被移除时确认，备份原值后才替换', async (key, value, label) => {
    localStorage.setItem(key, value)
    await importFromPage({ 'shihui-onboarded-v1': '1' })
    expect(confirmDialog).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining(label) }))
    expectDbRestore(true)
    expect(JSON.parse(await readZipText(vi.mocked(saveFile).mock.calls[0][1], 'prefs.json'))[key]).toBe(value)
    expect(localStorage.getItem(key)).toBeNull()
  })

  it('仅有本机模块安装来源和违规记录时，导入不清除记录也不提示冲突', async () => {
    const packs = 'shihui-module-packs-v1'
    const prefs = 'shihui-module-prefs-v1'
    const source = JSON.stringify({ paint: { installedAt: '2026-01-01' } })
    const violations = JSON.stringify({ violations: { paint: { count: 3, firstAt: 1 } } })
    localStorage.setItem(packs, source)
    localStorage.setItem(prefs, violations)
    await importFromPage({ [packs]: '{}', [prefs]: '{"violations":{}}' })
    expect(confirmDialog).not.toHaveBeenCalled()
    expectDbRestore(false)
    expect(localStorage.getItem(packs)).toBe(source)
    expect(localStorage.getItem(prefs)).toBe(violations)
  })

  it('模块设置同名变值可取消，未修改其他偏好', async () => {
    const key = 'shihui-module-prefs-v1'
    const original = JSON.stringify({ settings: { paint: { ink: 'blue' } } })
    localStorage.setItem(key, original)
    await importFromPage({ [key]: '{}' }, false)
    expect(confirmDialog).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem(key)).toBe(original)
    expect(saveFile).not.toHaveBeenCalled()
  })

  it('仅有真实默认桌面/模块/关闭偏好、空安装账及相同自定义内容时免确认', async () => {
    const defaults = windowStores()
    localStorage.setItem('shihui-desktop-prefs-v1', JSON.stringify(defaults.prefs.prefs))
    localStorage.setItem('shihui-module-prefs-v1', JSON.stringify(defaults.modules.prefs))
    localStorage.setItem('shihui-module-packs-v1', '{}')
    localStorage.setItem('shihui-desktop-close-behavior-v1', 'quit')
    localStorage.setItem('huiyue_future_setting', 'keep')
    await importFromPage({ huiyue_future_setting: 'keep' })
    expect(confirmDialog).not.toHaveBeenCalled()
    expectDbRestore(false)
    expect(localStorage.getItem('huiyue_future_setting')).toBe('keep')
  })

  it('包内有非法设置时，页面不确认、不关库、不写盘，所有原值不变', async () => {
    localStorage.setItem(moduleKey, moduleData)
    await importFromPage(JSON.parse('{"shihui-onboarded-v1":"1","shihui-module-storage:test":null}'))
    expect(confirmDialog).not.toHaveBeenCalled()
    expect(broadcastCloseAllDb).not.toHaveBeenCalled()
    expect(saveFile).not.toHaveBeenCalled()
    expect(localStorage.getItem(moduleKey)).toBe(moduleData)
    expect(localStorage.getItem('shihui-onboarded-v1')).toBeNull()
  })

  it('写库失败的提示保留完整备份位置，用户可读完再关闭', async () => {
    writeDraft(receipt, local)
    vi.mocked(restoreBackupDb).mockRejectedValueOnce(new Error('disk full'))
    await importFromPage({ [moduleKey]: moduleData })
    const backupPath = vi.mocked(saveFile).mock.calls[0][0]
    expect(message).toHaveBeenCalledWith(expect.stringContaining(backupPath), expect.objectContaining({ kind: 'error' }))
    expect(vi.mocked(message).mock.calls[0][0]).toContain('原设置已恢复')
    expect(localStorage.getItem(receipt)).toBe(JSON.stringify(local))
  })

  it('模块同名变值和计时累计同时提示，取消不写盘', async () => {
    localStorage.setItem(moduleKey, moduleData)
    localStorage.setItem(timerKey, paused)
    await importFromPage({ [moduleKey]: '{}', [timerKey]: '{}' }, false)
    expect(confirmDialog).toHaveBeenCalledTimes(1)
    expect(confirmDialog).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/模块.*计时|计时.*模块/) }))
    expect(broadcastCloseAllDb).not.toHaveBeenCalled()
    expect(saveFile).not.toHaveBeenCalled()
    expect(localStorage.getItem(moduleKey)).toBe(moduleData)
    expect(localStorage.getItem(timerKey)).toBe(paused)
  })

  it.each([null, { [moduleKey]: moduleData, [timerKey]: paused }])('旧包或相同内容不额外确认且原值不变：%j', async prefs => {
    localStorage.setItem(moduleKey, moduleData)
    localStorage.setItem(timerKey, paused)
    await importFromPage(prefs)
    expect(confirmDialog).not.toHaveBeenCalled()
    expectDbRestore(false)
    expect(localStorage.getItem(moduleKey)).toBe(moduleData)
    expect(localStorage.getItem(timerKey)).toBe(paused)
  })

  it('已清零的空计时器和包内新增模块不触发冲突', async () => {
    localStorage.setItem(timerKey, JSON.stringify({ acc: 0, running: false }))
    await importFromPage({ [moduleKey]: moduleData })
    expect(confirmDialog).not.toHaveBeenCalled()
    expectDbRestore(false)
    expect(localStorage.getItem(moduleKey)).toBe(moduleData)
  })

  it.each([receipt, priceCard])('%s 将被清除时先确认，自动备份保留原稿后才覆写库', async key => {
    writeDraft(key, local)
    await importFromPage({})
    expect(confirmDialog).toHaveBeenCalledWith(expect.objectContaining({ danger: true, message: expect.stringContaining('草稿') }))
    expectDbRestore(true)
    const [path, bytes] = vi.mocked(saveFile).mock.calls[0]
    expect(path).toContain('替换前')
    expect(JSON.parse(await readZipText(bytes, 'prefs.json'))[key]).toBe(JSON.stringify(local))
    expect(localStorage.getItem(key)).toBeNull()
  })

  it('同名草稿内容不同，取消后保留原稿且不关库、不写盘', async () => {
    writeDraft(receipt, local)
    await importFromPage({ [receipt]: JSON.stringify({ title: '包内草稿' }) }, false)
    expect(confirmDialog).toHaveBeenCalledTimes(1)
    expect(broadcastCloseAllDb).not.toHaveBeenCalled()
    expect(saveFile).not.toHaveBeenCalled()
    expect(localStorage.getItem(receipt)).toBe(JSON.stringify(local))
  })

  it('缺少设置的旧包保留草稿，不额外确认或备份', async () => {
    writeDraft(priceCard, local)
    await importFromPage(null)
    expect(confirmDialog).not.toHaveBeenCalled()
    expectDbRestore(false)
    expect(localStorage.getItem(priceCard)).toBe(JSON.stringify(local))
  })

  it('只有默认偏好和内容相同的草稿时直接恢复', async () => {
    localStorage.setItem('shihui-onboarded-v1', '1')
    writeDraft(receipt, local)
    await importFromPage({ [receipt]: JSON.stringify(local) })
    expect(confirmDialog).not.toHaveBeenCalled()
    expectDbRestore(false)
    expect(localStorage.getItem(receipt)).toBe(JSON.stringify(local))
  })
})

describe('runImport · 替换故障', () => {
  const draft = 'huiyue_receipt_draft'
  const moduleKey = 'shihui-module-storage:test'
  const onboard = 'shihui-onboarded-v1'
  const preview = { ...validPreview(), prefs: { [onboard]: '1', [moduleKey]: 'new' } }

  beforeEach(() => {
    localStorage.setItem(draft, 'original')
    localStorage.setItem('unrelated', 'keep')
  })

  function rejectWrites(...keys: string[]) {
    for (const name of ['localStorage', 'sessionStorage'] as const) {
      const storage = window[name]
      vi.stubGlobal(name, {
        get length() { return storage.length },
        key: storage.key.bind(storage),
        getItem: storage.getItem.bind(storage),
        removeItem: storage.removeItem.bind(storage),
        clear: storage.clear.bind(storage),
        setItem(key: string, value: string) {
          if (keys.includes(key)) throw new DOMException('full', 'QuotaExceededError')
          storage.setItem(key, value)
        }
      } satisfies Storage)
    }
  }

  it('设置存储空间不足时，保留模块违规账且不进入原生恢复', async () => {
    const key = 'shihui-module-prefs-v1'
    const original = JSON.stringify({ settings: { draw: { ink: 'blue' } }, violations: { draw: { count: 3, firstAt: 1 } } })
    localStorage.setItem(key, original)
    rejectWrites(key)
    try {
      const result = await runImport([], [], { ...validPreview(), prefs: {} }, true)
      expect(result.ok).toBe(false)
      expect(result.reason).toContain('原设置已恢复')
      expect(localStorage.getItem(key)).toBe(original)
      expect(restoreBackupDb).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('第二项设置失败：不写库，撤销第一项，原稿和备份可取回，无成功通知', async () => {
    rejectWrites(moduleKey)
    const notify = vi.spyOn(BroadcastChannel.prototype, 'postMessage')
    try {
      const r = await runImport([], [], preview, true)
      expect(r.ok).toBe(false)
      expect(r.reason).toContain('数据库未替换')
      expect(r.reason).toContain('原设置已恢复')
      expect(restoreBackupDb).not.toHaveBeenCalled()
      expect(r.backupPath).toContain('替换前')
      expect(JSON.parse(await readZipText(vi.mocked(saveFile).mock.calls[0][1], 'prefs.json'))[draft]).toBe('original')
      expect(localStorage.getItem(draft)).toBe('original')
      expect(localStorage.getItem('unrelated')).toBe('keep')
      expect(localStorage.getItem(onboard)).toBeNull()
      expect(notify).not.toHaveBeenCalled()
      expect(takeBackupReceipt()).toBeNull()
    } finally {
      vi.unstubAllGlobals()
      notify.mockRestore()
    }
  })

  it('直调 runImport 也必须在备份、关库或写入前拒绝非法设置', async () => {
    const prefs = JSON.parse('{"shihui-onboarded-v1":"1","huiyue_receipt_draft":42}')
    const result = await runImport([], [], { ...validPreview(), prefs }, true)
    expect(result.ok).toBe(false)
    expect(result.reason).toContain('设置')
    expect(validateBackupDb).not.toHaveBeenCalled()
    expect(broadcastCloseAllDb).not.toHaveBeenCalled()
    expect(restoreBackupDb).not.toHaveBeenCalled()
    expect(saveFile).not.toHaveBeenCalled()
    expect(localStorage.getItem(draft)).toBe('original')
    expect(localStorage.getItem(onboard)).toBeNull()
  })

  it('数据库写入时已应用新设置，桥失败后恢复全部原设置', async () => {
    let atWrite: string | null = null
    vi.mocked(restoreBackupDb).mockImplementationOnce(async () => {
      atWrite = localStorage.getItem(moduleKey)
      throw new Error('disk full')
    })
    const r = await runImport([], [], preview, true)
    expect(atWrite).toBe('new')
    expect(r.ok).toBe(false)
    expect(r.reason).toContain('数据库写入失败')
    expect(r.reason).toContain('原设置已恢复')
    expect(localStorage.getItem(draft)).toBe('original')
    expect(localStorage.getItem(onboard)).toBeNull()
    expect(localStorage.getItem(moduleKey)).toBeNull()
    expect(takeBackupReceipt()).toBeNull()
  })

  it('回滚也失败时告知设置未完全恢复及备份位置，不误报成功', async () => {
    rejectWrites(moduleKey, draft)
    try {
      const r = await runImport([], [], preview, true)
      expect(r.ok).toBe(false)
      expect(r.reason).toContain('数据库未替换')
      expect(r.reason).toContain('原设置未完全恢复')
      expect(r.reason).toContain(r.backupPath)
      expect(r.backupPath).toContain('替换前')
      expect(restoreBackupDb).not.toHaveBeenCalled()
      expect(takeBackupReceipt()).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('写库失败后回滚某项失败，剩余项仍逐个恢复并提示备份位置', async () => {
    localStorage.setItem('shihui-after', 'keep')
    rejectWrites(draft)
    vi.mocked(restoreBackupDb).mockRejectedValueOnce(new Error('disk full'))
    try {
      const r = await runImport([], [], preview, true)
      expect(r.ok).toBe(false)
      expect(r.reason).toContain('数据库写入失败')
      expect(r.reason).toContain('原设置未完全恢复')
      expect(r.reason).toContain(r.backupPath)
      expect(localStorage.getItem('shihui-after')).toBe('keep')
      expect(localStorage.getItem(moduleKey)).toBeNull()
      expect(takeBackupReceipt()).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('写库后通知失败，提示已导入、需重启，不回滚设置', async () => {
    const notify = vi.spyOn(BroadcastChannel.prototype, 'postMessage').mockImplementationOnce(() => { throw new Error('closed') })
    try {
      const r = await runImport([], [], preview, true)
      expect(r.ok).toBe(true)
      expect(r.reason).toContain('重启')
      expect(localStorage.getItem(moduleKey)).toBe('new')
      expectDbRestore(true)
    } finally {
      notify.mockRestore()
    }
  })

  it('旧包写库失败不动本地设置，不误报设置回滚', async () => {
    vi.mocked(restoreBackupDb).mockRejectedValueOnce(new Error('disk full'))
    const r = await runImport([], [], validPreview(), false)
    expect(r.ok).toBe(false)
    expect(r.reason).toContain('数据库写入失败')
    expect(r.reason).not.toContain('恢复')
    expect(localStorage.getItem(draft)).toBe('original')
  })

  it('写成功回执失败仍发重载通知，不能将已提交的导入报成失败', async () => {
    rejectWrites('backup-restore-receipt')
    const notify = vi.spyOn(BroadcastChannel.prototype, 'postMessage')
    try {
      const r = await runImport([], [], preview, true)
      expect(r.ok).toBe(true)
      expect(notify).toHaveBeenCalledTimes(1)
      expect(localStorage.getItem(moduleKey)).toBe('new')
    } finally {
      vi.unstubAllGlobals()
      notify.mockRestore()
    }
  })
})

describe('runImport 桌面路径 · DSK-02（备份走 100MB 通道）', () => {
  it('打包备份调 readBackupB64，绝不触碰 5MB 的 readFileB64', async () => {
    const r = await runImport([], [], validPreview(), true)
    expect(r.ok).toBe(true)
    expect(readBackupB64).toHaveBeenCalledWith(DB_PATH)
    // #22-1：导入前的「替换自动备份」同样必须先折叠 WAL 再读库——
    // 包内只有 local.db 本体，边车里留着未折叠的提交就等于备份缺最近数据
    expect(checkpointWalForBackup).toHaveBeenCalledTimes(1)
    expect(vi.mocked(checkpointWalForBackup).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(readBackupB64).mock.invocationCallOrder[0]
    )
    expect(readFileB64).not.toHaveBeenCalled()
  })
})

describe('runImport 桌面路径 · DSK-03（替换前备份名带时分秒）', () => {
  it('自动备份落盘名形如 拾绘备份-替换前-YYYYMMDD-HHMMSS.zip', async () => {
    await runImport([], [], validPreview(), true)
    const backupCall = vi.mocked(saveFile).mock.calls.find(c => String(c[0]).includes('替换前'))
    expect(backupCall).toBeTruthy()
    expect(String(backupCall![0])).toMatch(/拾绘备份-替换前-\d{8}-\d{6}\.zip$/)
  })
})

describe('runImport 桌面路径 · DSK-08（五类数据任一即备份）', () => {
  it('无账目无文件但 hasLocal=true（档案/模板/工时）→ 仍自动备份', async () => {
    const r = await runImport([], [], validPreview(), true)
    expect(r.backupPath).not.toBe('')
    expect(vi.mocked(saveFile).mock.calls.some(c => String(c[0]).includes('替换前'))).toBe(true)
  })

  it('hasLocal=false 且无账目无文件 → 不备份，只覆写库', async () => {
    const r = await runImport([], [], validPreview(), false)
    expect(r.ok).toBe(true)
    expect(r.backupPath).toBe('')
    expect(vi.mocked(saveFile).mock.calls.some(c => String(c[0]).includes('替换前'))).toBe(false)
    expectDbRestore(false) // 库仍被覆写
  })

  it('缺省 hasLocal（兼容旧三参调用）回退 orders/files 口径', async () => {
    const r = await runImport([], [], validPreview())
    expect(r.backupPath).toBe('') // 无 orders 无 files → 不备份
  })
})

describe('runImport 桌面路径 · DSK-09（覆写前跨窗关连接 + 原生恢复）', () => {
  it('预检 → 广播 → 关本窗连接 → 原生恢复，跳过通用写文件命令', async () => {
    const preview = validPreview()
    const result = await runImport([], [], preview, false)
    expect(result.ok).toBe(true)
    expectDbRestore(false)
    expect(validateBackupDb).toHaveBeenCalledExactlyOnceWith(preview.dbB64)
    expect(broadcastCloseAllDb).toHaveBeenCalledTimes(1)
    expect(closeLocalDb).toHaveBeenCalledTimes(1)
    expect(validateBackupDb).toHaveBeenCalledBefore(vi.mocked(broadcastCloseAllDb))
    expect(broadcastCloseAllDb).toHaveBeenCalledBefore(vi.mocked(closeLocalDb))
    expect(closeLocalDb).toHaveBeenCalledBefore(vi.mocked(restoreBackupDb))
  })

  it('原生恢复检查失败不能降级为直接覆写，备份和设置保留', async () => {
    vi.mocked(restoreBackupDb).mockRejectedValueOnce(new Error('database busy'))
    localStorage.setItem('shihui-old', 'original')
    const result = await runImport([], [], { ...validPreview(), prefs: {} }, true)
    expect(result.ok).toBe(false)
    expectDbRestore(true)
    expect(result.backupPath).toContain('替换前')
    expect(localStorage.getItem('shihui-old')).toBe('original')
  })
})

describe('runImport 桌面路径 · #22-2（非 SQLite 载荷在动手之前即拒）', () => {
  it('坏文件头：不备份、不广播关连接、不清边车、更不覆写本地库', async () => {
    const bad: BackupPreview = {
      ok: true,
      reason: '',
      dbB64: btoa('PNG\r\n\x1a\nnot-a-sqlite-file-at-all-0123456789'),
      prefs: null,
      manifestCount: null
    }

    const r = await runImport([], [], bad, true)

    expect(r.ok).toBe(false)
    expect(r.reason).toContain('文件头不符')
    expect(r.backupPath).toBe('')
    expect(saveFile).not.toHaveBeenCalled()
    expect(closeLocalDb).not.toHaveBeenCalled()
    expect(broadcastCloseAllDb).not.toHaveBeenCalled()
    expect(restoreBackupDb).not.toHaveBeenCalled()
  })

  it('拒绝原生结构校验失败的备份，保留本地库和设置', async () => {
    vi.mocked(validateBackupDb).mockRejectedValueOnce(new Error('schema mismatch'))
    const preview = { ...validPreview(), prefs: { 'shihui-test': 'imported' } }
    localStorage.setItem('shihui-test', 'existing')

    const result = await runImport([], [], preview, true)

    expect(validateBackupDb).toHaveBeenCalledWith(preview.dbB64)
    expect(result).toMatchObject({ ok: false, backupPath: '' })
    expect(broadcastCloseAllDb).not.toHaveBeenCalled()
    expect(closeLocalDb).not.toHaveBeenCalled()
    expect(restoreBackupDb).not.toHaveBeenCalled()
    expect(saveFile).not.toHaveBeenCalled()
    expect(localStorage.getItem('shihui-test')).toBe('existing')
  })

  it('好文件头照常走到覆写那一步（校验不误伤正常导入）', async () => {
    const r = await runImport([], [], validPreview(), false)
    expect(r.ok).toBe(true)
    expectDbRestore(false)
  })
})

describe('runImport 桌面路径 · #22-2（悬浮窗未回执即中止导入）', () => {
  it('有悬浮窗未在超时内回执：不关连接、不清边车、不覆写库，给可读原因', async () => {
    vi.mocked(broadcastCloseAllDb).mockResolvedValueOnce({ missing: ['floating-timer'] })
    const r = await runImport([], [], validPreview(), false)

    expect(r.ok).toBe(false)
    expect(r.reason).toContain('计时器')
    expect(r.reason).toContain('未响应')
    expect(saveFile).not.toHaveBeenCalled()
    expect(closeLocalDb).not.toHaveBeenCalled()
    expect(restoreBackupDb).not.toHaveBeenCalled()
  })

  it('全部回执（missing 为空）照常导入', async () => {
    const r = await runImport([], [], validPreview(), false)
    expect(r.ok).toBe(true)
    expectDbRestore(false)
  })
})
