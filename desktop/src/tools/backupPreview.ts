import { Uint8ArrayReader, ZipReader } from '@zip.js/zip.js/lib/zip-core-native.js'
import type { FileEntry } from '@zip.js/zip.js'
import { withBoundedZipRead } from './zipConfig'

/** base64 → Uint8Array（分块防栈溢出） */
export function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes
}

/** SQLite 主库第一页头 16 字节魔数（合法库必然以它开头） */
const SQLITE_HEADER_MAGIC = 'SQLite format 3\0'

/**
 * 校验 base64 载荷确为 SQLite 主库（审计 #22 条目 2）
 *
 * 导入是「替换」策略：`saveFile(dbPath, ...)` 走 Rust `fs::write`，先 truncate 再写，
 * 一旦包里的 `local.db` 其实不是 SQLite（导出中断/被改后缀/传错文件/截断），
 * 本地账本会被一份打不开的文件原地换掉——而替换前那份自动备份本身也可能不可靠。
 * 所以坏包必须在**动手之前**判出来，这与本文件既有的「入参校验先行」纪律一致。
 *
 * 只解前 24 个 base64 字符（=16 字节），不把整库（上限 100MB）解码进内存。
 * 空文件/短文件按非法处理：0 字节虽被 SQLite 视作「新库」，但作为备份它一定意味着丢数据。
 */
export function hasSqliteHeader(dbB64: string): boolean {
  if (!dbB64) return false
  let bytes: Uint8Array
  try {
    bytes = b64ToBytes(dbB64.slice(0, 24))
  } catch {
    // 非法 base64（atob 抛 InvalidCharacterError）＝载荷不可用，按坏包处理
    return false
  }
  if (bytes.length < 16) return false
  return String.fromCharCode(...bytes.slice(0, 16)) === SQLITE_HEADER_MAGIC
}

export interface BackupPreview {
  ok: boolean
  /** 不合法时的原因（页面展示） */
  reason: string
  /** 包内 local.db 的 base64（替换用） */
  dbB64: string | null
  /** 包内设置快照（可空） */
  prefs: Record<string, string> | null
  /** 包内文件清单条数（可空；用于导入后提示） */
  manifestCount: number | null
}

// 与 Rust BACKUP_READ_LIMIT 对齐：导出使用 STORE，能读入的原生备份解包后仍在此限额内。
const BACKUP_EXPANDED_LIMIT = 100 * 1024 * 1024
// 备份包只应有 local.db / prefs.json / manifest.json 三件（加少量目录条目）；
// 在解析中央目录前先数条目，避免百万空条目在预算生效前撑爆渲染进程。
const MAX_BACKUP_ENTRIES = 16

/** 只读 EOCD 的 total entries，不解析条目；找不到/zip64 交给 ZipReader 按坏包处理。 */
export function countZipEntries(bytes: Uint8Array): number {
  const min = Math.max(0, bytes.length - 65_557)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let i = bytes.length - 22; i >= min; i--) {
    if (view.getUint32(i, true) !== 0x06054b50) continue
    const count = view.getUint16(i + 10, true)
    // 0xFFFF 表示 zip64 或条目溢出；备份包不该出现，按超限拒绝。
    return count === 0xffff ? Number.MAX_SAFE_INTEGER : count
  }
  return 0
}

export const INVALID_PREFS = '备份包内的设置格式无效，已拒绝导入'

/** 与 dumpLocalPrefs 的导出契约一致：空对象可清空设置，其他内容必须逐项合法。 */
export function isPreferenceSnapshot(value: unknown): value is Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  return Object.entries(value).every(([key, item]) =>
    (key.startsWith('shihui-') || key.startsWith('huiyue_')) && typeof item === 'string'
  )
}

export function failedBackupPreview(reason: string): BackupPreview {
  return { ok: false, reason, dbB64: null, prefs: null, manifestCount: null }
}

class ExpandedBackupLimitError extends Error {
  constructor(entryName: string) {
    super(`备份包解压后超过大小上限（${entryName}）`)
  }
}

async function readEntry(entry: FileEntry, budget: { remaining: number }): Promise<Uint8Array> {
  if (entry.encrypted || (entry.compressionMethod !== 0 && entry.compressionMethod !== 8)) {
    throw new Error(`备份包条目使用不支持的压缩或加密格式（${entry.filename}）`)
  }
  const declared = entry.uncompressedSize
  if (!Number.isSafeInteger(declared) || declared < 0 || declared > budget.remaining) {
    throw new ExpandedBackupLimitError(entry.filename)
  }
  await entry.getData(new WritableStream(), { checkOverlappingEntryOnly: true })
  const chunks: Uint8Array[] = []
  let size = 0
  await entry.getData(new WritableStream<Uint8Array>({
    write(chunk) {
      if (chunk.byteLength > budget.remaining) {
        chunks.length = 0
        throw new ExpandedBackupLimitError(entry.filename)
      }
      budget.remaining -= chunk.byteLength
      size += chunk.byteLength
      chunks.push(chunk)
    }
  }), { checkCrc32: true })
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

function encodeBase64(bytes: Uint8Array): string {
  const parts: string[] = []
  // 每个非末尾块字节数为 3 的倍数，避免中间出现 base64 padding。
  const blockSize = 3 * 8192
  for (let offset = 0; offset < bytes.length; offset += blockSize) {
    parts.push(btoa(String.fromCharCode(...bytes.subarray(offset, offset + blockSize))))
  }
  return parts.join('')
}

async function readOptionalJson(entry: FileEntry | null, budget: { remaining: number }): Promise<unknown> {
  if (!entry) return null
  try {
    return JSON.parse(new TextDecoder('utf-8', { ignoreBOM: true }).decode(await readEntry(entry, budget)))
  } catch (error) {
    // 清单解析失败可跳过；已有设置文件却读不到有效快照时由调用方拒绝整包。
    if (error instanceof ExpandedBackupLimitError) throw error
    return null
  }
}

/** 替换前预检：只读取已知条目，按实际解压字节共用同一份预算。 */
export async function inspectBackup(zipB64: string, expandedLimit = BACKUP_EXPANDED_LIMIT): Promise<BackupPreview> {
  let bytes: Uint8Array
  try {
    bytes = b64ToBytes(zipB64)
  } catch {
    return failedBackupPreview('备份包打不开（文件损坏或不是 zip）')
  }
  const entryCount = countZipEntries(bytes)
  if (entryCount > MAX_BACKUP_ENTRIES) {
    return failedBackupPreview(`备份包条目过多（${entryCount} > ${MAX_BACKUP_ENTRIES}），已拒绝导入`)
  }
  return withBoundedZipRead(async () => {
    let reader: { close(): Promise<void> } | null = null
    try {
      const zipReader = new ZipReader(new Uint8ArrayReader(bytes), { strictness: 'strict', useWebWorkers: false })
      reader = zipReader
      let dbFile: FileEntry | null = null
      let prefsFile: FileEntry | null = null
      let manifestFile: FileEntry | null = null
      let seen = 0
      for await (const entry of zipReader.getEntriesGenerator()) {
        seen += 1
        if (seen > MAX_BACKUP_ENTRIES) {
          return failedBackupPreview(`备份包条目过多（>${MAX_BACKUP_ENTRIES}），已拒绝导入`)
        }
        if (entry.directory) continue
        if (entry.filename === 'local.db') dbFile = entry
        else if (entry.filename === 'prefs.json') prefsFile = entry
        else if (entry.filename === 'manifest.json') manifestFile = entry
      }
      if (!dbFile) return failedBackupPreview('不是有效的拾绘备份包（缺少 local.db）')

      const budget = { remaining: expandedLimit }
      const db = await readEntry(dbFile, budget)
      if (String.fromCharCode(...db.subarray(0, 16)) !== SQLITE_HEADER_MAGIC) {
        return failedBackupPreview('包内 local.db 不是有效的 SQLite 数据库（文件头不符），已拒绝导入')
      }
      // 仅缺少设置文件才是保留本机偏好的旧包，显式 null、坏 JSON 等不能按旧包放行。
      let prefs: BackupPreview['prefs'] = null
      if (prefsFile) {
        const snapshot = await readOptionalJson(prefsFile, budget)
        if (!isPreferenceSnapshot(snapshot)) return failedBackupPreview(INVALID_PREFS)
        prefs = snapshot
      }
      const manifest = await readOptionalJson(manifestFile, budget)
      return {
        ok: true,
        reason: '',
        dbB64: encodeBase64(db),
        prefs,
        manifestCount: Array.isArray(manifest) ? manifest.length : null
      }
    } catch (error) {
      return failedBackupPreview(error instanceof ExpandedBackupLimitError
        ? error.message
        : '备份包打不开（文件损坏或不是 zip）')
    } finally {
      if (reader) {
        try { await reader.close() } catch { /* 忽略关闭异常 */ }
      }
    }
  })
}
