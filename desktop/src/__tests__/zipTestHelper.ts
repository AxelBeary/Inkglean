import {
  TextReader,
  TextWriter,
  Uint8ArrayReader,
  Uint8ArrayWriter,
  ZipReader,
  ZipWriter
} from '@zip.js/zip.js/lib/zip-core-native.js'
import { b64ToBytes } from '../tools/backupPreview'

export interface ZipTestEntry {
  name: string
  text?: string
  bytes?: Uint8Array
  base64?: string
  directory?: boolean
}

export async function makeZipBytes(
  entries: ZipTestEntry[],
  opts: { level?: number } = {}
): Promise<Uint8Array> {
  const writer = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false })
  const level = opts.level ?? 0
  for (const entry of entries) {
    if (entry.directory) {
      await writer.add(entry.name, undefined, { directory: true })
    } else if (entry.bytes !== undefined) {
      await writer.add(entry.name, new Uint8ArrayReader(entry.bytes), { level })
    } else if (entry.base64 !== undefined) {
      await writer.add(entry.name, new Uint8ArrayReader(b64ToBytes(entry.base64)), { level })
    } else {
      await writer.add(entry.name, new TextReader(entry.text ?? ''), { level })
    }
  }
  return await writer.close()
}

export async function makeZipBase64(
  entries: ZipTestEntry[],
  opts: { level?: number } = {}
): Promise<string> {
  const bytes = await makeZipBytes(entries, opts)
  const parts: string[] = []
  const block = 3 * 8192
  for (let i = 0; i < bytes.length; i += block) {
    parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + block))))
  }
  return parts.join('')
}

export async function readZipText(bytes: Uint8Array, name: string): Promise<string> {
  const reader = new ZipReader(new Uint8ArrayReader(bytes), { useWebWorkers: false })
  try {
    const entries = await reader.getEntries()
    const target = entries.find(e => !e.directory && e.filename === name)
    if (!target || target.directory) throw new Error(`Missing zip entry: ${name}`)
    return await target.getData(new TextWriter())
  } finally {
    await reader.close()
  }
}
