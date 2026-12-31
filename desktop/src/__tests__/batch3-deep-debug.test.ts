// Deep Debug Batch 3 桌面端回归测试：覆盖 P1-17/18/19、P2-16/17/20/21
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { createApp, nextTick, type Component } from 'vue'

const mocks = vi.hoisted(() => ({
  desktop: true,
  openLocalDb: vi.fn(),
  cacheDir: vi.fn(),
  deleteCacheFile: vi.fn(),
  saveFile: vi.fn(),
  fileSizes: vi.fn(),
  localDbPath: vi.fn(),
  closeLocalDb: vi.fn(),
  broadcastCloseAllDb: vi.fn(),
  broadcastUnfreezeAllDb: vi.fn(),
  validateBackupDb: vi.fn(),
  restoreBackupDb: vi.fn(),
  shihuiHome: vi.fn(),
  checkpointWalForBackup: vi.fn(),
  readBackupB64: vi.fn(),
  convertFileSrc: vi.fn((p: string) => `asset://localhost/${encodeURIComponent(p)}`)
}))

vi.mock('@tauri-apps/api/core', () => ({
  convertFileSrc: mocks.convertFileSrc,
  invoke: vi.fn()
}))

vi.mock('../bridge/env', () => ({
  isDesktop: () => mocks.desktop
}))

vi.mock('../bridge', () => ({
  isDesktop: () => mocks.desktop,
  localDbPath: mocks.localDbPath,
  readBackupB64: mocks.readBackupB64,
  exportSaveB64: vi.fn(),
  importReadB64: vi.fn(),
  fileSizes: mocks.fileSizes,
  checkpointWalForBackup: mocks.checkpointWalForBackup,
  saveFile: mocks.saveFile,
  shihuiHome: mocks.shihuiHome,
  closeLocalDb: mocks.closeLocalDb,
  emitDesktopEvent: vi.fn()
}))

vi.mock('../bridge/files', () => ({
  cacheDir: mocks.cacheDir,
  deleteCacheFile: mocks.deleteCacheFile,
  saveFile: mocks.saveFile,
  exportSaveB64: vi.fn()
}))

vi.mock('../bridge/db', () => ({
  openLocalDb: mocks.openLocalDb,
  broadcastCloseAllDb: mocks.broadcastCloseAllDb,
  broadcastUnfreezeAllDb: mocks.broadcastUnfreezeAllDb,
  validateBackupDb: mocks.validateBackupDb,
  restoreBackupDb: mocks.restoreBackupDb,
  closeLocalDb: mocks.closeLocalDb,
  localDbPath: mocks.localDbPath,
  DB_CLOSE_ALL_EVENT: 'desktop-db-close-all'
}))

import { isPathWithinCacheDir, useImageCacheStore } from '../stores/imageCache'
import { useAuthStore } from '../stores/auth'
import { useLocalProfileStore } from '../stores/localProfile'
import { useToolT } from '../tools/host'
import CachedImg from '../components/home/CachedImg.vue'
import TodayPanel from '../panels/TodayPanel.vue'
import OrdersPanel from '../panels/OrdersPanel.vue'
import { cloudCalendarDay } from '../schedule/band'
import { isSafeModuleDirName } from '../modules/pack'
import { runImport } from '../tools/importData'

const SQLITE_B64 = btoa('SQLite format 3\0' + 'pad'.repeat(32))

async function flush() {
  await Promise.resolve()
  await Promise.resolve()
  await nextTick()
}

function mountComp(comp: Component, props: Record<string, unknown>, pinia = createPinia()) {
  setActivePinia(pinia)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp(comp, props)
  app.use(pinia)
  app.mount(host)
  return {
    host,
    unmount: () => {
      app.unmount()
      host.remove()
    }
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.desktop = true
  setActivePinia(createPinia())
  mocks.cacheDir.mockResolvedValue('C:\\Users\\NewPC\\AppData\\Roaming\\shihui\\img-cache')
  mocks.deleteCacheFile.mockResolvedValue(undefined)
  mocks.saveFile.mockResolvedValue(undefined)
  mocks.localDbPath.mockResolvedValue('/appdata/local.db')
  mocks.closeLocalDb.mockResolvedValue(undefined)
  mocks.validateBackupDb.mockResolvedValue(undefined)
  mocks.restoreBackupDb.mockResolvedValue(undefined)
  mocks.fileSizes.mockResolvedValue([0, 0, 0])
  mocks.broadcastCloseAllDb.mockResolvedValue({ missing: [] })
  mocks.broadcastUnfreezeAllDb.mockResolvedValue(undefined)
})

describe('Batch 3 deep debug desktop regressions', () => {
  it('P1-17 & P2-20a: imageCache purges cross-machine paths, coalesces loadRegistry, and does not stick loaded=true on DB error', async () => {
    expect(isPathWithinCacheDir(
      'C:\\Users\\OldPC\\AppData\\Roaming\\shihui\\img-cache\\1-abc.png',
      'C:\\Users\\NewPC\\AppData\\Roaming\\shihui\\img-cache'
    )).toBe(false)
    expect(isPathWithinCacheDir(
      'C:\\Users\\NewPC\\AppData\\Roaming\\shihui\\img-cache\\1-abc.png',
      'C:\\Users\\NewPC\\AppData\\Roaming\\shihui\\img-cache'
    )).toBe(true)

    const store = useImageCacheStore()
    // 1) Transient DB error must NOT set loaded = true
    mocks.openLocalDb.mockRejectedValueOnce(new Error('db busy'))
    await store.loadRegistry()
    expect(store.loaded).toBe(false)

    // 2) Concurrent loadRegistry coalesces into one DB select and purges foreign-machine entry
    const execute = vi.fn().mockResolvedValue(undefined)
    const select = vi.fn().mockResolvedValue([
      { url: '1:https://x.test/old.png', file_path: 'C:\\Users\\OldPC\\AppData\\Roaming\\shihui\\img-cache\\1-old.png', fetched_at: '2026-01-01T00:00:00Z' },
      { url: '1:https://x.test/ok.png', file_path: 'C:\\Users\\NewPC\\AppData\\Roaming\\shihui\\img-cache\\1-ok.png', fetched_at: '2026-01-02T00:00:00Z' }
    ])
    mocks.openLocalDb.mockResolvedValue({ select, execute })

    await Promise.all([store.loadRegistry(), store.loadRegistry()])
    expect(select).toHaveBeenCalledTimes(1)
    expect(execute).toHaveBeenCalledWith('DELETE FROM local_img_cache WHERE url = $1', ['1:https://x.test/old.png'])
    expect(store.registry['1:https://x.test/old.png']).toBeUndefined()
    expect(store.registry['1:https://x.test/ok.png']).toBe('C:\\Users\\NewPC\\AppData\\Roaming\\shihui\\img-cache\\1-ok.png')
    expect(store.loaded).toBe(true)
  })

  it('P1-17: CachedImg invalidates broken cached entry and retries once on @error without looping', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const auth = useAuthStore(pinia)
    auth.artist = { id: 7, name: 'A', subdomain: 'a', status: 'open' } as never

    const cache = useImageCacheStore(pinia)
    const invalidateSpy = vi.spyOn(cache, 'invalidate').mockResolvedValue(undefined)
    const resolveSpy = vi.spyOn(cache, 'resolve')
      .mockResolvedValueOnce('asset://localhost/stale.png')
      .mockResolvedValueOnce('asset://localhost/fresh.png')

    const { host, unmount } = mountComp(CachedImg, { url: 'https://x.test/a.png', alt: 'A' }, pinia)
    await flush()
    const img1 = host.querySelector('img')
    expect(img1?.getAttribute('src')).toBe('asset://localhost/stale.png')

    // First error invalidates and retries once
    img1?.dispatchEvent(new Event('error'))
    await flush()
    expect(invalidateSpy).toHaveBeenCalledTimes(1)
    expect(resolveSpy).toHaveBeenCalledTimes(2)
    const img2 = host.querySelector('img')
    expect(img2?.getAttribute('src')).toBe('asset://localhost/fresh.png')

    // Second error stops retrying and clears img to avoid infinite loop
    img2?.dispatchEvent(new Event('error'))
    await flush()
    expect(invalidateSpy).toHaveBeenCalledTimes(1)
    expect(host.querySelector('img')).toBeNull()
    unmount()
  })

  it('P1-18: TodayPanel excludes cancelled/done/delivered from overdue while flagging active overdue orders', () => {
    const { host, unmount } = mountComp(TodayPanel, {
      mode: 'cloud',
      schedule: [],
      todos: [
        {
          id: 1,
          orderNo: 'ORD-WIP',
          clientName: 'ClientA',
          status: 'wip',
          deadline: '2020-01-01',
          orderTimezone: 'Asia/Shanghai',
          tag: '逾期'
        },
        {
          id: 2,
          orderNo: 'ORD-CANCEL',
          clientName: 'ClientB',
          status: 'cancelled',
          deadline: '2020-01-01',
          orderTimezone: 'Asia/Shanghai',
          tag: '已取消'
        }
      ],
      failed: false,
      torn: false
    })
    const activeDue = host.querySelector('.task:not(.done) .due')
    expect(activeDue?.classList.contains('zs-d')).toBe(true)
    expect(host.querySelector('.foot')?.textContent).toContain('1 笔逾期')
    expect(host.querySelectorAll('.done')).toHaveLength(1) // cancelled is treated as closed, not overdue
    unmount()
  })

  it('P1-17b: imageCache.reset invalidates in-flight loadRegistry so stale rows cannot resurrect loaded=true', async () => {
    const cache = useImageCacheStore()
    let resolveSelect!: (rows: Array<{ url: string; file_path: string; fetched_at: string }>) => void
    const selectPromise = new Promise<Array<{ url: string; file_path: string; fetched_at: string }>>(r => { resolveSelect = r })
    mocks.openLocalDb.mockResolvedValueOnce({
      select: vi.fn().mockReturnValue(selectPromise),
      execute: vi.fn().mockResolvedValue(undefined)
    })

    const loadTask = cache.loadRegistry()
    await flush()
    cache.reset()
    resolveSelect([{ url: '1:/stale.png', file_path: '/cache/1-stale.png', fetched_at: '2026-01-01T00:00:00Z' }])
    await loadTask

    expect(cache.loaded).toBe(false)
    expect(cache.registry).toEqual({})
  })

  it('P1-19: runImport checks -journal sidecar, pairs explicit freezeRequestId, and rejects overlapping import', async () => {
    // 1) Overlapping runImport is rejected at data layer without touching broadcastCloseAllDb/unfreeze
    let releaseValidate!: () => void
    const blockingValidate = new Promise<void>(r => { releaseValidate = r })
    mocks.validateBackupDb.mockReturnValueOnce(blockingValidate)
    mocks.fileSizes.mockResolvedValueOnce([0, 0, 512])

    const firstImport = runImport([], [], {
      ok: true,
      reason: '',
      dbB64: SQLITE_B64,
      prefs: null,
      manifestCount: 0
    }, false)

    const overlapping = await runImport([], [], {
      ok: true,
      reason: '',
      dbB64: SQLITE_B64,
      prefs: null,
      manifestCount: 0
    }, false)
    expect(overlapping.ok).toBe(false)
    expect(overlapping.reason).toContain('已有导入正在进行中')
    expect(mocks.broadcastUnfreezeAllDb).not.toHaveBeenCalled()

    releaseValidate()
    const res = await firstImport
    expect(res.ok).toBe(false)
    expect(res.reason).toContain('-journal')
    expect(mocks.restoreBackupDb).not.toHaveBeenCalled()
    expect(mocks.fileSizes).toHaveBeenCalledWith(['/appdata/local.db-wal', '/appdata/local.db-shm', '/appdata/local.db-journal'])
    expect(mocks.broadcastCloseAllDb).toHaveBeenCalledTimes(1)
    expect(mocks.broadcastUnfreezeAllDb).toHaveBeenCalledTimes(1)
    const freezeId = mocks.broadcastCloseAllDb.mock.calls[0]?.[0]
    expect(typeof freezeId).toBe('string')
    expect(mocks.broadcastUnfreezeAllDb).toHaveBeenCalledWith(freezeId)
  })

  it('P2-16: cloudCalendarDay and OrdersPanel format tooltip in orderTimezone rather than raw UTC timestamp', () => {
    expect(cloudCalendarDay('2026-05-02T03:00:00Z', 'America/Los_Angeles')).toBe('2026-05-01')

    const { host, unmount } = mountComp(OrdersPanel, {
      mode: 'cloud',
      orders: [],
      deadlines: [
        {
          id: 11,
          orderNo: 'LA-11',
          clientName: 'WestClient',
          deadline: '2026-05-02T03:00:00Z',
          orderTimezone: 'America/Los_Angeles',
          daysLeft: 1
        }
      ],
      failed: false,
      tornDeadline: false
    })
    const title = host.querySelector('.dead')?.getAttribute('title')
    expect(title).toBe('WestClient · 截稿 2026-05-01')
    unmount()
  })

  it('P2-17: isSafeModuleDirName rejects Windows reserved device names', () => {
    for (const bad of ['CON', 'con', 'PRN', 'AUX', 'nul', 'COM1', 'com9', 'LPT1', 'lpt9']) {
      expect(isSafeModuleDirName(bad)).toBe(false)
    }
    expect(isSafeModuleDirName('mood-weather')).toBe(true)
  })

  it('P2-21: localProfile recovers unavailable=false on reload and useToolT triggers load on cold mount', async () => {
    const profile = useLocalProfileStore()
    mocks.openLocalDb.mockRejectedValueOnce(new Error('transient'))
    await profile.load()
    expect(profile.unavailable).toBe(true)

    mocks.openLocalDb.mockResolvedValueOnce({
      select: vi.fn().mockResolvedValue([{ nickname: '绘师甲', avatar_b64: '', intro: '', tags: '', updated_at: '' }])
    })
    await profile.load()
    expect(profile.unavailable).toBe(false)
    expect(profile.profile.nickname).toBe('绘师甲')

    // Fresh pinia: useToolT should auto-load localProfile when not loaded yet
    setActivePinia(createPinia())
    const selectFresh = vi.fn().mockResolvedValue([{ nickname: '直达签', avatar_b64: '', intro: '', tags: '', updated_at: '' }])
    mocks.openLocalDb.mockResolvedValueOnce({ select: selectFresh })
    const toolT = useToolT()
    await flush()
    expect(selectFresh).toHaveBeenCalledTimes(1)
    expect(toolT.value('priceCard.signText')).toBe('直达签')
  })
})
