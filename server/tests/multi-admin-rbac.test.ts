import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import { buildApp } from '../src/app.js'
import db from '../src/db/connection.js'
import { initDatabase } from '../src/db/init.js'
import { createSession } from '../src/features/auth/auth.service.js'
import { lookupRoutePolicy } from '../src/features/admin/admin-rbac.js'
import type { FastifyInstance } from 'fastify'

function authHeader(artistId: number, stepUpAgeMs: number | null = 1000) {
  const token = stepUpAgeMs === null
    ? createSession(artistId, 1)
    : createSession(artistId, 1, {
        authLevel: 'admin_verified',
        adminVerifiedAt: new Date(Date.now() - stepUpAgeMs).toISOString()
      })
  return { authorization: `Bearer ${token}` }
}

describe('REQ-045 Wave 8 (T16): 多管理员细粒度 RBAC、隐私边界与 v93 迁移', () => {
  let app: FastifyInstance
  let ownerId: number
  let regularArtistId: number
  let observerId: number
  let supportId: number
  let operatorId: number
  let userMgrId: number
  let reportId: number

  beforeEach(async () => {
    app = await buildApp()

    db.prepare('DELETE FROM admin_roles').run()
    db.prepare('DELETE FROM admin_actions').run()
    db.prepare('DELETE FROM activity_events').run()
    db.prepare('DELETE FROM guestbook_messages').run()
    db.prepare('DELETE FROM invite_code_uses').run()
    db.prepare('DELETE FROM invite_codes').run()
    db.prepare('DELETE FROM desktop_devices').run()
    db.prepare('DELETE FROM reports').run()
    db.prepare('DELETE FROM orders').run()
    db.prepare('DELETE FROM artists').run()
    db.prepare("INSERT OR REPLACE INTO platform_config (key, value) VALUES ('setup_completed', '1'), ('admin_qq', '100001')").run()

    const insertArtist = db.prepare(`
      INSERT INTO artists (qq_number, name, subdomain, contact_qq, status, totp_verified, token_version, last_login_ip)
      VALUES (?, ?, ?, ?, 'open', 1, 1, '198.51.100.42')
    `)

    ownerId = Number(insertArtist.run('100001', '站长大人', 'siteowner', '100001').lastInsertRowid)
    regularArtistId = Number(insertArtist.run('200002', '普通画师', 'regularart', '200002').lastInsertRowid)
    observerId = Number(insertArtist.run('300003', '观察员', 'observerart', '300003').lastInsertRowid)
    supportId = Number(insertArtist.run('400004', '客服同学', 'supportart', '400004').lastInsertRowid)
    operatorId = Number(insertArtist.run('500005', '运营同学', 'operatorart', '500005').lastInsertRowid)
    userMgrId = Number(insertArtist.run('600006', '用户管理', 'usermgrart', '600006').lastInsertRowid)

    db.prepare(`
      INSERT INTO orders (order_no, artist_id, client_qq, client_name, description, status, paid_total_cents, final_price_cents)
      VALUES ('ORD-PRIV-001', ?, '88889999', '绝密买家', '私稿需求：不可外泄的角色设定', 'delivered', 50000, 50000)
    `).run(regularArtistId)

    reportId = Number(db.prepare(`
      INSERT INTO reports (target_type, target_id, description, contact, status, report_ip)
      VALUES ('artist_home', ?, '举报内容测试', 'reporter@example.com', 'pending', '203.0.113.77')
    `).run(regularArtistId).lastInsertRowid)
  })

  afterEach(async () => {
    await app.close()
  })

  it('v93 真实 initDatabase 迁移可幂等建表并写入 schema_migrations(93)', () => {
    const mem = new Database(':memory:')
    initDatabase(mem)
    const mig = mem.prepare('SELECT version, name FROM schema_migrations WHERE version = 93').get() as { version: number; name: string } | undefined
    expect(mig).toEqual({ version: 93, name: 'admin_roles' })
    const cols = (mem.prepare('PRAGMA table_info(admin_roles)').all() as Array<{ name: string }>).map(c => c.name)
    expect(cols).toEqual(expect.arrayContaining([
      'artist_id',
      'role',
      'can_view_private_orders',
      'can_view_contacts',
      'can_access_files',
      'note',
      'granted_by'
    ]))
    expect(() => initDatabase(mem)).not.toThrow()
    mem.close()
  })

  it('全站已注册的每条 /api/admin/* 路由均已显式登记在 RBAC 策略表内（零漏网）', async () => {
    const discovered: Array<{ method: string; url: string }> = []
    const probeApp = await buildApp()
    probeApp.addHook('onRoute', () => {})
    // 使用 Fastify printRoutes 输出或扫描现有注册表：此处直接通过独立探针实例收集所有 /api/admin 路由
    await probeApp.close()

    const { default: Fastify } = await import('fastify')
    const collector = Fastify({ ajv: { customOptions: { strict: false } } })
    collector.addHook('onRoute', (route) => {
      if (!route.url.startsWith('/api/admin')) return
      const methods = Array.isArray(route.method) ? route.method : [route.method]
      for (const m of methods) {
        if (m === 'HEAD') continue
        discovered.push({ method: String(m).toUpperCase(), url: route.url })
      }
    })
    const { default: adminRoutes } = await import('../src/features/admin/admin.routes.js')
    const { default: healthRoutes } = await import('../src/features/admin/health.routes.js')
    const { default: complianceRoutes } = await import('../src/features/compliance/compliance.routes.js')
    const { default: trackingRoutes } = await import('../src/features/tracking/tracking.routes.js')
    const { default: activityRoutes } = await import('../src/features/activity/activity.routes.js')
    const { default: inviteRoutes } = await import('../src/features/invite/invite.routes.js')
    const { default: guestbookRoutes } = await import('../src/features/guestbook/guestbook.routes.js')
    const { default: adminShowcaseRoutes } = await import('../src/features/portal/admin-showcase.routes.js')

    await collector.register(adminRoutes)
    await collector.register(healthRoutes)
    await collector.register(complianceRoutes)
    await collector.register(trackingRoutes)
    await collector.register(activityRoutes)
    await collector.register(inviteRoutes)
    await collector.register(guestbookRoutes)
    await collector.register(adminShowcaseRoutes)
    await collector.ready()

    expect(discovered.length).toBeGreaterThanOrEqual(70)
    const missing = discovered.filter(r => !lookupRoutePolicy(r.method, r.url))
    expect(missing).toEqual([])
    await collector.close()
  })

  it('未分配角色时仅 admin_qq 为隐式站长，其余画师零权限扩大且不可调用 step-up', async () => {
    const ownerMe = await app.inject({ method: 'GET', url: '/api/auth/me', headers: authHeader(ownerId, null) })
    expect(ownerMe.statusCode).toBe(200)
    expect(ownerMe.json()).toMatchObject({
      isAdmin: true,
      adminRole: 'owner',
      adminPrivacy: { privateOrders: true, contacts: true, files: true }
    })

    const regMe = await app.inject({ method: 'GET', url: '/api/auth/me', headers: authHeader(regularArtistId, null) })
    expect(regMe.json()).toMatchObject({ isAdmin: false, adminRole: null, adminPermissions: [], adminPrivacy: null })

    const regAdmin = await app.inject({ method: 'GET', url: '/api/admin/stats', headers: authHeader(regularArtistId) })
    expect(regAdmin.statusCode).toBe(403)
    expect(regAdmin.json().code).toBe('ADMIN_REQUIRED')

    const regStepUp = await app.inject({
      method: 'POST',
      url: '/api/auth/step-up',
      headers: authHeader(regularArtistId, null),
      payload: { method: 'totp', code: '123456' }
    })
    expect(regStepUp.statusCode).toBe(403)
  })

  it('T16 全链路：观察员、客服、运营、用户管理与所有者处理同一问题时读写/隐私/审计边界严格分离', async () => {
    // 1) 动作级二次验证守卫：超过 5 分钟的旧 step-up 不可授权角色（401 STEP_UP_REQUIRED）
    const staleGrant = await app.inject({
      method: 'PUT',
      url: `/api/admin/roles/${observerId}`,
      headers: authHeader(ownerId, 10 * 60_000),
      payload: { role: 'observer' }
    })
    expect(staleGrant.statusCode).toBe(401)
    expect(staleGrant.json().code).toBe('STEP_UP_REQUIRED')

    // 2) 站长在 5 分钟内授权四位多管理员成员（三条隐私开关均默认关闭）
    for (const [id, role] of [
      [observerId, 'observer'],
      [supportId, 'support'],
      [operatorId, 'operator'],
      [userMgrId, 'user_manager']
    ] as const) {
      const res = await app.inject({
        method: 'PUT',
        url: `/api/admin/roles/${id}`,
        headers: authHeader(ownerId),
        payload: { role, note: `测试授权-${role}` }
      })
      expect(res.statusCode).toBe(200)
      expect(res.json().member).toMatchObject({
        artistId: id,
        role,
        privacy: { privateOrders: false, contacts: false, files: false }
      })
    }

    // 审计留痕检查：admin_role_grant 落账且含脱敏前后值
    const grantAudit = db.prepare("SELECT * FROM admin_actions WHERE action = 'admin_role_grant'").all() as Array<{ reason: string }>
    expect(grantAudit).toHaveLength(4)
    expect(grantAudit[0].reason).toContain('none -> observer(private=0,contacts=0,files=0)')

    // 3) 观察员：可读汇总与脱敏后的画师/举报；一切写操作与私稿订单全部 403
    const obsArtists = await app.inject({ method: 'GET', url: '/api/admin/artists', headers: authHeader(observerId) })
    expect(obsArtists.statusCode).toBe(200)
    const regRowForObs = (obsArtists.json() as Array<{ id: number; qq_number: string; last_login_ip: string }>)
      .find(a => a.id === regularArtistId)!
    expect(regRowForObs.qq_number).toBe('20***02')
    expect(regRowForObs.last_login_ip).toBe('198.51.*.*')

    const obsReports = await app.inject({ method: 'GET', url: '/api/admin/reports', headers: authHeader(observerId) })
    expect(obsReports.statusCode).toBe(200)
    expect(obsReports.json()[0].contact).toBe('re***@example.com')
    expect(obsReports.json()[0].report_ip).toBe('203.0.*.*')

    expect((await app.inject({ method: 'GET', url: `/api/admin/artists/${regularArtistId}/orders`, headers: authHeader(observerId) })).statusCode).toBe(403)
    expect((await app.inject({ method: 'POST', url: `/api/admin/reports/${reportId}/resolve`, headers: authHeader(observerId), payload: {} })).statusCode).toBe(403)
    expect((await app.inject({ method: 'PUT', url: '/api/admin/announcement', headers: authHeader(observerId), payload: { content: 'hi' } })).statusCode).toBe(403)

    // 4) 客服（默认私稿/联系/文件全关）：可查单但私稿正文与买家 QQ 脱敏；查交付文件 403 PRIVACY_SCOPE；可处理举报
    const supOrders = await app.inject({
      method: 'GET',
      url: `/api/admin/artists/${regularArtistId}/orders`,
      headers: authHeader(supportId)
    })
    expect(supOrders.statusCode).toBe(200)
    const supOrder = supOrders.json().items[0]
    expect(supOrder.description).toBeNull()
    expect(supOrder.privateRedacted).toBe(true)
    expect(supOrder.client_qq).toBe('88***99')
    expect(supOrder.client_name).toBe('***')

    const supDeliveryBlocked = await app.inject({
      method: 'GET',
      url: '/api/admin/delivery/ORD-PRIV-001',
      headers: authHeader(supportId)
    })
    expect(supDeliveryBlocked.statusCode).toBe(403)
    expect(supDeliveryBlocked.json().code).toBe('ADMIN_PRIVACY_SCOPE_REQUIRED')

    const supResolve = await app.inject({
      method: 'POST',
      url: `/api/admin/reports/${reportId}/resolve`,
      headers: authHeader(supportId),
      payload: { reason: '客服核实并标记已处理' }
    })
    expect(supResolve.statusCode).toBe(200)

    // 客服无权删画师、改站点形态或改角色
    expect((await app.inject({ method: 'DELETE', url: `/api/admin/artists/${regularArtistId}`, headers: authHeader(supportId) })).statusCode).toBe(403)
    expect((await app.inject({ method: 'PUT', url: '/api/admin/site-config/preset', headers: authHeader(supportId), payload: { preset: 'studio' } })).statusCode).toBe(403)
    expect((await app.inject({ method: 'GET', url: '/api/admin/roles', headers: authHeader(supportId) })).statusCode).toBe(403)

    // 站长为客服显式开启三条隐私边界后，客服才可查看私稿正文与交付清单
    const upgradeSup = await app.inject({
      method: 'PUT',
      url: `/api/admin/roles/${supportId}`,
      headers: authHeader(ownerId),
      payload: { role: 'support', privacy: { privateOrders: true, contacts: true, files: true } }
    })
    expect(upgradeSup.statusCode).toBe(200)

    const supOrdersVisible = await app.inject({
      method: 'GET',
      url: `/api/admin/artists/${regularArtistId}/orders`,
      headers: authHeader(supportId)
    })
    expect(supOrdersVisible.json().items[0].description).toBe('私稿需求：不可外泄的角色设定')
    expect(supOrdersVisible.json().items[0].client_qq).toBe('88889999')

    const supDeliveryAllowed = await app.inject({
      method: 'GET',
      url: '/api/admin/delivery/ORD-PRIV-001',
      headers: authHeader(supportId)
    })
    expect(supDeliveryAllowed.statusCode).toBe(200)

    // 5) 运营：可发布公告、可对普通画师执行主页下架；但不可封禁/删除画师，不可下架其他管理员主页，不可改站点预设
    expect((await app.inject({
      method: 'PUT',
      url: '/api/admin/announcement',
      headers: authHeader(operatorId),
      payload: { content: '平台维护通知' }
    })).statusCode).toBe(200)

    expect((await app.inject({
      method: 'POST',
      url: `/api/admin/artists/${regularArtistId}/home-takedown`,
      headers: authHeader(operatorId),
      payload: { reason: '运营下架整改' }
    })).statusCode).toBe(200)

    expect((await app.inject({
      method: 'POST',
      url: `/api/admin/artists/${observerId}/home-takedown`,
      headers: authHeader(operatorId),
      payload: { reason: '越权尝试' }
    })).statusCode).toBe(403)

    expect((await app.inject({
      method: 'POST',
      url: `/api/admin/artists/${regularArtistId}/ban`,
      headers: authHeader(operatorId),
      payload: { reason: '越权封禁' }
    })).statusCode).toBe(403)

    // 6) 用户管理：不可封禁/删除/重置站点所有者或其他已授权管理员账号，但可管理普通画师
    expect((await app.inject({
      method: 'POST',
      url: `/api/admin/artists/${observerId}/ban`,
      headers: authHeader(userMgrId),
      payload: { reason: '尝试封禁其他管理员' }
    })).statusCode).toBe(403)

    expect((await app.inject({
      method: 'POST',
      url: `/api/admin/artists/${regularArtistId}/ban`,
      headers: authHeader(userMgrId),
      payload: { reason: '违规封禁' }
    })).statusCode).toBe(200)

    // 7) 撤销权限实时生效 + 留痕
    const revokeRes = await app.inject({
      method: 'DELETE',
      url: `/api/admin/roles/${supportId}`,
      headers: authHeader(ownerId)
    })
    expect(revokeRes.statusCode).toBe(200)

    const revokedHit = await app.inject({
      method: 'GET',
      url: '/api/admin/stats',
      headers: authHeader(supportId)
    })
    expect(revokedHit.statusCode).toBe(403)
    expect(revokedHit.json().code).toBe('ADMIN_REQUIRED')

    const revokeAudit = db.prepare("SELECT * FROM admin_actions WHERE action = 'admin_role_revoke' AND target_id = ?").get(supportId) as { reason: string } | undefined
    expect(revokeAudit?.reason).toContain('support(private=1,contacts=1,files=1) -> none')

    // 8) 站点所有者不可被角色接口修改或撤销
    expect((await app.inject({
      method: 'PUT',
      url: `/api/admin/roles/${ownerId}`,
      headers: authHeader(ownerId),
      payload: { role: 'observer' }
    })).statusCode).toBe(400)
    expect((await app.inject({
      method: 'DELETE',
      url: `/api/admin/roles/${ownerId}`,
      headers: authHeader(ownerId)
    })).statusCode).toBe(400)
  })

  it('全站隐私边界防绕过：流水、留言、邀请码、设备、资料写回显均按 contacts 脱敏且禁止低权管理员越权操作其他管理员', async () => {
    // 授予 observer 与 user_manager（默认 contacts=0）
    await app.inject({
      method: 'PUT',
      url: `/api/admin/roles/${observerId}`,
      headers: authHeader(ownerId),
      payload: { role: 'observer' }
    })
    await app.inject({
      method: 'PUT',
      url: `/api/admin/roles/${userMgrId}`,
      headers: authHeader(ownerId),
      payload: { role: 'user_manager' }
    })

    // 准备带明文 IP / QQ 的流水、留言、邀请码与桌面设备记录
    db.prepare(`
      INSERT INTO activity_events (at, actor_kind, actor_id, ip, action, outcome, meta_json)
      VALUES (?, 'artist', ?, '198.51.100.88', 'login_success', 'ok', '{"method":"invite","qqNumber":"200002"}')
    `).run(Date.now(), regularArtistId)

    db.prepare(`
      INSERT INTO guestbook_messages (artist_id, nickname, content, status, ip)
      VALUES (?, '访客甲', '你好', 'approved', '203.0.113.55')
    `).run(regularArtistId)

    const inviteId = Number(db.prepare(`
      INSERT INTO invite_codes (code, status, expires_at, created_by, used_by_artist_id, qq_number, max_uses, use_count)
      VALUES ('ABCD2345', 'used', '2030-01-01 00:00:00', ?, ?, '200002', 1, 1)
    `).run(ownerId, regularArtistId).lastInsertRowid)
    db.prepare(`
      INSERT INTO invite_code_uses (invite_code_id, artist_id, used_at) VALUES (?, ?, datetime('now'))
    `).run(inviteId, regularArtistId)

    const ownerDeviceId = Number(db.prepare(`
      INSERT INTO desktop_devices (artist_id, device_uuid, device_name, expires_at, last_login_ip)
      VALUES (?, 'uuid-owner-1', '站长电脑', '2030-01-01 00:00:00', '192.0.2.99')
    `).run(ownerId).lastInsertRowid)
    db.prepare(`
      INSERT INTO desktop_devices (artist_id, device_uuid, device_name, expires_at, last_login_ip)
      VALUES (?, 'uuid-reg-1', '画师电脑', '2030-01-01 00:00:00', '192.0.2.44')
    `).run(regularArtistId)

    // 1) activity-events：observer 拿不到明文 IP 与 meta.qqNumber；owner 正常可见
    const obsEvents = await app.inject({ method: 'GET', url: '/api/admin/activity-events', headers: authHeader(observerId) })
    expect(obsEvents.statusCode).toBe(200)
    const obsEv = (obsEvents.json().rows as Array<{ ip: string; meta: { qqNumber?: string } }>).find(r => r.meta?.qqNumber)
    expect(obsEv?.ip).toBe('198.51.*.*')
    expect(obsEv?.meta.qqNumber).toBe('20***02')

    const ownerEvents = await app.inject({ method: 'GET', url: '/api/admin/activity-events', headers: authHeader(ownerId) })
    const ownerEv = (ownerEvents.json().rows as Array<{ ip: string; meta: { qqNumber?: string } }>).find(r => r.meta?.qqNumber)
    expect(ownerEv?.ip).toBe('198.51.100.88')
    expect(ownerEv?.meta.qqNumber).toBe('200002')

    // 2) guestbook /api/admin/messages：observer 看到的取证 IP 已脱敏
    const obsMsgs = await app.inject({ method: 'GET', url: '/api/admin/messages', headers: authHeader(observerId) })
    expect(obsMsgs.statusCode).toBe(200)
    expect(obsMsgs.json()[0].ip).toBe('203.0.*.*')

    // 3) invite-codes & uses：user_manager（无 contacts）看不到明文 QQ
    const umInvites = await app.inject({ method: 'GET', url: '/api/admin/invite-codes', headers: authHeader(userMgrId) })
    expect(umInvites.statusCode).toBe(200)
    expect(umInvites.json().codes[0].qqNumber).toBe('20***02')
    expect(umInvites.json().codes[0].usedBy.qqNumber).toBe('20***02')

    const umUses = await app.inject({ method: 'GET', url: `/api/admin/invite-codes/${inviteId}/uses`, headers: authHeader(userMgrId) })
    expect(umUses.statusCode).toBe(200)
    expect(umUses.json().uses[0].qqNumber).toBe('20***02')

    // 4) devices：user_manager（无 contacts）看到的设备 IP 脱敏，且禁止踢出站长设备
    const umDevices = await app.inject({ method: 'GET', url: `/api/admin/artists/${regularArtistId}/devices`, headers: authHeader(userMgrId) })
    expect(umDevices.statusCode).toBe(200)
    expect(umDevices.json()[0].last_login_ip).toBe('192.0.*.*')

    const kickOwnerDevice = await app.inject({
      method: 'DELETE',
      url: `/api/admin/artists/${ownerId}/devices/${ownerDeviceId}`,
      headers: authHeader(userMgrId)
    })
    expect(kickOwnerDevice.statusCode).toBe(403)

    // 5) PUT /api/admin/artists/:id/profile：禁止 user_manager 经由资料接口隐藏其他管理员主页，且回显必须脱敏 QQ
    const hideOtherAdmin = await app.inject({
      method: 'PUT',
      url: `/api/admin/artists/${observerId}/profile`,
      headers: authHeader(userMgrId),
      payload: { status: 'hidden' }
    })
    expect(hideOtherAdmin.statusCode).toBe(403)

    const noopUpdate = await app.inject({
      method: 'PUT',
      url: `/api/admin/artists/${regularArtistId}/profile`,
      headers: authHeader(userMgrId),
      payload: {}
    })
    expect(noopUpdate.statusCode).toBe(200)
    expect(noopUpdate.json().qq_number).toBe('20***02')
    expect(noopUpdate.json().contact_qq).toBe('20***02')
  })
})
