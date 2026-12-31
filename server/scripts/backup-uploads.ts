#!/usr/bin/env node
// ============================================
// uploads 定时备份脚本（R-6，审计批E，2026-08-11）
//
// 背景：审计 R-6 ① —— 所有作品/参考图/交付文件（uploads/）无备份，磁盘/容器损坏即全部丢失。
// 本脚本把 UPLOAD_DIR 打包为 tar.gz 到 data/backups/uploads-<ISO时间>.tar.gz，
// 与 backup-db.ts（DB 快照）互补，构成「DB + 文件」完整备份对。
//
// 方案：Node 原生 zlib + 自定义 tar 流写入（ustar 格式），零新依赖：
//       - 文件按需流式读入，不把整个 uploads 载入内存（交付文件单文件可达 50MB）
//       - 含 .recycle-bin（回收站内仍是用户数据，恢复窗口内应一并备份）
//
// 用法：npm run backup:uploads      （容器 cron 每日执行）
//       环境变量：UPLOAD_DIR / BACKUP_DIR（默认值见下，容器内由 compose 注入 UPLOAD_DIR）
//
// 保留策略：备份目录内只保留最近 2 份（按文件名排序，删最旧），防磁盘撑爆（2026-08-11 用户拍板：uploads 2 份 / DB 3 份）。
// ============================================
import { constants, createWriteStream, existsSync, lstatSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'fs'
import { mkdtemp, open, rename, rm } from 'fs/promises'
import { createGzip } from 'zlib'
import { pipeline } from 'stream/promises'
import { Readable } from 'stream'
import { resolve, dirname, join, relative } from 'path'
import { fileURLToPath } from 'url'
import { resolveBackupDir } from '../src/shared/backup-paths.js'

// 仓库根目录：只用于「本地开发没设 env」时的兜底。编译产物在 dist/scripts，比源码 scripts/ 深一层，
// 所以容器内路径一律不从 ROOT 推（见下面 BACKUP_DIR）。
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const DB_PATH = process.env.DB_PATH || resolve(ROOT, 'data/commission.db')
// 默认相对 cwd（与 app.ts 的 UPLOAD_DIR 默认口径一致）；容器内由 compose 注入 UPLOAD_DIR=/app/uploads
const UPLOAD_DIR = resolve(process.env.UPLOAD_DIR || './uploads')
// U044：备份目录口径统一取 shared/backup-paths.ts（BACKUP_DIR 优先，默认 <数据目录>/backups），
// 与 backup-db.ts、健康检查 checkBackup() 同一份事实源。
// 2026-12-05 修复：此前是 resolve(ROOT,'data/backups')——预编译后 ROOT 变成 /app/server，
// 容器内上传备份会去写 /app/server/data/backups 并撞 EACCES（实测已复现）。
const BACKUP_DIR = resolveBackupDir(dirname(DB_PATH))
const KEEP = 2 // 2026-08-11 拍板：uploads 留存 2 份

/**
 * 递归收集 uploadDir 下全部文件相对路径（正斜杠归一，排序保证归档可复现）
 * 含 .recycle-bin——回收站内仍是用户数据（30 天恢复窗口），备份应一并覆盖
 */
export function listUploadFiles(uploadDir: string): string[] {
  const files: string[] = []
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isSymbolicLink()) continue
      const full = join(dir, e.name)
      if (e.isDirectory()) walk(full)
      else if (e.isFile()) files.push(relative(uploadDir, full).replace(/\\/g, '/'))
    }
  }
  walk(uploadDir)
  return files.sort()
}

/** ustar 长路径拆分：>100 字节的路径把前半段放入 prefix（≤155），尾部保留在 name（≤100） */
function tarNameFields(relPath: string): { name: string; prefix: string } {
  if (Buffer.byteLength(relPath, 'utf8') <= 100) return { name: relPath, prefix: '' }
  if (Buffer.byteLength(relPath, 'utf8') > 255) {
    throw new Error(`文件相对路径过长，无法打包: ${relPath}`)
  }
  const parts = relPath.split('/')
  for (let i = 1; i < parts.length; i++) {
    const name = parts.slice(i).join('/')
    const prefix = parts.slice(0, i).join('/')
    if (Buffer.byteLength(name, 'utf8') <= 100 && Buffer.byteLength(prefix, 'utf8') <= 155) {
      return { name, prefix }
    }
  }
  throw new Error(`文件相对路径无法按 ustar 分段: ${relPath}`)
}

/**
 * 512 字节 ustar 文件头（mode/uid/gid 固定、mtime 取源文件）。
 * checksum 是「整个 512 字节头」的字节和（八进制），其中 checksum 字段自身按 8 个空格计入，
 * 因此求和必须等 typeflag(156)/magic(257)/version(263)/prefix(345) 全部落位后再算。
 * 2026-09-05 修复（9/5 文档系统交叉审计 F-01）：原先先算和再写这四个字段，
 * 导致每个头校验和都漏算它们的字节，Windows 自带 tar 报 Unrecognized archive format 而日志仍记 BACKUP_OK。
 */
function tarHeader(name: string, prefix: string, size: number, mtimeSec: number): Buffer {
  const buf = Buffer.alloc(512)
  buf.write(name, 0, 100, 'utf8')
  buf.write('0000644\0', 100, 8, 'utf8')
  buf.write('0000000\0', 108, 8, 'utf8')
  buf.write('0000000\0', 116, 8, 'utf8')
  buf.write(size.toString(8).padStart(11, '0'), 124, 12, 'utf8')
  buf.write(mtimeSec.toString(8).padStart(11, '0'), 136, 12, 'utf8')
  buf.write('        ', 148, 8, 'utf8') // 先留空再算 checksum（规范要求字段内全空格）
  buf.write('0', 156, 1, 'utf8') // typeflag: '0' = 普通文件
  buf.write('ustar\0', 257, 6, 'utf8')
  buf.write('00', 263, 2, 'utf8')
  buf.write(prefix, 345, 155, 'utf8')
  let sum = 0
  for (let i = 0; i < 512; i++) sum += buf[i]
  buf.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'utf8')
  return buf
}

/** 逐个文件产出 tar 条目 + 结尾两个全零块（tar 结束标记） */
async function* generateTarEntries(uploadDir: string, fileList: string[]): AsyncGenerator<Buffer> {
  for (const rel of fileList) {
    const abs = join(uploadDir, rel)
    // 目录枚举后条目可能被替换。仅打开普通文件，并在首次读取前核对同一文件。
    const source = lstatSync(abs, { bigint: true })
    if (!source.isFile()) throw new Error(`Backup source changed before opening: ${rel}`)
    const file = await open(abs, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    try {
      // Use the same descriptor for metadata and content. Bytes appended during
      // backup must never spill past the entry size declared in the tar header.
      const st = await file.stat({ bigint: true })
      if (!st.isFile() || source.dev !== st.dev || source.ino !== st.ino) {
        throw new Error(`Backup source changed while opening: ${rel}`)
      }
      if (st.size > 0o77777777777n) throw new Error(`Backup source exceeds ustar size limit: ${rel}`)
      const size = Number(st.size)
      const { name, prefix } = tarNameFields(rel)
      yield tarHeader(name, prefix, size, Math.floor(Number(st.mtimeMs) / 1000))
      for (let offset = 0; offset < size;) {
        const chunk = Buffer.allocUnsafe(Math.min(64 * 1024, size - offset))
        const { bytesRead } = await file.read(chunk, 0, chunk.length, offset)
        if (bytesRead === 0) throw new Error(`Backup source was truncated: ${rel}`)
        offset += bytesRead
        yield chunk.subarray(0, bytesRead)
      }
      const after = await file.stat({ bigint: true })
      if (after.size !== st.size || after.mtimeNs !== st.mtimeNs || after.ctimeNs !== st.ctimeNs) {
        throw new Error(`Backup source changed while being archived: ${rel}`)
      }
      const pad = (512 - (size % 512)) % 512
      if (pad > 0) yield Buffer.alloc(pad)
    } finally {
      await file.close()
    }
  }
  yield Buffer.alloc(1024)
}

/** 生成 uploads tar.gz 归档，返回文件数与归档字节数 */
export async function createUploadsArchive(uploadDir: string, dstPath: string): Promise<{ files: number; bytes: number }> {
  const fileList = listUploadFiles(uploadDir)
  // Keep incomplete output off the restore and retention file lists.
  const tempDir = await mkdtemp(join(dirname(dstPath), '.uploads-backup-'))
  const tempPath = join(tempDir, 'archive.tar.gz')
  try {
    await pipeline(
      Readable.from(generateTarEntries(uploadDir, fileList)),
      createGzip(),
      createWriteStream(tempPath)
    )
    const bytes = statSync(tempPath).size
    await rename(tempPath, dstPath)
    return { files: fileList.length, bytes }
  } finally {
    await rm(tempDir, { recursive: true, force: true })
  }
}

/** 保留策略：只留最近 KEEP 份 uploads 归档（文件名 ISO 时间序 = 字典序） */
export function pruneUploadsBackups(backupDir: string, keep: number): void {
  const baks = readdirSync(backupDir)
    .filter(f => f.startsWith('uploads-') && f.endsWith('.tar.gz'))
    .sort()
  while (baks.length > keep) {
    unlinkSync(join(backupDir, baks.shift()!))
  }
}

/** 执行一次备份：打包 + 轮转，返回归档路径/大小/文件数 */
export async function backupUploads(opts: { uploadDir: string; backupDir: string }): Promise<{ path: string; size: number; files: number }> {
  mkdirSync(opts.backupDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const dst = join(opts.backupDir, `uploads-${stamp}.tar.gz`)
  const result = await createUploadsArchive(opts.uploadDir, dst)
  pruneUploadsBackups(opts.backupDir, KEEP)
  return { path: dst, size: result.bytes, files: result.files }
}

async function main(): Promise<void> {
  if (!existsSync(UPLOAD_DIR)) {
    throw new Error(`上传目录不存在: ${UPLOAD_DIR}`)
  }
  const result = await backupUploads({ uploadDir: UPLOAD_DIR, backupDir: BACKUP_DIR })
  process.stdout.write(`BACKUP_OK ${result.path} (${result.size} bytes, ${result.files} files)\n`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(err => {
    console.error('BACKUP_FAILED', (err as Error).message)
    process.exit(1)
  })
}
