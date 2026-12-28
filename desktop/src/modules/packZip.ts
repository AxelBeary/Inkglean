// 模块包的 zip 编解码（v0.4）：单独一层，便于在 vitest 里做「组包 → 解包 → 验包」往返测试。
// 只搬字节与条目白名单，不落盘、不弹框（那些在 packIo.ts）。
import {
  PACK_ALLOWED_NAMES, PACK_ENTRY_NAME, PACK_MANIFEST_NAME, PACK_META_NAME, utf8Decode,
  PACK_MAX_MANIFEST_BYTES, PACK_MAX_ENTRY_BYTES, PACK_MAX_META_BYTES
} from './pack'
import type { PackMeta } from './pack'
import type { Entry, FileEntry } from '@zip.js/zip.js'

/** F0019: 逐件体积上限（与 pack.ts/验包同口径）。F0019 复核返工：上限必须在**解压前**按 zip 中央目录
 *  声明的 uncompressedSize 判，否则压缩炸弹已解压进内存/OOM 后才抛，检查形同虚设。 */
const UNPACKED_CAPS: Record<string, number> = {
  [PACK_MANIFEST_NAME]: PACK_MAX_MANIFEST_BYTES,
  [PACK_ENTRY_NAME]: PACK_MAX_ENTRY_BYTES,
  [PACK_META_NAME]: PACK_MAX_META_BYTES
}

const MAX_PACK_ENTRIES = 6

export interface ReadPackZipResult {
  files: Record<string, Uint8Array>
  /** 包里的全部条目名（含目录与多余件），供上层提示/排障 */
  names: string[]
}

/** 组 zip：三件固定（manifest.json / panel.js / pack.json），明确 DEFLATE */
export async function buildPackZip(
  manifestText: string,
  entryCode: string,
  meta: PackMeta
): Promise<Uint8Array> {
  const { TextReader, Uint8ArrayWriter, ZipWriter } = await import('@zip.js/zip.js/lib/zip-core-native.js')
  const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false })
  await writer.add(PACK_MANIFEST_NAME, new TextReader(manifestText), { level: 6 })
  await writer.add(PACK_ENTRY_NAME, new TextReader(entryCode), { level: 6 })
  await writer.add(PACK_META_NAME, new TextReader(JSON.stringify(meta, null, 2) + '\n'), { level: 6 })
  return await writer.close()
}

/** 先预检目录，再按条目限制流式解压并校验 CRC。 */
export async function readPackZip(bytes: Uint8Array): Promise<ReadPackZipResult> {
  const { Uint8ArrayReader, ZipReader } = await import('@zip.js/zip.js/lib/zip-core-native.js')
  const { withBoundedZipRead } = await import('../tools/zipConfig')
  return withBoundedZipRead(async () => {
    const reader = new ZipReader(new Uint8ArrayReader(bytes), { strictness: 'strict', useWebWorkers: false })
    try {
      const entries: Entry[] = []
      for await (const entry of reader.getEntriesGenerator()) {
        if (entries.length >= MAX_PACK_ENTRIES) {
          throw new Error('模块包条目过多（只允许 manifest.json / panel.js / pack.json 三件）')
        }
        entries.push(entry)
      }
      const names = entries.map(entry => entry.filename)
      const files: Record<string, Uint8Array> = Object.create(null)
      const allowed: FileEntry[] = []
      for (const entry of entries) {
        if (entry.directory) continue
        if (!PACK_ALLOWED_NAMES.includes(entry.filename)) {
          files[entry.filename] = new Uint8Array(0)
        } else {
          allowed.push(entry)
        }
      }
      // 保留多余条目的占位，交给 verifyPack 报错；整个包都不需要解压。
      if (Object.keys(files).length > 0) return { files, names }

      for (const entry of allowed) {
        const size = entry.uncompressedSize
        if (!Number.isSafeInteger(size) || size < 0 || size > UNPACKED_CAPS[entry.filename]) {
          throw new Error(`${entry.filename} 声明解压后体积异常（${size} 字节），已在解压前拒绝`)
        }
        // 模块包原先只支持 STORE 和 DEFLATE，且不加密。
        if (entry.encrypted || (entry.compressionMethod !== 0 && entry.compressionMethod !== 8)) {
          throw new Error(`${entry.filename} 使用了不支持的 ZIP 压缩或加密格式`)
        }
        await entry.getData(new WritableStream(), { checkOverlappingEntryOnly: true })
      }

      for (const entry of allowed) {
        const output = new Uint8Array(entry.uncompressedSize)
        let offset = 0
        await entry.getData(new WritableStream<Uint8Array>({
          write(chunk) {
            if (chunk.length > output.length - offset) throw new Error('ZIP 实际解压后体积超限')
            output.set(chunk, offset)
            offset += chunk.length
          }
        }), { checkCrc32: true })
        if (offset !== output.length) throw new Error('ZIP 实际解压后体积与声明不符')
        files[entry.filename] = output
      }
      return { files, names }
    } finally {
      await reader.close()
    }
  })
}

/** 诊断用：包内 pack.json 原文（读不到返 null），仅在排障文案里用 */
export function packMetaText(files: Record<string, Uint8Array>): string | null {
  const bytes = files[PACK_META_NAME]
  if (!bytes) return null
  return utf8Decode(bytes)
}
