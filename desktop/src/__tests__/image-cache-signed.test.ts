import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { createApp } from 'vue'
import { useImageCacheStore } from '../stores/imageCache'
import { useAuthStore } from '../stores/auth'
import { saveFile } from '../bridge/files'
import CachedImg from '../components/home/CachedImg.vue'

const db = vi.hoisted(() => ({
  rows: new Map<string, string>(),
  select: vi.fn(async () => Array.from(db.rows, ([url, file_path]) => ({ url, file_path }))),
  execute: vi.fn(async (_sql: string, [url, path]: string[]) => { db.rows.set(url, path) })
}))
vi.mock('../bridge', () => ({ isDesktop: () => true }))
vi.mock('../bridge/db', () => ({ openLocalDb: async () => db }))
vi.mock('../bridge/files', () => ({
  cacheDir: async () => '/cache',
  saveFile: vi.fn(),
  deleteCacheFile: vi.fn()
}))
vi.mock('@tauri-apps/api/core', () => ({ convertFileSrc: (path: string) => 'asset:' + path }))

const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
const getImage = vi.fn(async () => new Response(png, { headers: { 'Content-Type': 'image/png' } }))
const base = 'https://example.test/uploads/references/1/art.png'

function openWindow(id: number) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const auth = useAuthStore(pinia)
  auth.token = 'sample'
  auth.artist = { id, name: '画师', subdomain: null, qqNumber: '10001' }
  return pinia
}

beforeEach(() => {
  db.rows.clear()
  getImage.mockClear()
  vi.mocked(saveFile).mockClear()
  vi.stubGlobal('fetch', getImage)
})
afterEach(() => { vi.unstubAllGlobals() })

it('同画师的签名轮换合并并发，重启读取磁盘缓存，首次请求仍使用完整 URL', async () => {
  const pinia = openWindow(1)
  const cache = useImageCacheStore(pinia)
  const [a, b] = await Promise.all([cache.resolve(base + '?sig=a'), cache.resolve(base + '?sig=b')])
  expect(a).toBeTruthy()
  expect(a).toBe(b)
  expect(getImage).toHaveBeenCalledExactlyOnceWith(base + '?sig=a', { redirect: 'error', credentials: 'omit' })
  expect([...db.rows.keys()].every(key => !key.includes('sig='))).toBe(true)
  const next = openWindow(1)
  const root = document.createElement('div')
  const app = createApp(CachedImg, { url: base + '?sig=c' }).use(next)
  app.mount(root)
  try {
    await vi.waitFor(() => expect(root.querySelector('img')?.getAttribute('src')).toBe(a))
    expect(getImage).toHaveBeenCalledOnce()
  } finally {
    app.unmount()
  }
})

it('不同账号、资源版本和来源各自隔离，本地模式不读云图', async () => {
  const pinia = openWindow(1)
  const cache = useImageCacheStore(pinia)
  const auth = useAuthStore(pinia)
  const first = await cache.resolve(base + '?v=1&sig=a')
  expect(first).toBeTruthy()
  expect(await cache.resolve(base + '?v=1&sig=b')).toBe(first)
  expect(await cache.resolve(base + '?v=2&sig=a')).not.toBe(first)
  expect(await cache.resolve(base.replace('example.', 'other.') + '?v=1&sig=a')).not.toBe(first)
  auth.artist = { ...auth.artist!, id: 2 }
  expect(await cache.resolve(base + '?v=1&sig=a')).not.toBe(first)
  expect(getImage).toHaveBeenCalledTimes(4)
  auth.enterLocalMode()
  expect(await cache.resolve(base + '?v=1&sig=a')).toBeNull()
  expect(getImage).toHaveBeenCalledTimes(4)
})

it('非 HTTPS 地址不请求、不落盘', async () => {
  const cache = useImageCacheStore(openWindow(1))
  expect(await cache.resolve(base.replace('https:', 'http:'))).toBeNull()
  expect(getImage).not.toHaveBeenCalled()
  expect(saveFile).not.toHaveBeenCalled()
})

it.each(['text/plain', 'image/svg+xml', ''])('不缓存未允许的类型 %s', async type => {
  const cache = useImageCacheStore(openWindow(1))
  getImage.mockResolvedValueOnce(new Response(png, { headers: { 'Content-Type': type } }))
  expect(await cache.resolve(base)).toBeNull()
  expect(saveFile).not.toHaveBeenCalled()
})

it('响应声明超限时不读取内容', async () => {
  const cache = useImageCacheStore(openWindow(1))
  const response = new Response(png, { headers: { 'Content-Type': 'image/png', 'Content-Length': '10485761' } })
  const read = vi.spyOn(response.body!, 'getReader')
  getImage.mockResolvedValueOnce(response)
  expect(await cache.resolve(base)).toBeNull()
  expect(read).not.toHaveBeenCalled()
  expect(saveFile).not.toHaveBeenCalled()
})

it('分块响应实际超限时取消下载，不登记缓存', async () => {
  const cache = useImageCacheStore(openWindow(1))
  const cancel = vi.fn()
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(png)
      controller.enqueue(new Uint8Array(10 * 1024 * 1024))
    },
    cancel
  })
  const response = new Response(stream, { headers: { 'Content-Type': 'image/png' } })
  const buffer = vi.spyOn(response, 'arrayBuffer').mockRejectedValue(new Error('禁止一次读完'))
  getImage.mockResolvedValueOnce(response)
  expect(await cache.resolve(base)).toBeNull()
  expect(buffer).not.toHaveBeenCalled()
  expect(cancel).toHaveBeenCalledOnce()
  expect(saveFile).not.toHaveBeenCalled()
  expect(db.rows.size).toBe(0)
})

it('未提供长度的分块响应在 10 MiB 边界保留完整内容', async () => {
  const cache = useImageCacheStore(openWindow(1))
  const size = 10 * 1024 * 1024
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(png)
      controller.enqueue(new Uint8Array(size - png.length - 1))
      controller.enqueue(new Uint8Array([42]))
      controller.close()
    }
  })
  getImage.mockResolvedValueOnce(new Response(stream, { headers: { 'Content-Type': 'Image/PNG; charset=binary' } }))
  expect(await cache.resolve(base)).toBeTruthy()
  expect(saveFile).toHaveBeenCalledOnce()
  const bytes = vi.mocked(saveFile).mock.calls[0][1]
  expect(bytes.byteLength).toBe(size)
  expect(bytes.subarray(0, png.length)).toEqual(png)
  expect(bytes[size - 1]).toBe(42)
})
