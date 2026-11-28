import db from '../../db/connection.js'
import * as showcaseService from './showcase.service.js'
import * as complianceService from '../compliance/compliance.service.js'
import { requireAdmin } from '../../shared/middleware/auth.js'
import { registerAdminStepUpHooks } from '../../shared/middleware/step-up.js'
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'

// ============================================
// 管理端展示位编排（v88）
//
// 端点：
//   GET /api/admin/showcase → { selected: [...], candidates: [...] }
//   PUT /api/admin/showcase → body { artistIds: number[] }，**整体覆盖**，按数组下标写 sort_order
//
// 守卫接线（三条都要，少一条就是 d2 同类病）：
//   1. requireAdmin —— 判据 ②（check-route-guards.mjs：/api/admin/* 写路由必须出现 requireAdmin）
//   2. registerAdminStepUpHooks —— onRoute 钩子按 '/api/admin' 前缀补 step-up 二次验证。
//      **必须在本插件内挂**：钩子只作用于本 fastify 实例作用域内的路由（见 compliance.routes.ts 同款注释），
//      挪到别的插件注册就会漏 step-up。
//   3. writeAdminAction —— 审计留痕，与 compliance 同口径（同事务双写 admin_actions + activity_events）
//
// 为什么不用 PUT 幂等键/版本号防并发：展示位是「整份列表覆盖写」，
// 两个管理员同时拖排序时后写覆盖先写是**正确语义**（用户看到的最终顺序 = 最后保存的那份）；
// 加乐观锁只会逼管理员在「你拖的其实没保存」和「重试」之间猜。故不加。
// ============================================

export default async function adminShowcaseRoutes(fastify: FastifyInstance): Promise<void> {

  // step-up 入口级守卫：本插件内所有 /api/admin 路由自动补挂在 requireAdmin 之后
  registerAdminStepUpHooks(fastify)

  /** GET /api/admin/showcase —— 已选（按排序位）+ 候选（其余在册画师） */
  fastify.get('/api/admin/showcase', { preHandler: requireAdmin }, async () => {
    return showcaseService.getShowcaseForAdmin()
  })

  /**
   * PUT /api/admin/showcase —— 整体覆盖写
   *
   * body 契约（卡面冻结）：{ artistIds: number[] }，长度 ≤ 12。
   * schema 层只做形态/上限校验（超 12 直接 400，不进 handler）；
   * 语义校验（重复 id / 不存在 id）在 handler 内做，因为需要查库。
   */
  fastify.put('/api/admin/showcase', {
    preHandler: requireAdmin,
    schema: {
      body: {
        type: 'object',
        required: ['artistIds'],
        additionalProperties: false,
        properties: {
          artistIds: {
            type: 'array',
            maxItems: showcaseService.SHOWCASE_MAX,
            items: { type: 'integer', minimum: 1 }
          }
        }
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    const { artistIds } = request.body as { artistIds: number[] }

    // 写库与留痕必须同成同败：writeAdminAction 不自开事务，外层开一个让它挂进来
    // （同 compliance.service.removeContent / resolveReport 的事务纪律）。
    let saved = 0
    db.transaction(() => {
      saved = showcaseService.replaceShowcase(artistIds)
      complianceService.writeAdminAction(
        request.artist.id,
        'showcase_set',
        'showcase',
        0,
        describeShowcaseChange(artistIds),
        request.ip
      )
    })()

    return { success: true, count: saved, items: showcaseService.getShowcaseArtistIds() }
  })
}

/**
 * 留痕 reason：记「这次排了谁、按什么次序」——事后复盘要知道「谁在什么时候把谁顶下去了」。
 * 只记 id 列表（不含画师姓名等自由文本），长度可控且不引入敏感内容。
 */
function describeShowcaseChange(artistIds: number[]): string {
  if (artistIds.length === 0) return '展示位编排：清空'
  return `展示位编排：${artistIds.length} 位 [${artistIds.join(',')}]`
}
