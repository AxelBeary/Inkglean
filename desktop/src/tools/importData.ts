// 数据导入（本地核心环波10）：REQ-014「数据迁移与备份」进口件——
// 策略＝替换（不合并、不逐条核对）；有本地数据时先自动备份为「拾绘备份-替换前-日期-时分秒.zip」；
// 工程文件关联恢复复用 F1 既有机制：原路径还在即直接可用，不在了走「重新指路」。
// F0040: fileSizes 用于覆写前复查 -wal/-shm 边车是否真的清干净
import { closeLocalDb, localDbPath, saveFile, shihuiHome, importReadB64, fileSizes } from '../bridge'
import type { ImportReadOutcome } from '../bridge'
import { isDesktop } from '../bridge'
import { broadcastCloseAllDb, broadcastUnfreezeAllDb, restoreBackupDb, validateBackupDb } from '../bridge/db'
import { holdTimerWrites } from '../stores/timer'
import type { LocalFile } from '../stores/localFiles'
import type { LocalOrder } from '../stores/localLedger'
import { buildBackupBlob, dumpLocalPrefs, importBackupFileName, MODULE_PREFS_KEY, modulePreferences, NON_PORTABLE_PREF_KEYS } from './exportData'

import { b64ToBytes, failedBackupPreview, hasSqliteHeader, inspectBackup, INVALID_PREFS, isPreferenceSnapshot } from './backupPreview'
import type { BackupPreview } from './backupPreview'
import { notifyBackupRestored } from './backupRestore'

export { b64ToBytes, hasSqliteHeader }
export type { BackupPreview }

/** 在独立 worker 中预检，避免 ZIP 解析、解压和 JSON 解析阻塞主窗口。 */
export async function parseBackup(zipB64: string): Promise<BackupPreview> {
  try {
    const worker = new Worker(new URL('./backupPreview.worker.ts', import.meta.url))
    try {
      return await new Promise<BackupPreview>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('backup preview timeout')), 30_000)
        const finish = <T>(fn: (value: T) => void) => (value: T) => {
          clearTimeout(timer)
          fn(value)
        }
        worker.onmessage = (event: MessageEvent<BackupPreview>) => finish(resolve)(event.data)
        worker.onerror = (event) => finish(reject)(event)
        worker.onmessageerror = (event) => finish(reject)(event)
        worker.postMessage(zipB64)
      })
    } finally {
      worker.terminate()
    }
  } catch {
    // Worker 构造失败/被 CSP 拦/超时：回退主线程预检。inspectBackup 仍有条目数、
    // 解压预算与 SQLite 头校验，不会因为回退而放宽安全边界。
    try {
      return await inspectBackup(zipB64)
    } catch {
      return failedBackupPreview('无法读取备份包，请重试')
    }
  }
}

/** 只替换导出范围内的设置。先释放变更项的空间，避免原样数据因配额或回滚失败而丢失。 */
export function restorePrefs(prefs: Record<string, string>, storage: Storage, mode: 'import' | 'rollback' = 'import'): void {
  if (!isPreferenceSnapshot(prefs)) throw new Error(INVALID_PREFS)
  const current = dumpLocalPrefs(storage)
  let failed = false
  // 导入遇错立即停止，回滚时则尽量救回其余各项。
  function apply(change: () => void) {
    try {
      change()
    } catch (error) {
      if (mode === 'import') throw error
      failed = true
    }
  }
  for (const [key, value] of Object.entries(current)) {
    if (key === MODULE_PREFS_KEY || NON_PORTABLE_PREF_KEYS.has(key)) continue
    if (prefs[key] !== value) apply(() => storage.removeItem(key))
  }
  // 混合键不先删除，确保配额写入失败也不能丢失本机违规记录。
  const local = storage.getItem(MODULE_PREFS_KEY)
  const merged = modulePreferences(prefs[MODULE_PREFS_KEY], local)
  if (local !== merged) {
    if (merged === null) apply(() => storage.removeItem(MODULE_PREFS_KEY))
    else apply(() => storage.setItem(MODULE_PREFS_KEY, merged))
  }
  for (const [key, value] of Object.entries(prefs)) {
    if (key === MODULE_PREFS_KEY || NON_PORTABLE_PREF_KEYS.has(key)) continue
    if (current[key] !== value) apply(() => storage.setItem(key, value))
  }
  if (failed) throw new Error('原设置未完全恢复')
}

// 仅豁免已知的空状态。新增字段或未知键保守按用户偏好保护，不在导入时重做各 store 的归一化。
const emptyPreferences: Record<string, Record<string, unknown>> = {
  'shihui-desktop-prefs-v1': { hidden: [], mount: 'plain', torn: [], focus: false, fontSize: 16, theme: 'auto', mainView: 'todo' },
  [MODULE_PREFS_KEY]: { disabled: [], settings: {} }
}

function isDefaultPreference(key: string, raw: string): boolean {
  if (key === 'shihui-onboarded-v1') return raw === '1'
  if (key === 'shihui-desktop-close-behavior-v1') return raw === 'quit'
  const defaults = emptyPreferences[key]
  if (!defaults) return false
  try {
    const fields: unknown = JSON.parse(raw)
    return fields !== null && typeof fields === 'object' && !Array.isArray(fields) &&
      Object.entries(fields).every(([field, stored]) => JSON.stringify(stored) === JSON.stringify(defaults[field]))
  } catch {
    return false
  }
}

function hasTimerData(raw: string): boolean {
  try {
    const timer = JSON.parse(raw)
    return timer?.running === true || timer?.acc > 0
  } catch {
    return false // 无法加载的计时记录与计时器自身一样按空值处理
  }
}

/** 只列会被清除或改写的本地内容；无设置的旧包、默认偏好和新加的数据均不冲突。 */
export function preferenceConflicts(prefs: BackupPreview['prefs'], storage: Storage): string[] {
  if (!prefs) return []
  const conflicts = new Set<string>()
  for (const [key, value] of Object.entries(dumpLocalPrefs(storage))) {
    const incoming = key === MODULE_PREFS_KEY ? modulePreferences(prefs[key]) : prefs[key]
    if (value === incoming || isDefaultPreference(key, value)) continue
    if (key === 'shihui-desktop-timer-v1') {
      if (hasTimerData(value)) conflicts.add('手动计时')
    } else if (key === 'huiyue_receipt_draft' || key === 'huiyue_price_card_draft') {
      conflicts.add('工具草稿')
    } else if (key.startsWith('shihui-module-')) {
      conflicts.add('模块数据与偏好')
    } else {
      conflicts.add('本地偏好')
    }
  }
  return [...conflicts]
}

/** 「是否有本地数据」判定入参（波2 DSK-08）：不再只看 orders，档案/模板/工时任一有数据即算「有」 */
export interface LocalDataParts {
  orders: number
  files: number
  hasProfile: boolean
  templates: number
  timeLogDays: number
}

/** 是否有本地数据（纯函数可测）：旧口径 `orders.length > 0` 漏判——无账目但有档案/模板/工时者
 *  会被无备份、无二次确认地整库覆写清空。扩展为五类任一有数据即触发强制二次确认 + 自动备份。 */
export function hasLocalData(p: LocalDataParts): boolean {
  return p.orders > 0 || p.files > 0 || p.hasProfile || p.templates > 0 || p.timeLogDays > 0
}

export interface ImportResult {
  ok: boolean
  reason: string
  /** 自动备份落盘路径（无本地数据时为空串） */
  backupPath: string
}

/** 悬浮窗 label → 人话名（中止导入时告诉用户是哪一个没响应） */
function floatingNameOf(label: string): string {
  switch (label) {
    case 'floating-timer': return '计时器'
    case 'floating-today-todo': return '今日待办'
    case 'floating-deadline': return '截稿倒计时'
    default: return label
  }
}

/** 执行导入（替换）：跨窗关连接 → 有本地数据先备份 → 检查边车 → 恢复设置 → 原生恢复。
 *  hasLocal：调用方按 DSK-08 全量判定（数据库记录或将被替换的本地内容）后传入；
 *  缺省回退旧口径（orders/files 任一非空）以兼容既有调用。
 *  调用方在之后须重载各 store（loaded 复位 + loadAll）让界面吃到新数据。 */
/** 模块级导入互斥锁：避免用户切页重进后并发启动两笔导入互相解冻或竞态覆写库 */
let importInFlight = false

export async function runImport(
  files: LocalFile[],
  orders: LocalOrder[],
  preview: BackupPreview,
  hasLocal?: boolean
): Promise<ImportResult> {
  // 入参校验先行（坏包在哪都报坏包，不被环境检查吞原因）
  const dbB64 = preview.dbB64
  if (!preview.ok || !dbB64) return { ok: false, reason: preview.reason || '备份包无效', backupPath: '' }
  // 审计 #22 条目 2：runImport 可被直接调用（preview 由调用方构造），覆写前再自证一次文件头——
  // 校验必须在「自动备份 + 关连接 + 清边车 + 覆写」之前，坏包一个字节都不该碰本地库
  if (!hasSqliteHeader(dbB64)) {
    return { ok: false, reason: '包内 local.db 不是有效的 SQLite 数据库（文件头不符），已拒绝导入', backupPath: '' }
  }
  if (preview.prefs !== null && !isPreferenceSnapshot(preview.prefs)) {
    return { ok: false, reason: INVALID_PREFS, backupPath: '' }
  }
  if (!isDesktop()) return { ok: false, reason: '导入仅在桌面壳内可用', backupPath: '' }

  if (importInFlight) {
    return { ok: false, reason: '已有导入正在进行中，请等待当前导入完成后再试', backupPath: '' }
  }
  importInFlight = true
  let freezeRequestId: string | undefined
  try {
    // Validate the exact payload we will write, before touching the live DB or its sidecars.
    try {
      await validateBackupDb(dbB64)
    } catch {
      return { ok: false, reason: '无法验证备份数据库：结构不兼容、文件损坏或校验超时，已取消导入', backupPath: '' }
    }

    // ② 替换库（DSK-09 / #22-2）：先跨窗广播关所有连接并要求逐窗回执。
    //    F0039: 握手必须排在自动备份之前——备份走 checkpointWalForBackup 要 PRAGMA checkpoint，
    //    悬浮窗还持连接时它先失败（"备份已中止"），导入直接挂；且关连接必须在覆写前完成。
    //    有任何悬浮窗没在超时内回执就中止——句柄未释放时覆写轻则失败、重则脏库。此时本地库一个字节都没动。
    freezeRequestId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
    const closeReport = await broadcastCloseAllDb(freezeRequestId)
    if (closeReport.missing.length > 0) {
      const names = closeReport.missing.map(floatingNameOf).join('、')
      return {
        ok: false,
        reason: `悬浮窗（${names}）未响应关闭请求，已取消导入以免损坏本地数据；请稍后重试，或先贴回悬浮窗`,
        backupPath: ''
      }
    }
    await closeLocalDb()

    // ① 有本地数据 → 自动备份（REQ：万一后悔可恢复；静默落「我的文档\拾绘\backups\」）
    //    DSK-08：判定扩展为五类任一有数据；DSK-03：文件名带时分秒防同日二次导入静默覆写。
    const needBackup = hasLocal ?? (orders.length > 0 || files.length > 0)
    let backupPath = ''
    if (needBackup) {
      const blob = await buildBackupBlob(files, orders)
      const home = await shihuiHome()
      const sep = home.includes('\\') ? '\\' : '/'
      backupPath = `${home}${sep}backups${sep}${importBackupFileName()}`
      await saveFile(backupPath, new Uint8Array(await blob.arrayBuffer()))
      // F0039: 备份里 checkpointWalForBackup 会通过 openLocalDb 重开连接，覆写前必须再关一次
      await closeLocalDb()
    }

    // ③ 在触碰偏好前提示未合并的边车。原生恢复命令持锁后会独立复查。
    const dbPath = await localDbPath()
    let sidecarBytes: number[]
    try {
      sidecarBytes = await fileSizes([`${dbPath}-wal`, `${dbPath}-shm`, `${dbPath}-journal`])
    } catch {
      // F0040: 连字节数都读不到 → 无法证明边车已清，保守中止
      return { ok: false, reason: '无法确认本地库边车已清理，已取消导入以免旧 WAL 污染新库；请稍后重试', backupPath }
    }
    if (sidecarBytes.some(n => typeof n === 'number' && n > 0)) {
      return {
        ok: false,
        reason: '本地库 -wal/-shm/-journal 边车未清理干净，已取消导入以免旧日志污染新库；请关闭悬浮窗后重试',
        backupPath
      }
    }
    // ④ 设置先行。写库是最后的提交点，失败时用内存中的原值补偿，不依赖是否有自动备份。
    let original: Record<string, string> | undefined
    // 确认和自动备份完成后才隔离心跳。旧包不替换设置，不干预计时。
    const releaseTimer = preview.prefs ? holdTimerWrites() : null
    let committed = false
    let reason = '设置写入失败，数据库未替换'
    try {
      if (preview.prefs) {
        original = dumpLocalPrefs(localStorage)
        restorePrefs(preview.prefs, localStorage)
      }
      reason = '数据库写入失败'
      await restoreBackupDb(dbB64)
      committed = true
    } catch {
      if (original) {
        try {
          restorePrefs(original, localStorage, 'rollback')
          reason += '，原设置已恢复'
        } catch {
          reason += '，原设置未完全恢复'
        }
      }
      if (backupPath) reason += '。\n替换前备份：' + backupPath
      return { ok: false, reason, backupPath }
    } finally {
      releaseTimer?.(committed)
    }

    // 库和设置已经提交，通知失败不能回滚设置或让用户重复导入。
    if (preview.prefs && !notifyBackupRestored(backupPath)) {
      return { ok: true, reason: '已导入，请重启拾绘以刷新数据', backupPath }
    }

    return { ok: true, reason: '', backupPath }
  } finally {
    try {
      if (freezeRequestId) await broadcastUnfreezeAllDb(freezeRequestId)
    } finally {
      importInFlight = false
    }
  }
}

/** 选备份包并读回字节（S5B 合并件）：壳侧原生「打开文件」对话框选任意位置文件 →
 *  Rust 侧读字节回传（100MB 限额在 Rust 判定），取消返回 null。
 *  旧口径「JS 对话框选路 → readBackupB64(path)」把用户手选的任意路径交回 path-命令，
 *  会被 S5 白名单根拒掉个人目录之外的落点，且路径绕渲染层一圈——两头都是问题，废弃。
 *  返回的 path 仅供展示与预检（parseBackup 不依赖路径；导入校验在 SQLite 头那条属 #33 轨）。 */
export async function pickAndReadBackup(): Promise<ImportReadOutcome | null> {
  if (!isDesktop()) return null
  return await importReadB64([{ name: '拾绘备份包', extensions: ['zip'] }], '选择拾绘备份包')
}
