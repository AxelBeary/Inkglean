// 图缓存层（本地核心环波7 · F5）：REQ-014 §F5 口径——平台图片首拉后存本地，下次打开免流量。
// 流程：按画师与资源地址查登记表 → 命中即 convertFileSrc（asset 协议，scope 限 $APPDATA/img-cache）；
// 未命中 → 网络拉 → 落盘 img-cache/<hash><ext> → 登记 → 返回 asset 地址。
// 并发去重（同 url 只拉一次）；一切失败返 null（调用方退为无图占位，不炸不吵）。
import { defineStore } from 'pinia'
import { ref } from 'vue'
import { convertFileSrc } from '@tauri-apps/api/core'
import { openLocalDb } from '../bridge/db'
import type { LocalDatabase } from '../bridge/db'
import { cacheDir, deleteCacheFile, saveFile } from '../bridge/files'
import { isDesktop } from '../bridge'
import { useAuthStore } from './auth'

/** 缓存条目上限（波15 淘汰口径）：超出按最旧淘汰，防缓存无限膨胀 */
export const MAX_CACHE_ENTRIES = 200

/** 签名随拉单刷新，不代表图片改变。保留来源、路径及资源版本等其他参数。 */
function imageKey(url: string, artistId: number): string | null {
  try {
    const resource = new URL(url)
    if (resource.protocol !== 'https:' || resource.username || resource.password) return null
    resource.searchParams.delete('sig')
    return `${artistId}:${resource.href}`
  } catch {
    return null
  }
}

// 与平台参考图上传口径一致。响应长度可缺失，也可能只反映压缩传输大小。
const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

async function downloadImage(url: string): Promise<Uint8Array | null> {
  const res = await fetch(url, { redirect: 'error', credentials: 'omit' })
  const type = res.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()
  const length = Number(res.headers.get('Content-Length'))
  if (!res.ok || !type || !IMAGE_TYPES.has(type) || length > MAX_IMAGE_BYTES || !res.body) {
    await res.body?.cancel()
    return null
  }
  const reader = res.body.getReader()
  let data = new Uint8Array(0)
  let used = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return used ? data.subarray(0, used) : null
      const next = used + value.byteLength
      if (next > MAX_IMAGE_BYTES) {
        await reader.cancel()
        return null
      }
      if (next > data.length) {
        const grown = new Uint8Array(Math.min(MAX_IMAGE_BYTES, Math.max(next, data.length * 2)))
        grown.set(data)
        data = grown
      }
      data.set(value, used)
      used = next
    }
  } finally {
    reader.releaseLock()
  }
}

/** url → 缓存文件名哈希（djb2，非加密用途，仅防重名） */
export function hashUrl(url: string): string {
  let h = 5381
  for (let i = 0; i < url.length; i++) {
    h = ((h << 5) + h + url.charCodeAt(i)) >>> 0
  }
  return h.toString(16)
}

/** url 扩展名（剥 query；非白名单扩展名一律落 .png 兜底） */
export function extOfUrl(url: string): string {
  const clean = url.split('?')[0]
  const i = clean.lastIndexOf('.')
  const ext = i > 0 ? clean.slice(i).toLowerCase() : ''
  return ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext) ? ext : '.png'
}

/** 判定缓存文件路径是否位于本机 cacheDir 内（防跨机导入旧 local_img_cache 路径失效） */
export function isPathWithinCacheDir(filePath: string, dir: string): boolean {
  if (!filePath || !dir) return false
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')
  const normFile = norm(filePath)
  const normDir = norm(dir)
  if (!normDir) return false
  const isWin = /^[a-zA-Z]:\//.test(normDir) || /^[a-zA-Z]:\//.test(normFile)
  const f = isWin ? normFile.toLowerCase() : normFile
  const d = isWin ? normDir.toLowerCase() : normDir
  return f.startsWith(`${d}/`)
}

export const useImageCacheStore = defineStore('desktop-image-cache', () => {
  const auth = useAuthStore()
  /** 资源键 → 本地文件路径（登记表内存镜像） */
  const registry = ref<Record<string, string>>({})
  const loaded = ref(false)
  /** 单飞门闩：并发 loadRegistry 共用同一次查库，失败清零允许重试（P2-20） */
  let loadingPromise: Promise<void> | null = null
  /** 并发去重：同一画师的同一资源在途只拉一次 */
  const inflight = new Map<string, Promise<string | null>>()

  type CacheRow = { url: string; file_path: string; fetched_at: string }

  /** F0035: 超限淘汰（文件+登记+内存镜像一起收口）。loadRegistry 与每次新落缓存后都调用，
   *  杜绝长会话内只靠首次加载淘汰、缓存无限膨胀。支持复用已查出的有序 rows 避免重复全表 SELECT。 */
  async function evictOverflow(db: LocalDatabase, prefetchedRows?: CacheRow[]): Promise<Set<string>> {
    const rows = prefetchedRows ?? await db.select<CacheRow[]>(
      'SELECT url, file_path, fetched_at FROM local_img_cache ORDER BY fetched_at ASC'
    )
    const overflow = rows.length - MAX_CACHE_ENTRIES
    const doomed = overflow > 0 ? rows.slice(0, overflow) : []
    const doomedUrls = new Set(doomed.map(r => r.url))
    for (const r of doomed) {
      try { await deleteCacheFile(r.file_path) } catch { /* 文件早不在：幂等跳过 */ }
      try { await db.execute('DELETE FROM local_img_cache WHERE url = $1', [r.url]) } catch { /* 登记删除失败：下次再试 */ }
    }
    if (doomedUrls.size > 0) {
      const next = { ...registry.value }
      for (const url of doomedUrls) delete next[url]
      registry.value = next
    }
    return doomedUrls
  }

  let generation = 0

  async function loadRegistry(): Promise<void> {
    if (!isDesktop() || loaded.value) return
    if (loadingPromise) return loadingPromise
    const gen = generation
    const run = async (): Promise<void> => {
      try {
        const db = await openLocalDb()
        if (gen !== generation) return
        let currentCacheDir = ''
        try {
          currentCacheDir = await cacheDir()
        } catch {
          currentCacheDir = ''
        }
        if (gen !== generation) return
        // 按 fetched_at 升序（旧在前）：既供建镜像，又供超限淘汰从最旧下手（波15）
        const rows = await db.select<CacheRow[]>(
          'SELECT url, file_path, fetched_at FROM local_img_cache ORDER BY fetched_at ASC'
        )
        if (gen !== generation) return
        const foreignUrls = new Set<string>()
        if (currentCacheDir) {
          for (const r of rows) {
            if (typeof r.url === 'string' && typeof r.file_path === 'string' && !isPathWithinCacheDir(r.file_path, currentCacheDir)) {
              foreignUrls.add(r.url)
              try { await db.execute('DELETE FROM local_img_cache WHERE url = $1', [r.url]) } catch { /* 幂等跳过 */ }
            }
          }
        }
        if (gen !== generation) return
        const validRows = foreignUrls.size > 0 ? rows.filter(r => !foreignUrls.has(r.url)) : rows
        // F0035: 复用已查出的 rows 做淘汰，避免连续两次相同 SELECT
        const doomedUrls = await evictOverflow(db, validRows)
        if (gen !== generation) return
        const map: Record<string, string> = {}
        for (const r of validRows) {
          if (doomedUrls.has(r.url)) continue
          if (typeof r.url === 'string' && typeof r.file_path === 'string') map[r.url] = r.file_path
        }
        registry.value = map
        loaded.value = true
      } catch {
        // 登记表读失败：不置 loaded=true，允许后续请求自愈重试；当前退为「无缓存」行为
      }
    }
    const task: Promise<void> = run().finally(() => {
      if (loadingPromise === task) loadingPromise = null
    })
    loadingPromise = task
    return task
  }

  /** 失效单条缓存（img @error 时清除损坏/跨机失效登记，便于触发重拉，P1-17） */
  async function invalidate(url: string): Promise<void> {
    const artistId = auth.artist?.id
    if (!url || !isDesktop() || artistId == null) return
    const key = imageKey(url, artistId)
    if (!key) return
    const oldPath = registry.value[key]
    if (oldPath) {
      const next = { ...registry.value }
      delete next[key]
      registry.value = next
      try { await deleteCacheFile(oldPath) } catch { /* 文件不存在或已失效 */ }
    }
    try {
      const db = await openLocalDb()
      await db.execute('DELETE FROM local_img_cache WHERE url = $1', [key])
    } catch {
      /* 忽略库写入失败 */
    }
  }

  /** 重置内存登记镜像（旧备份无 prefs 原地重载时调用，避免命中导入前的陈旧镜像） */
  function reset(): void {
    generation += 1
    registry.value = {}
    loaded.value = false
    loadingPromise = null
    inflight.clear()
  }

  /** 解析可渲染地址：命中缓存→asset 地址；未命中→拉取+落盘+登记；失败返 null */
  function resolve(url: string): Promise<string | null> {
    const artistId = auth.artist?.id
    if (!url || !isDesktop() || !auth.loggedIn || artistId == null) return Promise.resolve(null)
    const key = imageKey(url, artistId)
    if (!key) return Promise.resolve(null)
    const gen = generation
    const stillCurrent = () => gen === generation && auth.loggedIn && auth.artist?.id === artistId
    const hit = registry.value[key]
    if (hit) return Promise.resolve(convertFileSrc(hit))
    const pending = inflight.get(key)
    if (pending) return pending
    const run = async (): Promise<string | null> => {
      try {
        await loadRegistry()
        if (!stillCurrent()) return null
        const rehit = registry.value[key]
        if (rehit) return convertFileSrc(rehit)
        const bytes = await downloadImage(url)
        if (!bytes || !stillCurrent()) return null
        const dir = await cacheDir()
        if (!stillCurrent()) return null
        const sep = dir.includes('\\') ? '\\' : '/'
        const filePath = `${dir}${sep}${artistId}-${hashUrl(key)}${extOfUrl(url)}`
        await saveFile(filePath, bytes)
        if (!stillCurrent()) return null
        const db = await openLocalDb()
        if (!stillCurrent()) return null
        await db.execute(
          `INSERT INTO local_img_cache (url, file_path, fetched_at) VALUES ($1, $2, $3)
           ON CONFLICT(url) DO UPDATE SET file_path=$2, fetched_at=$3`,
          [key, filePath, new Date().toISOString()]
        )
        if (!stillCurrent()) return null
        registry.value = { ...registry.value, [key]: filePath }
        // F0035: 新条目落库后就淘汰最旧的超额项，长会话内缓存也不会无限膨胀
        await evictOverflow(db)
        return stillCurrent() ? convertFileSrc(filePath) : null
      } catch {
        return null // 网络/落盘任何环节失败：无图占位，不吵
      }
    }
    const task: Promise<string | null> = run().finally(() => {
      if (inflight.get(key) === task) inflight.delete(key)
    })
    inflight.set(key, task)
    return task
  }

  return { registry, loaded, loadRegistry, resolve, invalidate, reset }
})
