import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useModulesStore } from '../modules/store'
import { canAccessView } from '../modules/viewData'
import manifest from '../../src-tauri/sample-module/mood-weather/manifest.json?raw'
import panel from '../../src-tauri/sample-module/mood-weather/panel.js?raw'

const id = 'mood-weather'

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

it.each([
  { hasPack: false, originalManifest: true, originalEntry: true, official: true },
  { hasPack: true, originalManifest: true, originalEntry: true, official: false },
  { hasPack: false, originalManifest: false, originalEntry: true, official: false },
  { hasPack: false, originalManifest: true, originalEntry: false, official: false }
])('扫描来源按磁盘记录和内嵌内容判断 %o', async ({ hasPack, originalManifest, originalEntry, official }) => {
  const manifestText = originalManifest ? manifest : manifest + ' '
  const entryCode = originalEntry ? panel : panel + ' '
  const invoke = vi.fn(async (cmd: string, args?: { withSource?: boolean }) => {
    switch (cmd) {
      case 'desktop_list_module_dirs': return [id]
      case 'desktop_read_module_manifest':
        return args?.withSource ? { text: manifestText, hasPack, matchesSample: originalManifest } : manifestText
      case 'desktop_read_module_entry':
        return args?.withSource ? { text: entryCode, hasPack, matchesSample: originalEntry } : entryCode
      default: throw new Error(cmd)
    }
  })
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  const store = useModulesStore()
  await store.scan()
  const entry = store.entries[0]
  expect(entry.state).toBe('ok')
  expect(store.entryCodes[id]).toBe(entryCode)
  expect(canAccessView('ledger', entry.manifest!.source)).toBe(official)
  if (hasPack) expect(store.sourceOf(entry)).toBe('edited')
})

it('违规账本保存失败时当前会话先停用该模块', () => {
  const store = useModulesStore()
  vi.stubGlobal('localStorage', {
    length: 0,
    setItem: () => { throw new DOMException('存储已满', 'QuotaExceededError') }
  })
  expect(store.reportViolation(id)).toBe(true)
  expect(store.stateOf({ dirName: id, manifest: null, state: 'ok', reasons: [] })).toBe('disabled')
})

it('入口文件读失败时不保留官方来源', async () => {
  const invoke = vi.fn(async (cmd: string) => {
    if (cmd === 'desktop_list_module_dirs') return [id]
    if (cmd === 'desktop_read_module_manifest') return { text: manifest, hasPack: false, matchesSample: true }
    throw new Error('缺少入口')
  })
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke })
  const store = useModulesStore()
  await store.scan()
  const entry = store.entries[0]
  expect(entry.state).toBe('invalid')
  expect(entry.manifest?.source).toBe('external')
  expect(store.entryCodes[id]).toBeUndefined()
})
