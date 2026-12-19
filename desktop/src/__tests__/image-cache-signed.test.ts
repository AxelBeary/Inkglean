import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { createApp } from 'vue'
import { useImageCacheStore } from '../stores/imageCache'
import { useAuthStore } from '../stores/auth'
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

const getImage = vi.fn(async () => new Response('image'))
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
  vi.stubGlobal('fetch', getImage)
})
afterEach(() => { vi.unstubAllGlobals() })

it('同画师的签名轮换合并并发，重启读取磁盘缓存，首次请求仍使用完整 URL', async () => {
  const pinia = openWindow(1)
  const cache = useImageCacheStore(pinia)
  const [a, b] = await Promise.all([cache.resolve(base + '?sig=a'), cache.resolve(base + '?sig=b')])
  expect(a).toBeTruthy()
  expect(a).toBe(b)
  expect(getImage).toHaveBeenCalledExactlyOnceWith(base + '?sig=a')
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
