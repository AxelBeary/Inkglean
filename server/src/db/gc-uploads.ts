// ============================================
// 上传目录孤儿文件回收（2026-12-03 自 app.ts 抽出）
//
// 为什么抽件：app.ts 在「预编译后 WEB_DIST 解析错一层」急修（8376b105）后涨到 807 行，
// 撞 scripts/check-file-size.mjs 的 800 行硬线。按纪律「新巨型文件先拆分再合入」，
// 不得调高冻结值。这与 gc-database-ttl.ts（2026-11-28 同因抽出）是同一套做法。
//
// 职责：把「未被数据库任何 TEXT 列引用」的上传文件移入 .recycle-bin/YYYY-MM-DD/，
// 超期（30 天）的回收站日期子目录整体物理删除；删除一律走回收站，画师表为空时跳过。
//
// 260830 审计 M-1：本文件只保留**文件类**孤儿回收职责；埋点表/幂等键 TTL 清理已拆至
// gc-database-ttl.ts（与文件类早退解耦）。二者调用顺序（数据库侧在前）是防线，
// 见 app.ts 的启动与定时器注释——本文件不负责排序。
// ============================================
import { resolve, join, relative } from 'path'
import { existsSync, readdirSync, statSync, renameSync, rmdirSync, mkdirSync, rmSync } from 'fs'
import { readdir } from 'fs/promises'
import type { FastifyBaseLogger } from 'fastify'
import db from './connection.js'

/**
 * 创建孤儿文件回收器，返回带 in-flight 保护的 gcUploads。
 *
 * 并发保护语义（原 app.ts 注释，随实现一并迁移）：启动触发与 24h 定时器可能重叠
 * （上一轮尚未走完），in-flight 期间直接跳过本轮，否则两轮并发各按自己的快照判孤儿，
 * 可能对同一文件重复 rename/误判。
 *
 * 日志只依赖 info/warn 两个方法（FastifyBaseLogger 满足），抽件不改变任何日志文案与级别。
 */
export function createOrphanUploadGc(log: FastifyBaseLogger): () => Promise<void> {
  const RECYCLE_BIN = '.recycle-bin'
  // F0066: 改为 async——原实现虽经 setImmediate 延后启动，但整轮逐文件 stat/rename 全同步，
  // 海量文件时仍会长时间阻塞事件循环。下方文件循环每批处理让出一次事件循环（见 F0066 注释）。
  const gcUploadsPass = async () => {
    try {
      const UPLOAD_ROOT = resolve(process.env.UPLOAD_DIR || './uploads')
      if (!existsSync(UPLOAD_ROOT)) return

      // 安全检查：画师表为空 = 数据库异常（测试/损坏），跳过回收
      const artistCount = (db.prepare('SELECT COUNT(*) as c FROM artists').get() as { c: number }).c
      if (artistCount === 0) {
        log.warn('孤儿回收跳过：画师表为空（数据库可能异常）')
        return
      }

      // ── 黑名单动态扫描（P0-2 修复；P3-24 审计批E收敛）──
      // 历史：早期是「显式 collect 清单 + 动态全表扫描」双轨。R19 备注附图、v0.35 画风封面
      // 都是显式清单漏登记导致的误删事故；动态扫描已覆盖全部 TEXT 列，双轨功能重叠，
      // 显式清单成为纯维护负担（新增引用字段漏登记有误导风险）。审计 P3-24 拍板二选一，
      // 只保留覆盖更全的动态扫描——后续新增引用字段无需再登记。
      // 从「白名单允许删」反转为「黑名单禁止删」：遍历所有表所有 TEXT 列，
      // 凡是非空且带路径分隔符（/ 或 \\）的值都视为「DB 仍引用」——被引用则文件绝不回收。
      // 漏登记新表/新字段最多多留垃圾，绝不丢数据（两次事故教训：R19 备注附图、v0.35 画风封面）。
      // 黑名单判定需查的表：不维护清单，动态遍历 sqlite_master 全部业务表（排除 sqlite_% 系统表）。
      // U144：整轮扫描包进单个只读事务——
      // ① 此前每条 SELECT 各自开隐式事务，业务表/文本列一多就是几百次提交，启动时把主线程焊死；
      // ② 包住后整轮读到同一个快照：扫描中途若有写入落库，不会出现「A 表已见新引用、B 表还没见」
      //    的半截引用集，避免把刚落库的引用判成孤儿。
      // 事务只包扫描：后面的 stat/rename/删空目录是 I/O，不能长时间持有事务。
      const collectDbRefs = db.transaction((): Set<string> => {
        const refs = new Set<string>()
        const tableRows = db.prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
        ).all() as Array<{ name: string }>
        for (const t of tableRows) {
          const tableName = t.name.replace(/"/g, '""')
          const colRows = db.prepare(`PRAGMA table_info("${tableName}")`).all() as Array<{ name: string; type: string }>
          for (const c of colRows) {
            // 只扫文本类列（路径值必然 TEXT/CLOB；跳过 INTEGER/REAL 等）
            if (!/TEXT|CLOB/i.test(c.type)) continue
            const colName = c.name.replace(/"/g, '""')
            // U144：谓词下推——「值里含路径分隔符」压进 SQL 先过滤，别把整列值捞回 JS 再筛。
            // 注意源码里的 '\\' 是 JS 转义，SQL 看到的是单字符 '\'（SQLite 字符串字面量不处理
            // 反斜杠转义）；分隔符条件因此只在这里出现一次，JS 侧不再重复判 includes。
            // 路径一般较短；>512 字符的值（如长 JSON/正文）不可能是文件相对路径，跳过省内存。
            const pathRows = db.prepare(
              `SELECT DISTINCT "${colName}" AS v FROM "${tableName}"
               WHERE "${colName}" IS NOT NULL AND "${colName}" != ''
                 AND length("${colName}") <= 512
                 AND (instr("${colName}", '/') > 0 OR instr("${colName}", '\\') > 0)`
            ).all() as Array<{ v: unknown }>
            for (const r of pathRows) {
              if (typeof r.v === 'string') refs.add(r.v.replace(/\\/g, '/'))
            }
          }
        }
        return refs
      })

      // R-6（审计批E）：孤儿回收窗口 24h → 72h。
      // 复合炸弹：手工恢复旧 DB 备份后，备份时点之后新上传且已关联订单的文件在新 DB 里「无引用」，
      // 24h 窗口会把它们移入回收站。72h 给运维留出恢复后的关联核对窗口；超 72h 仍未引用的才是真孤儿。
      const MIN_AGE_MS = 72 * 60 * 60 * 1000
      const now = Date.now()
      let recycled = 0, freed = 0

      // 异步递归遍历上传目录（fs/promises.readdir），避免大目录同步阻塞主线程
      const files: string[] = []
      const directories: string[] = []
      const walk = async (dir: string): Promise<void> => {
        const entries = await readdir(dir, { withFileTypes: true })
        for (const e of entries) {
          // 跳过回收站目录，不参与 GC 扫描
          if (e.name === RECYCLE_BIN) continue
          const full = join(dir, e.name)
          if (e.isDirectory()) {
            await walk(full)
            directories.push(full)
          } else files.push(full)
        }
      }

      // 回收站日期子目录：.recycle-bin/YYYY-MM-DD/
      const dateStr = new Date().toISOString().slice(0, 10)
      const recycleBinDay = join(UPLOAD_ROOT, RECYCLE_BIN, dateStr)

      // 回收站 TTL（P2-4 验收「回收站超期删」）：超过 30 天的日期子目录整体物理删除，
      // 防回收站无限膨胀。30 天保留期 = 软删除后的恢复窗口（admin 清空接口仍可立即清）。
      const RECYCLE_TTL_MS = 30 * 24 * 60 * 60 * 1000
      const recycleRoot = join(UPLOAD_ROOT, RECYCLE_BIN)
      if (existsSync(recycleRoot)) {
        for (const e of readdirSync(recycleRoot, { withFileTypes: true })) {
          if (!e.isDirectory()) continue
          if (!/^\d{4}-\d{2}-\d{2}$/.test(e.name)) continue // 只认日期目录名，防误删
          const dirDate = new Date(e.name + 'T00:00:00')
          if (isNaN(dirDate.getTime())) continue
          if (Date.now() - dirDate.getTime() > RECYCLE_TTL_MS) {
            try {
              rmSync(join(recycleRoot, e.name), { recursive: true, force: true })
              log.info(`孤儿回收: 清理超期回收站目录 ${e.name}`)
            } catch (err) {
              log.warn({ err }, '孤儿回收: 清理超期回收站目录失败')
            }
          }
        }
      }

      await walk(UPLOAD_ROOT)
      let refs = collectDbRefs()
      let refsStale = false
      let skippedFiles = 0
      let processed = 0
      for (const absPath of files) {
        const rel = relative(UPLOAD_ROOT, absPath).replace(/\\/g, '/')
        // 让出后可能有新引用，只在准备回收候选文件时重新取快照。
        if (++processed % 200 === 0) {
          await new Promise<void>(resolveImmediate => setImmediate(resolveImmediate))
          refsStale = true
        }
        if (refs.has(rel)) continue
        try {
          // d3 P2: 单文件瞬时错误（walk 期间被外部删除/权限）跳过并计数，不中止整轮回收
          const st = statSync(absPath)
          if (now - st.mtimeMs < MIN_AGE_MS) continue
          if (refsStale) {
            refs = collectDbRefs()
            refsStale = false
            if (refs.has(rel)) continue
          }
          const size = st.size
          // 移入回收站，保留原始相对路径结构
          const dest = join(recycleBinDay, rel)
          mkdirSync(join(dest, '..'), { recursive: true })
          renameSync(absPath, dest)
          freed += size; recycled++
        } catch (err) {
          skippedFiles++
          log.warn({ err }, '孤儿文件回收: 单文件跳过（stat/迁移失败）')
        }
      }
      if (skippedFiles > 0) {
        log.warn(`孤儿文件回收: ${skippedFiles} 个文件因瞬时错误跳过，下轮重试`)
      }

      // 使用遍历时记录的子目录优先顺序，避免同步再扫整棵目录树。
      for (const dir of directories) {
        try { rmdirSync(dir) } catch { /* not empty */ }
      }

      if (recycled > 0) log.info(`孤儿文件回收: 移入回收站 ${recycled} 个，释放 ${(freed / 1024 / 1024).toFixed(1)} MB`)
    } catch (err) {
      log.warn(`孤儿文件回收失败: ${(err as Error).message}`)
    }
  }
  // 启动触发与 24h 定时器可能重叠（上一轮尚未走完）：in-flight 期间直接跳过本轮，
  // 否则两轮并发各按自己的快照判孤儿，可能对同一文件重复 rename/误判。
  let gcUploadsRunning = false
  const gcUploads = async () => {
    if (gcUploadsRunning) return
    gcUploadsRunning = true
    try {
      await gcUploadsPass()
    } finally {
      gcUploadsRunning = false
    }
  }
  return gcUploads
}
