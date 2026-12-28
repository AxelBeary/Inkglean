// 本地数据层桥（本地核心环波1）：SQLite 单例连接 + 首启建表。
// 纪律：「仅存本机」数据的唯一持久化通道（F8 计时数据可导出范围同款口径，永不上传）；
// 逃生门同既有桥：纯浏览器环境抛 BridgeUnavailableError。
import { invoke } from '@tauri-apps/api/core'
import { listen, emit } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { isDesktop } from './env'
import { BridgeUnavailableError } from './errors'
import { fileSizes } from './files'
import schemaSql from './local-schema.sql?raw'

/** @tauri-apps/plugin-sql 的 Database 类型（动态 import，避免纯浏览器环境解析失败） */
export type LocalDatabase = Awaited<ReturnType<typeof loadDatabase>>

async function loadDatabase(path: string) {
  const { default: Database } = await import('@tauri-apps/plugin-sql')
  return Database.load(`sqlite:${path}`)
}

/** 建表（幂等）：local_orders ＝ F2 本地委托记账 / local_files ＝ F1 文件关联（只记路径不搬迁）
 *  / local_profile ＝ F6 画师本地档案（单行，id 恒 1）
 *  / local_templates ＝ F1a 工程文件模板绑定（title='' 为全局默认）
 *  / local_img_cache ＝ F5 图缓存登记（url → 本地文件，首拉后免流量）
 *  / local_time_log ＝ F8 自动识别按日累计（在画/离开/其他，仅存本机永不上传）
 *  / local_order_time ＝ F8 归属匹配（波11）：窗口标题↔委托，工时归单累计 */
const SCHEMA_STATEMENTS = schemaSql.split(';').map(stmt => stmt.trim()).filter(Boolean).map(stmt => stmt + ';')

export async function validateBackupDb(dataB64: string): Promise<void> {
  if (!isDesktop()) throw new BridgeUnavailableError('validateBackupDb')
  await invoke('desktop_validate_backup_db', { dataB64 })
}

let dbPromise: Promise<LocalDatabase> | null = null
/** 截稿投影在途请求；原生端在返回前关闭只读连接 */
const deadlineReads = new Set<Promise<Record<string, unknown>[]>>()
/** F0001: 在途关闭门闩。open 路径必须等它完成，杜绝「清空单例→await close」空窗里并发 open 留下未关闭连接 */
let closingDb: Promise<void> | null = null
/** P1-19: 跨窗导入冻结门闩——副窗回执关库后冻结重开，直到主窗完成覆写并广播解冻（或 30s 安全超时） */
let importFreezePromise: Promise<void> | null = null
let importFreezeRelease: (() => void) | null = null
let importFreezeTimer: ReturnType<typeof setTimeout> | null = null
let importFreezeRequestId: string | null = null
const DB_IMPORT_FREEZE_MAX_MS = 30_000

function freezeDbForImport(requestId: string): void {
  releaseDbImportFreeze()
  importFreezeRequestId = requestId
  importFreezePromise = new Promise<void>((resolve) => {
    importFreezeRelease = resolve
    importFreezeTimer = setTimeout(() => {
      releaseDbImportFreeze(requestId)
    }, DB_IMPORT_FREEZE_MAX_MS)
  })
}

function releaseDbImportFreeze(requestId?: string): void {
  if (requestId && importFreezeRequestId && importFreezeRequestId !== requestId) return
  if (importFreezeTimer) {
    clearTimeout(importFreezeTimer)
    importFreezeTimer = null
  }
  const release = importFreezeRelease
  importFreezeRelease = null
  importFreezePromise = null
  importFreezeRequestId = null
  release?.()
}

/** 本地数据库绝对路径（波9 导出用；与 openLocalDb 内部同源命令） */
export async function localDbPath(): Promise<string> {
  if (!isDesktop()) throw new BridgeUnavailableError('localDbPath')
  return await invoke<string>('desktop_local_db_path')
}

/** 关闭本地库连接并重置单例（波10 导入替换前必调：防开着旧连接覆写文件）。
 *  等待在途的截稿投影结束，并关闭读写连接；纯浏览器/未打开过：静默无事。 */
export async function closeLocalDb(): Promise<void> {
  if (!isDesktop()) return
  // F0001: 已在关闭中就直接等这一笔，杜绝两次 close 互相穿插
  if (closingDb) { await closingDb; return }
  const pending = dbPromise
  const pendingReads = [...deadlineReads]
  dbPromise = null
  // F0001: 先置门闩再 await close；open 路径见到门闩会等它完成，杜绝「清空单例→等待关闭」空窗里的并发重开
  const closing = (async () => {
    await Promise.allSettled([pending?.then(db => db.close()), ...pendingReads])
  })()
  closingDb = closing
  try {
    await closing
  } finally {
    if (closingDb === closing) closingDb = null
  }
}

/** 打开（单例）本地 SQLite；首启自动建表。失败即重置单例，下次调用重试 */
export function openLocalDb(): Promise<LocalDatabase> {
  if (!isDesktop()) return Promise.reject(new BridgeUnavailableError('openLocalDb'))
  if (importFreezePromise) return importFreezePromise.then(() => openLocalDb())
  // F0001: 跨窗关库握手进行中，先等旧连接真正关闭再重开，避免留下未关闭连接破坏覆写握手
  if (closingDb) return closingDb.then(() => openLocalDb())
  if (!dbPromise) {
    dbPromise = (async () => {
      const path = await invoke<string>('desktop_local_db_path')
      const db = await loadDatabase(path)
      for (const stmt of SCHEMA_STATEMENTS) await db.execute(stmt)
      return db
    })().catch((e) => {
      dbPromise = null // 失败不缓存，允许重试（首启目录竞态等自愈）
      throw e
    })
  }
  return dbPromise
}

/** 读取截稿投影；原生端固定查询和路径，不经 SQL 插件。 */
export function readLocalDeadlineOrders(): Promise<Record<string, unknown>[]> {
  if (!isDesktop()) return Promise.reject(new BridgeUnavailableError('readLocalDeadlineOrders'))
  if (importFreezePromise) return importFreezePromise.then(readLocalDeadlineOrders)
  if (closingDb) return closingDb.then(readLocalDeadlineOrders)
  const read = invoke<Record<string, unknown>[]>('desktop_local_deadline_orders')
    .finally(() => { deadlineReads.delete(read) })
  deadlineReads.add(read)
  return read
}

// 整库覆写前跨窗等待读取结束并逐窗回执；未回执时取消导入。

/** 跨窗口广播事件名：通知所有 webview（主窗 + 撕悬浮独立窗）关闭各自本地库连接或解冻导入锁 */
export const DB_CLOSE_ALL_EVENT = 'desktop-db-close-all'
/** 关连接回执事件名（悬浮窗关完连接后回发，payload={ requestId, label }） */
export const DB_CLOSE_ACK_EVENT = 'desktop-db-close-ack'

/** 等逐窗回执的上限；正常关一个连接是毫秒级，留足慢盘/忙窗余量 */
const DB_CLOSE_ACK_TIMEOUT_MS = 3000

/** 主窗最近一次发出的冻结 requestId，供 broadcastUnfreezeAllDb 精准配对解冻 */
let activeBroadcastFreezeId: string | null = null

export interface DbCloseAckReport {
  /** 收到广播却没在超时内回执、且仍然存活的悬浮窗户名（它可能还持有库句柄） */
  missing: string[]
}

/** 未回执清单（纯函数可测）：已消失的窗不算 missing——它不可能再持有句柄 */
export function missingAcks(
  expected: string[],
  acked: Iterable<string>,
  stillOpen: string[]
): string[] {
  const done = new Set(acked)
  const open = new Set(stillOpen)
  return expected.filter((label) => !done.has(label) && open.has(label))
}

/** 现存悬浮窗户名；命令不可用（旧壳/非桌面）返回空清单 */
async function floatingWindowLabels(): Promise<string[]> {
  return await invoke<string[]>('desktop_floating_window_labels')
}

/** 跨窗口广播解除导入冻结锁（导入完成或中止时必须在 finally 中调用，P1-19） */
export async function broadcastUnfreezeAllDb(explicitRequestId?: string): Promise<void> {
  const requestId = explicitRequestId ?? activeBroadcastFreezeId
  if (!explicitRequestId || activeBroadcastFreezeId === explicitRequestId) {
    activeBroadcastFreezeId = null
  }
  if (!isDesktop() || !requestId) return
  try {
    await emit(DB_CLOSE_ALL_EVENT, { action: 'unfreeze', requestId })
  } catch {
    /* 副窗设有 30s 安全超时兜底 */
  }
}

/** 跨窗口广播「关闭所有本地库连接」并等逐窗回执；返回未响应的悬浮窗清单。
 *  纯浏览器环境静默返回空清单（无壳层可握手）。任何握手异常按「未回执」保守上报，
 *  由导入侧中止——原子覆写保证中止不会损坏原库，但也不该在句柄未释放时硬上。 */
export async function broadcastCloseAllDb(explicitRequestId?: string): Promise<DbCloseAckReport> {
  if (!isDesktop()) return { missing: [] }
  let expected: string[]
  try {
    expected = await floatingWindowLabels()
  } catch {
    return { missing: [] } // 旧壳无此命令：维持既有 best-effort 口径（导入侧仍会清边车）
  }
  if (expected.length === 0) return { missing: [] }

  const requestId = explicitRequestId ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  activeBroadcastFreezeId = requestId

  const acked = new Set<string>()
  try {
    // 先挂监听再广播：ack 可能比 listen 的 Promise 解析还快，顺序反了会把回执漏掉
    let finish!: () => void
    const done = new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, DB_CLOSE_ACK_TIMEOUT_MS)
      finish = () => {
        clearTimeout(timer)
        resolve()
      }
    })
    const unlisten = await listen<{ requestId?: string; label?: string }>(
      DB_CLOSE_ACK_EVENT,
      (event) => {
        if (event.payload?.requestId !== requestId) return
        const label = event.payload.label
        if (typeof label !== 'string') return
        acked.add(label)
        if (expected.every((l) => acked.has(l))) finish()
      }
    )
    try {
      await emit(DB_CLOSE_ALL_EVENT, { requestId, freeze: true })
      await done
    } finally {
      unlisten()
    }
  } catch {
    return { missing: expected.filter((label) => !acked.has(label)) }
  }

  let stillOpen: string[]
  try {
    stillOpen = await floatingWindowLabels()
  } catch {
    // 复查失败：把未回执的都当仍存活（保守，宁可不导入）
    return { missing: expected.filter((label) => !acked.has(label)) }
  }
  return { missing: missingAcks(expected, acked, stillOpen) }
}

/** 删除本地库 -wal/-shm 边车（DSK-09 覆写前清场）：纯浏览器抛 BridgeUnavailableError。
 *  调用方须容错——连接干净关闭时 SQLite 本会自删边车，本命令兜底崩溃/强杀残留。 */
export async function deleteDbSidecar(): Promise<void> {
  if (!isDesktop()) throw new BridgeUnavailableError('deleteDbSidecar')
  await invoke('desktop_delete_db_sidecar')
}

/** 备份前置：把 WAL 里已提交的页折叠回主库并清空 -wal，返回折叠后边车字节数（审计 #22 条目 1）。
 *
 * why：数据包里只装 `local.db` 本体，**不含 -wal/-shm 边车**（导入侧 DSK-09 还要显式删边车）。
 * sqlx 默认以 WAL 打开 SQLite，未 checkpoint 的提交只存在于边车里——直接读主库文件出的快照
 * 会「导出成功却缺最近几笔」，且缺哪些毫无痕迹。
 *
 * 返回字节数而不是 void：TRUNCATE 在边车被其他连接的空闲读事务挡住时会 busy 并部分失败
 * （例如截稿悬浮窗正在读取），调用方据此拒绝出包，
 * 宁可让用户重试也不产出一份看着完整、实际缺数据的备份。 */
export async function checkpointWalForBackup(): Promise<number> {
  if (!isDesktop()) throw new BridgeUnavailableError('checkpointWalForBackup')
  const db = await openLocalDb()
  await db.execute('PRAGMA wal_checkpoint(TRUNCATE)')
  const path = await localDbPath()
  const [walSize] = await fileSizes([`${path}-wal`])
  return walSize ?? 0
}

// 模块级自注册监听：任何 import 本模块的 webview（主窗 + 撕悬浮三件）在桌面壳下自动挂监听——
// 收到广播即关本窗读写连接并等待截稿投影结束，再向主窗回执（#22-2）；解冻复用同一频道。
// 为保所有窗都在启动即挂上，main.ts 直接 import 本模块（悬浮窗不经过 localLedger 也照样有）。
// 纯浏览器/无事件能力静默跳过；模块单例只挂一次。
let closeListenerArmed = false
function armCloseListener(): void {
  if (closeListenerArmed || !isDesktop()) return
  closeListenerArmed = true
  void listen<{ requestId?: string; freeze?: boolean; action?: string } | null>(DB_CLOSE_ALL_EVENT, async (event) => {
    const requestId = event.payload?.requestId
    if (event.payload?.action === 'unfreeze') {
      releaseDbImportFreeze(requestId)
      return
    }
    // 副窗在收到导入冻结请求时先挂冻结门闩再关库，避免自动备份→覆写空窗里被定时器重开 SQLite
    let myLabel: string
    try { myLabel = getCurrentWindow().label } catch { myLabel = '' }
    if (event.payload?.freeze && typeof requestId === 'string' && myLabel.startsWith('floating-')) {
      freezeDbForImport(requestId)
    }
    await closeLocalDb()
    if (typeof requestId !== 'string') return // 旧广播无回执约定：关掉即可
    try {
      await emit(DB_CLOSE_ACK_EVENT, { requestId, label: myLabel || getCurrentWindow().label })
    } catch {
      // 回执发不出去：主窗按「未响应」处理并取消导入，原库不受影响
    }
  }).catch(() => { /* 无事件能力：静默，靠导入窗自身 closeLocalDb 兜底 */ })
}
armCloseListener()
