import { createApp, type App } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ModuleFrame from '../components/home/ModuleFrame.vue'
import { MODULE_STORAGE_QUOTA_BYTES, parseManifest } from '../modules/manifest'

const { reportViolation } = vi.hoisted(() => ({ reportViolation: vi.fn() }))
vi.mock('../modules/store', () => ({ useModulesStore: () => ({ reportViolation }) }))
vi.mock('../stores/localLedger', () => ({ useLocalLedgerStore: () => ({}) }))
vi.mock('../stores/autoTime', () => ({ useAutoTimeStore: () => ({}) }))
vi.mock('../stores/auth', () => ({ useAuthStore: () => ({}) }))

const key = 'shihui-module-storage:storage-test'
let app: App
let host: HTMLElement
let token: string
const postMessage = vi.fn()
const source = { postMessage } as unknown as Window

function send(type: string, payload: unknown) {
  postMessage.mockClear()
  window.dispatchEvent(new MessageEvent('message', {
    source, origin: 'null', data: { id: 'req', type, payload: structuredClone(payload), token }
  }))
  return postMessage.mock.calls[0]?.[0]
}

beforeEach(() => {
  reportViolation.mockClear()
  host = document.createElement('div')
  const { manifest } = parseManifest(JSON.stringify({
    spec: '1.0', api: 'panel@1', minHost: '0.1.0', id: 'storage-test',
    name: 'Storage test', version: '0.1.0', entry: 'panel.js', data: { write: { own: true } }
  }))
  app = createApp(ModuleFrame, {
    entry: { dirName: 'storage-test', manifest, state: 'ok', reasons: [] }, code: ''
  })
  app.mount(host)
  const iframe = host.querySelector('iframe')!
  Object.defineProperty(iframe, 'contentWindow', { value: source })
  postMessage.mockClear()
  iframe.dispatchEvent(new Event('load'))
  token = postMessage.mock.calls[0][0].payload.token
})

afterEach(() => {
  app.unmount()
  vi.unstubAllGlobals()
  localStorage.removeItem(key)
  localStorage.removeItem('shihui-module-storage:other')
  localStorage.removeItem('host-pref')
})

describe('module private storage bridge', () => {
  it('round trips ordinary JSON in its namespace', () => {
    const payload = { palette: [{ color: '蓝' }], count: 2, enabled: false }
    expect(send('shihui/storage-write', payload)).toMatchObject({
      id: 'req', type: 'shihui/storage-write:req', payload: true, token
    })
    expect(send('shihui/storage-read', null)?.payload).toEqual(payload)
    expect(reportViolation).not.toHaveBeenCalled()
  })

  it('rejects shared references and preserves the previous write', () => {
    expect(send('shihui/storage-write', { color: 'blue' })?.payload).toBe(true)
    const color = { name: 'blue' }
    expect(send('shihui/storage-write', { primary: color, secondary: color })?.payload).toBe(false)
    expect(send('shihui/storage-read', null)?.payload).toEqual({ color: 'blue' })
    expect(reportViolation).toHaveBeenCalledExactlyOnceWith('storage-test')
  })

  it('rejects deeply nested JSON', () => {
    let payload: unknown = null
    for (let i = 0; i < 80; i++) payload = [payload]
    expect(send('shihui/storage-write', payload)?.payload).toBe(false)
    expect(localStorage.getItem(key)).toBeNull()
    expect(reportViolation).toHaveBeenCalledExactlyOnceWith('storage-test')
  })

  it('still checks the exact UTF-8 quota for multibyte JSON', () => {
    const charCount = Math.floor((MODULE_STORAGE_QUOTA_BYTES - 2) / 3)
    expect(send('shihui/storage-write', '蓝'.repeat(charCount))?.payload).toBe(true)
    expect(send('shihui/storage-write', '蓝'.repeat(charCount) + 'a')?.payload).toBe(false)
    expect(reportViolation).toHaveBeenCalledExactlyOnceWith('storage-test')
  })
})

it('保留宿主空间，重写同一项只计一次且超预算保留旧值', () => {
  localStorage.setItem('shihui-module-storage:other', 'a'.repeat(1024 * 1024))
  localStorage.setItem('host-pref', 'b'.repeat(512 * 1024))
  const value = 'c'.repeat(400 * 1024)
  expect(send('shihui/storage-write', value)?.payload).toBe(true)
  expect(send('shihui/storage-write', value)?.payload).toBe(true)
  expect(send('shihui/storage-write', 'd'.repeat(600 * 1024))?.payload).toBe(false)
  expect(send('shihui/storage-read', null)?.payload).toBe(value)
  expect(reportViolation).toHaveBeenCalledExactlyOnceWith('storage-test')
})

it('宿主存储确实已满时同样记账', () => {
  vi.stubGlobal('localStorage', {
    length: 0,
    setItem: () => { throw new DOMException('存储已满', 'QuotaExceededError') }
  })
  expect(send('shihui/storage-write', 'test')?.payload).toBe(false)
  expect(reportViolation).toHaveBeenCalledExactlyOnceWith('storage-test')
})
