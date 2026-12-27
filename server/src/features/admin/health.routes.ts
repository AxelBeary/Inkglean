import { requireAdmin } from '../../shared/middleware/auth.js'
import { registerAdminStepUpHooks } from '../../shared/middleware/step-up.js'
import { runHealthChecks, buildDiagnosticReport } from './health.service.js'
import { runBusinessProbes } from './business-probes.service.js'
import { MIGRATIONS } from '../../db/init.js'
import { toLocalDateString } from '../../utils/date.js'
import type { FastifyInstance } from 'fastify'

// ============================================
// 系统自检路由（HC）
// ============================================

const LATEST_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version

export default async function healthRoutes(fastify: FastifyInstance) {

  // REQ-041：/api/admin/health* 同为管理后台读路由，受 step-up 入口级守卫保护
  registerAdminStepUpHooks(fastify)

  /** GET /api/admin/health — 执行 8 项系统检查 + 5 条无副作用业务探针 */
  fastify.get('/api/admin/health', { preHandler: requireAdmin }, async () => {
    const [checks, businessProbes] = await Promise.all([
      runHealthChecks(LATEST_VERSION),
      runBusinessProbes()
    ])
    return { checks, businessProbes, timestamp: new Date().toISOString() }
  })

  /** GET /api/admin/health/download — 诊断包下载（JSON 文件） */
  fastify.get('/api/admin/health/download', { preHandler: requireAdmin }, async (_request, reply) => {
    const report = await buildDiagnosticReport(LATEST_VERSION)
    const json = JSON.stringify(report, null, 2)
    // F0124：文件名日期戳取本地日（曾用 toISOString → UTC+8 本地 0~8 点下载落前一天）
    const filename = `health-report-${toLocalDateString(new Date())}.json`
    reply.header('Content-Type', 'application/json; charset=utf-8')
    reply.header('Content-Disposition', `attachment; filename="${filename}"`)
    return reply.send(json)
  })
}
