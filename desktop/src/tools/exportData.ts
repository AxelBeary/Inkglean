// 本地数据导出（本地核心环波9）：REQ-014「数据迁移与备份」口径——
// 数据包（zip）＝SQLite 数据库 + 本地设置 + 文件清单 manifest.json；
// 不包含：平台缓存图片（登录重新拉）、工程文件本体（画师自行搬运，只记路径）。
// 触发纯手动，不主动提醒；导入（替换策略）下一波。
import { localDbPath, readBackupB64, exportSaveB64, fileSizes, checkpointWalForBackup } from '../bridge'
import { isDesktop } from '../bridge'
import { b64ToBytes } from './backupPreview'
import type { LocalFile } from '../stores/localFiles'
import type { LocalOrder } from '../stores/localLedger'

import { version as APP_VERSION } from '../../package.json'
export { APP_VERSION }

/** manifest 文件条目（路径/大小/所属委托） */
export interface ManifestFile {
  path: string
  size: number
  client: string
  title: string
  added_at: string
}

/** 组 manifest（纯函数可测）：文件清单带所属委托（client/title 由 order_id 联查） */
export function buildManifest(files: LocalFile[], orders: LocalOrder[], sizes: number[]): ManifestFile[] {
  const byId = new Map<number, LocalOrder>()
  for (const o of orders) byId.set(o.id, o)
  return files.map((f, i) => {
    const o = byId.get(f.order_id)
    return {
      path: f.file_path,
      size: typeof sizes[i] === 'number' ? sizes[i] : 0,
      client: o?.client_name ?? '',
      title: o?.title ?? '',
      added_at: f.added_at
    }
  })
}

/** 本机会话广播和模块安装来源：不进备份，也不允许被旧备份覆盖或删除 */
export const NON_PORTABLE_PREF_KEYS: ReadonlySet<string> = new Set([
  'shihui-desktop-auth-changed',
  'shihui-module-packs-v1'
])

export const MODULE_PREFS_KEY = 'shihui-module-prefs-v1'

/** 只迁移用户设置。违规记录由本机维护，旧包里的同名字段一律忽略。 */
export function modulePreferences(raw: string | null, local?: string | null): string | null {
  function parse(value?: string | null): Record<string, unknown> {
    if (!value) return {}
    try {
      const parsed: unknown = JSON.parse(value)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
    } catch { /* 与模块 store 一样，损坏的记录按空值处理 */ }
    return {}
  }
  const { disabled, settings } = parse(raw)
  const { violations } = parse(local)
  const merged = JSON.stringify({ disabled, settings, violations })
  return merged === '{}' ? null : merged
}

/** 导出时的本地设置快照（布局偏好/关闭行为/工具草稿/本地模式等，shihui- 与 huiyue_ 前缀键；排除本机记录） */
export function dumpLocalPrefs(storage: Storage): Record<string, string> {
  const out: Record<string, string> = {}
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i)
    if (!key || NON_PORTABLE_PREF_KEYS.has(key)) continue
    if (key.startsWith('shihui-') || key.startsWith('huiyue_')) {
      const raw = storage.getItem(key)
      const v = key === MODULE_PREFS_KEY ? modulePreferences(raw) : raw
      if (v !== null) out[key] = v
    }
  }
  return out
}

export interface ExportResult {
  ok: boolean
  /** 保存成功时为落盘路径；取消为 'cancelled'；失败为 '' */
  path: string
  counts: { orders: number; files: number }
  /** manifest 中大小记为 0 的文件数（含重启后未重新确认的外部工程或已丢失文件） */
  zeroSizeFiles: number
}

/** 快照自足性断言（纯函数可测，审计 #22 条目 1）：
 *  包内只装 local.db 本体、不含 -wal/-shm 边车，因此折叠后边车仍非 0 字节就意味着
 *  有已提交内容留在边车里进不了备份——宁可中止让用户重试，也不出「成功但缺最近数据」的包。 */
export function assertBackupSnapshotSelfContained(walBytesAfterCheckpoint: number): void {
  if (walBytesAfterCheckpoint > 0) {
    throw new Error(
      `本地数据库仍有 ${walBytesAfterCheckpoint} 字节未并入主库文件（其他窗口占用着写入日志），` +
      '备份已中止以免产出缺最近数据的快照；请先收起悬浮窗后重试'
    )
  }
}

async function buildBackupPackage(
  files: LocalFile[],
  orders: LocalOrder[]
): Promise<{ blob: Blob; zeroSizeFiles: number }> {
  const dbPath = await localDbPath()
  // 审计 #22 条目 1：读文件前先做 WAL checkpoint，并校验边车确已归零
  assertBackupSnapshotSelfContained(await checkpointWalForBackup())
  const dbB64 = await readBackupB64(dbPath)
  const sizes = await fileSizes(files.map(f => f.file_path))
  const manifest = buildManifest(files, orders, sizes)
  const zeroSizeFiles = manifest.reduce((n, item) => n + (item.size > 0 ? 0 : 1), 0)

  const { BlobWriter, TextReader, Uint8ArrayReader, ZipWriter } = await import('@zip.js/zip.js/lib/zip-core-native.js')
  const writer = new ZipWriter(new BlobWriter('application/zip'), { useWebWorkers: false })
  await writer.add('local.db', new Uint8ArrayReader(b64ToBytes(dbB64)), { level: 0 })
  await writer.add('manifest.json', new TextReader(JSON.stringify(manifest, null, 2)), { level: 0 })
  await writer.add('prefs.json', new TextReader(JSON.stringify(dumpLocalPrefs(localStorage), null, 2)), { level: 0 })
  await writer.add('export-info.json', new TextReader(JSON.stringify({
    exporter: '拾绘桌面版',
    version: APP_VERSION,
    exportedAt: new Date().toISOString(),
    note: '数据包含本地数据库/设置/文件清单；工程文件本体不在包内（清单内是路径）；平台缓存图片不含（登录重新拉）'
  }, null, 2)), { level: 0 })
  return { blob: await writer.close(), zeroSizeFiles }
}

/** 打数据包（波10 抽出）：返回 zip Blob，供导入前静默自动备份使用；
 *  对话框导出走 `buildBackupPackage`（额外回传 zeroSizeFiles 计数）。
 *  波2 DSK-02：库文件改走 readBackupB64（100MB 通道）——本地库含头像 base64 可超 5MB，
 *  旧的 readFileB64（5MB 上限，本为头像单件设）撑大后导出/备份双双失效。 */
export async function buildBackupBlob(files: LocalFile[], orders: LocalOrder[]): Promise<Blob> {
  const { blob } = await buildBackupPackage(files, orders)
  return blob
}

/** 备份包文件名：拾绘备份-YYYYMMDD.zip（导出对话框默认名；用户经系统对话框确认落点，可改名） */
export function backupFileName(now = new Date()): string {
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
  return `拾绘备份-${stamp}.zip`
}

/** 导入前「替换前自动备份」文件名（波2 DSK-03）：拾绘备份-替换前-YYYYMMDD-HHMMSS.zip。
 *  自动备份静默落「我的文档\拾绘\backups\」，无对话框确认；旧口径只按天命名，同一天导入两次
 *  第二次会静默覆写第一次的备份。加时分秒后同日多次导入各留一份（人手操作不可能同秒两次）。 */
export function importBackupFileName(now = new Date()): string {
  const d = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
  const t = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`
  return `拾绘备份-替换前-${d}-${t}.zip`
}

/** 执行导出：打包 zip → 壳侧原生「另存为」→ 落盘。
 *  S5B（GHSA Claim6 之后）：对话框跑在 Rust 侧，渲染层只递「建议文件名 + 数据」，
 *  落点由用户在 OS 对话框选定、不回传渲染层入参——自选目录（如 D:\拾绘导出）恢复可用，
 *  且渲染层被攻破也伪造不了「用户已选」。失败口径：抛由页面接住落 toast */
export async function runExport(files: LocalFile[], orders: LocalOrder[]): Promise<ExportResult> {
  if (!isDesktop()) return { ok: false, path: '', counts: { orders: 0, files: 0 }, zeroSizeFiles: 0 }

  const { blob, zeroSizeFiles } = await buildBackupPackage(files, orders)
  const counts = { orders: orders.length, files: files.length }

  const { savedPath } = await exportSaveB64(backupFileName(), new Uint8Array(await blob.arrayBuffer()))
  if (!savedPath) return { ok: false, path: 'cancelled', counts, zeroSizeFiles }
  return { ok: true, path: savedPath, counts, zeroSizeFiles }
}
