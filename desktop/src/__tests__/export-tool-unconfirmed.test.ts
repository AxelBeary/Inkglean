// 桌面端导出：重启后未重新确认或已丢失外部工程文件的 0 大小提醒回归
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'

const h = vi.hoisted(() => ({
  push: vi.fn(),
  checkFiles: vi.fn(async (paths: string[]) => paths.map(() => null as boolean | null)),
  fileSizes: vi.fn(async (paths: string[]) => paths.map(() => 0)),
  exportSaveB64: vi.fn(async () => ({ savedPath: 'D:\\export\\backup.zip' })),
  dbSelect: vi.fn(async () => [] as Record<string, unknown>[])
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: h.push })
}))

vi.mock('../bridge', () => ({
  isDesktop: vi.fn(() => true),
  localDbPath: vi.fn(async () => '/appdata/local.db'),
  readBackupB64: vi.fn(async () => btoa('backup-db')),
  fileSizes: h.fileSizes,
  checkpointWalForBackup: vi.fn(async () => 0),
  saveFile: vi.fn(async () => {}),
  shihuiHome: vi.fn(async () => 'C:\\Users\\me\\Documents\\拾绘'),
  closeLocalDb: vi.fn(async () => {}),
  exportSaveB64: h.exportSaveB64,
  importReadB64: vi.fn(async () => null)
}))

vi.mock('../bridge/files', () => ({
  checkFiles: h.checkFiles
}))

vi.mock('../bridge/db', () => ({
  openLocalDb: vi.fn(async () => ({
    select: h.dbSelect,
    execute: vi.fn(async () => ({ rowsAffected: 0 }))
  }))
}))

import ExportTool from '../views/tools/ExportTool.vue'
import { useAuthStore } from '../stores/auth'
import { useLocalFilesStore } from '../stores/localFiles'
import { useLocalLedgerStore } from '../stores/localLedger'
import { useLocalProfileStore } from '../stores/localProfile'
import { useLocalTemplatesStore } from '../stores/localTemplates'

async function flush() {
  for (let i = 0; i < 6; i++) {
    await Promise.resolve()
    await nextTick()
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(r => { resolve = r })
  return { promise, resolve }
}

function mountTool(options?: { cloudMode?: boolean }) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const auth = useAuthStore()
  if (options?.cloudMode) {
    auth.token = 'cloud-token'
    auth.localMode = false
  } else {
    auth.token = null
    auth.localMode = true
  }
  const ledger = useLocalLedgerStore()
  ledger.loaded = true
  ledger.orders = []
  const profile = useLocalProfileStore()
  profile.loaded = true
  const templates = useLocalTemplatesStore()
  templates.loaded = true
  const filesStore = useLocalFilesStore()
  filesStore.loaded = true
  filesStore.unavailable = false
  filesStore.files = {
    1: [
      { id: 101, order_id: 1, file_name: 'a.clip', file_path: 'D:\\ext\\a.clip', added_at: '' },
      { id: 102, order_id: 1, file_name: 'b.psd', file_path: 'D:\\ext\\b.psd', added_at: '' }
    ]
  }

  const root = document.createElement('div')
  const app = createApp(ExportTool).use(pinia)
  return {
    root,
    filesStore,
    mount: async () => {
      app.mount(root)
      await flush()
    },
    unmount: () => app.unmount()
  }
}

describe('ExportTool 外部工程 0 大小提醒与确认引导', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    h.checkFiles.mockImplementation(async (paths: string[]) => paths.map(() => null))
    h.fileSizes.mockImplementation(async (paths: string[]) => paths.map(() => 0))
  })

  it('已加载文件进入页面时会刷新可用性；未确认文件显示提醒且可一键回首页', async () => {
    h.checkFiles.mockResolvedValueOnce([null, true])
    const ctx = mountTool()
    await ctx.mount()
    try {
      expect(h.checkFiles).toHaveBeenCalledTimes(1)
      expect(h.checkFiles).toHaveBeenCalledWith(['D:\\ext\\a.clip', 'D:\\ext\\b.psd'])

      const warn = ctx.root.querySelector('[data-testid="exp-file-warn"]')
      expect(warn).not.toBeNull()
      expect(warn!.textContent).toContain('1 个工程文件在重启后尚未重新确认路径')
      expect(warn!.textContent).toContain('可能记为 0')

      const goHomeBtn = ctx.root.querySelector('[data-testid="exp-go-home-btn"]') as HTMLButtonElement
      goHomeBtn.click()
      expect(h.push).toHaveBeenCalledWith({ name: 'home' })
    } finally {
      ctx.unmount()
    }
  })

  it('云端模式下隐藏回首页按钮并提示先切回本地模式', async () => {
    h.checkFiles.mockResolvedValueOnce([null, true])
    const ctx = mountTool({ cloudMode: true })
    await ctx.mount()
    try {
      const warn = ctx.root.querySelector('[data-testid="exp-file-warn"]')
      expect(warn).not.toBeNull()
      expect(warn!.textContent).toContain('切回本地模式')
      expect(ctx.root.querySelector('[data-testid="exp-go-home-btn"]')).toBeNull()
    } finally {
      ctx.unmount()
    }
  })

  it('存在已丢失文件时显示丢失文件的 0 大小提醒', async () => {
    h.checkFiles.mockResolvedValueOnce([false, true])
    const ctx = mountTool()
    await ctx.mount()
    try {
      const warn = ctx.root.querySelector('[data-testid="exp-file-warn"]')
      expect(warn).not.toBeNull()
      expect(warn!.textContent).toContain('有 1 个关联文件已找不到')
      expect(warn!.textContent).toContain('大小也将记为 0')
    } finally {
      ctx.unmount()
    }
  })

  it('全部文件已确认可打开时不显示警告横幅', async () => {
    h.checkFiles.mockResolvedValueOnce([true, true])
    const ctx = mountTool()
    await ctx.mount()
    try {
      expect(ctx.root.querySelector('[data-testid="exp-file-warn"]')).toBeNull()
    } finally {
      ctx.unmount()
    }
  })

  it('导出结果含 0 大小文件时 toast 提示数量；全部非 0 时不附带 0 大小提示', async () => {
    h.checkFiles.mockResolvedValueOnce([null, true])
    h.fileSizes.mockResolvedValueOnce([0, 1024])
    const ctx = mountTool()
    await ctx.mount()
    try {
      const exportBtn = Array.from(ctx.root.querySelectorAll('button')).find(b => b.textContent?.includes('选择位置并导出'))!
      exportBtn.click()
      await vi.waitFor(() => {
        const toast = ctx.root.querySelector('.toast')
        expect(toast?.textContent).toContain('已导出（0 笔账 · 2 个文件关联，1 个文件大小记为 0）')
      })

      h.fileSizes.mockResolvedValueOnce([512, 1024])
      exportBtn.click()
      await vi.waitFor(() => {
        const toast = ctx.root.querySelector('.toast')
        expect(toast?.textContent).toBe('已导出（0 笔账 · 2 个文件关联）')
      })
    } finally {
      ctx.unmount()
    }
  })

  it('checkAvailability 乱序返回或路径已变更时不会用旧结果覆盖新状态', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const filesStore = useLocalFilesStore()
    filesStore.files = {
      1: [{ id: 101, order_id: 1, file_name: 'a.clip', file_path: 'D:\\ext\\old.clip', added_at: '' }]
    }

    const older = deferred<(boolean | null)[]>()
    const newer = deferred<(boolean | null)[]>()
    h.checkFiles
      .mockReturnValueOnce(older.promise)
      .mockReturnValueOnce(newer.promise)

    const pOld = filesStore.checkAvailability([{ id: 101, file_path: 'D:\\ext\\old.clip' }])
    const pNew = filesStore.checkAvailability([{ id: 101, file_path: 'D:\\ext\\old.clip' }])

    newer.resolve([true])
    await pNew
    expect(filesStore.availability[101]).toBe(true)

    older.resolve([null])
    await pOld
    expect(filesStore.availability[101]).toBe(true)

    // 路径已重指后，旧路径检查返回不得覆盖当前状态
    const stalePath = deferred<(boolean | null)[]>()
    h.checkFiles.mockReturnValueOnce(stalePath.promise)
    const pPath = filesStore.checkAvailability([{ id: 101, file_path: 'D:\\ext\\old.clip' }])
    filesStore.files = {
      1: [{ id: 101, order_id: 1, file_name: 'new.clip', file_path: 'D:\\ext\\new.clip', added_at: '' }]
    }
    stalePath.resolve([false])
    await pPath
    expect(filesStore.availability[101]).toBe(true)
  })
})
