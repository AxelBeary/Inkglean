import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { localDaysLeft } from '../components/home/localGlance'
import { useImageCacheStore } from '../stores/imageCache'
import { useAuthStore } from '../stores/auth'

const dbMock = vi.hoisted(() => ({
  select: vi.fn(async () => [{ url: '1:https://x.test/a.png', file_path: '/cache/a.png', fetched_at: '2026-12-20T00:00:00Z' }]),
  execute: vi.fn(async () => undefined)
}))

vi.mock('../bridge', () => ({ isDesktop: () => true }))
vi.mock('../bridge/db', () => ({ openLocalDb: async () => dbMock }))
vi.mock('../bridge/files', () => ({
  cacheDir: async () => '/cache',
  saveFile: vi.fn(),
  deleteCacheFile: vi.fn()
}))
vi.mock('@tauri-apps/api/core', () => ({ convertFileSrc: (path: string) => 'asset:' + path }))

describe('Desktop Audit Wave 2 回归（2026-12-23）', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    dbMock.select.mockClear()
    dbMock.execute.mockClear()
  })

  it('localDaysLeft 复用 band.ts 校验，拒绝 2026-02-31 滚月脏日期并容忍前后空白', () => {
    expect(localDaysLeft('2026-02-31')).toBeNull()
    expect(localDaysLeft('   ')).toBeNull()
    const now = new Date()
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    expect(localDaysLeft(` ${today} `)).toBe(0)
  })

  it('imageCache 首次加载命中缓存只查一次 local_img_cache（消除重复 SELECT）', async () => {
    const auth = useAuthStore()
    auth.token = 'tok'
    auth.artist = { id: 1, name: '画师', subdomain: null, qqNumber: '10001' }
    const cache = useImageCacheStore()

    const resolved = await cache.resolve('https://x.test/a.png')
    expect(resolved).toBe('asset:/cache/a.png')
    expect(dbMock.select).toHaveBeenCalledTimes(1)
  })
})
