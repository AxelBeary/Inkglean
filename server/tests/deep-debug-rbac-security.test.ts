import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { Writable } from 'stream'
import { buildApp } from '../src/app.js'
import db from '../src/db/connection.js'
import { createSession } from '../src/features/auth/auth.service.js'
import { generateSecret, computeTotp } from '../src/features/auth/totp.js'
import {
  redactArtistContacts,
  redactOrderForAdmin,
  redactReportForAdmin,
  redactAdminActionForAdmin
} from '../src/features/admin/admin-redaction.js'
import type { FastifyInstance } from 'fastify'

function authHeader(artistId: number, stepUpAgeMs: number | null = 0) {
  const row = db.prepare('SELECT token_version FROM artists WHERE id = ?').get(artistId) as { token_version: number | null } | undefined
  const version = row?.token_version ?? 1
  const token = stepUpAgeMs === null
    ? createSession(artistId, version)
    : createSession(artistId, version, {
        authLevel: 'admin_verified',
        adminVerifiedAt: new Date(Date.now() - stepUpAgeMs).toISOString()
      })
  return { authorization: `Bearer ${token}` }
}

describe('深度 Debug 第一批：后端 RBAC、隐私脱敏、账号隔离与 step-up 加固回归', () => {
  let app: FastifyInstance
  let logLines: string[]
  let ownerId: number
  let regularId: number
  let observerId: number
  let supportId: number
  let operatorId: number
  let userMgrId: number
  let sysadminId: number
  let reportId: number
  let ownerArtworkId: number

  beforeEach(async () => {
    logLines = []
    const logStream = new Writable({
      write(chunk, _enc, cb) {
        logLines.push(chunk.toString())
        cb()
      }
    })
    app = await buildApp({ logger: logStream })

    db.prepare('DELETE FROM admin_roles').run()
    db.prepare('DELETE FROM admin_actions').run()
    db.prepare('DELETE FROM activity_events').run()
    db.prepare('DELETE FROM desktop_devices').run()
    db.prepare('DELETE FROM artworks').run()
    db.prepare('DELETE FROM greeting_templates').run()
    db.prepare('DELETE FROM artist_workflow_stages').run()
    db.prepare('DELETE FROM reports').run()
    db.prepare('DELETE FROM orders').run()
    db.prepare('DELETE FROM artists').run()
    db.prepare("INSERT OR REPLACE INTO platform_config (key, value) VALUES ('setup_completed', '1'), ('admin_qq', '100001')").run()

    const insertArtist = db.prepare(`
      INSERT INTO artists (
        qq_number, name, subdomain, contact_qq, status, totp_verified, token_version,
        last_login_ip, calendar_feed_token
      )
      VALUES (?, ?, ?, ?, 'open', 1, 1, '198.51.100.42', ?)
    `)

    ownerId = Number(insertArtist.run('100001', '站长', 'ownerart', '100001', 'secret-owner-cal-token').lastInsertRowid)
    regularId = Number(insertArtist.run('200002', '普通画师', 'regularart', '200002', 'secret-regular-cal-token').lastInsertRowid)
    observerId = Number(insertArtist.run('300003', '观察员', 'observerart', '300003', 'secret-obs-cal-token').lastInsertRowid)
    supportId = Number(insertArtist.run('400004', '客服', 'supportart', '400004', 'secret-sup-cal-token').lastInsertRowid)
    operatorId = Number(insertArtist.run('500005', '运营', 'operatorart', '500005', 'secret-op-cal-token').lastInsertRowid)
    userMgrId = Number(insertArtist.run('600006', '用户管理', 'usermgrart', '600006', 'secret-um-cal-token').lastInsertRowid)
    sysadminId = Number(insertArtist.run('700007', '系统管理员', 'sysadminart', '700007', 'secret-sys-cal-token').lastInsertRowid)

    for (const [id, role] of [
      [observerId, 'observer'],
      [supportId, 'support'],
      [operatorId, 'operator'],
      [userMgrId, 'user_manager'],
      [sysadminId, 'sysadmin']
    ] as const) {
      const res = await app.inject({
        method: 'PUT',
        url: `/api/admin/roles/${id}`,
        headers: authHeader(ownerId),
        payload: { role }
      })
      expect(res.statusCode).toBe(200)
    }

    db.prepare(`
      INSERT INTO orders (
        order_no, artist_id, client_qq, client_name, description, status,
        paid_total_cents, final_price_cents, customer_token_hash
      )
      VALUES ('ORD-SEC-001', ?, '88889999', '测试买家', '私稿详情', 'wip', 10000, 10000, 'sha256-secret-customer-token-hash')
    `).run(regularId)

    reportId = Number(db.prepare(`
      INSERT INTO reports (target_type, target_id, description, contact, status, report_ip)
      VALUES ('artist_home', ?, '违规举报', 'reporter@example.com', 'pending', '203.0.113.77')
    `).run(regularId).lastInsertRowid)

    ownerArtworkId = Number(db.prepare(`
      INSERT INTO artworks (artist_id, title, image_path)
      VALUES (?, '站长代表作', ?)
    `).run(ownerId, `images/${ownerId}/a.png`).lastInsertRowid)
  })

  afterEach(async () => {
    await app.close()
  })

  it('P0-1: publicArtistDTO 剥离 calendar_feed_token，observer/user_manager 无法从管理接口窃取日历订阅令牌', async () => {
    const obsProfile = await app.inject({
      method: 'GET',
      url: `/api/admin/artists/${regularId}/profile`,
      headers: authHeader(observerId)
    })
    expect(obsProfile.statusCode).toBe(200)
    expect(obsProfile.json().calendar_feed_token).toBeUndefined()

    const umProfile = await app.inject({
      method: 'PUT',
      url: `/api/admin/artists/${regularId}/profile`,
      headers: authHeader(userMgrId),
      payload: {}
    })
    expect(umProfile.statusCode).toBe(200)
    expect(umProfile.json().calendar_feed_token).toBeUndefined()

    const umStatus = await app.inject({
      method: 'PUT',
      url: `/api/admin/artists/${regularId}/status`,
      headers: authHeader(userMgrId),
      payload: { status: 'open' }
    })
    expect(umStatus.statusCode).toBe(200)
    expect(umStatus.json().calendar_feed_token).toBeUndefined()
  })

  it('P1-1 & P1-2: PUT /status 与 POST /reports/:id/resolve 响应严格按 contacts 边界脱敏', async () => {
    const statusRes = await app.inject({
      method: 'PUT',
      url: `/api/admin/artists/${regularId}/status`,
      headers: authHeader(userMgrId),
      payload: { status: 'full' }
    })
    expect(statusRes.statusCode).toBe(200)
    expect(statusRes.json().qq_number).toBe('20***02')
    expect(statusRes.json().contact_qq).toBe('20***02')

    const resolveRes = await app.inject({
      method: 'POST',
      url: `/api/admin/reports/${reportId}/resolve`,
      headers: authHeader(supportId),
      payload: { reason: '已核实' }
    })
    expect(resolveRes.statusCode).toBe(200)
    expect(resolveRes.json().report.contact).toBe('re***@example.com')
    expect(resolveRes.json().report.report_ip).toBe('203.0.*.*')
  })

  it('P1-3 & P1-4(transfer): 站长转让清理新站长残留角色、失效旧站长会话，且对无 contacts 观察员脱敏留痕 QQ', async () => {
    const ownerSecret = generateSecret()
    const sysSecret = generateSecret()
    db.prepare('UPDATE artists SET totp_secret = ?, totp_verified = 1 WHERE id = ?').run(ownerSecret, ownerId)
    db.prepare('UPDATE artists SET totp_secret = ?, totp_verified = 1 WHERE id = ?').run(sysSecret, sysadminId)

    const oldOwnerHeader = authHeader(ownerId)
    const now = Date.now()
    const transferRes = await app.inject({
      method: 'POST',
      url: '/api/admin/transfer',
      headers: oldOwnerHeader,
      payload: {
        newQq: '700007',
        currentCode: computeTotp(ownerSecret, now),
        newCode: computeTotp(sysSecret, now)
      }
    })
    expect(transferRes.statusCode).toBe(200)

    // 新站长原有的 sysadmin 角色行已被清理（防后续再转让时幽灵复活）
    const residual = db.prepare('SELECT * FROM admin_roles WHERE artist_id = ?').get(sysadminId)
    expect(residual).toBeUndefined()

    // 旧站长原会话已因 bumpTokenVersion 失效
    const oldOwnerCheck = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: oldOwnerHeader
    })
    expect(oldOwnerCheck.statusCode).toBe(401)
    expect(oldOwnerCheck.json().code).toBe('TOKEN_REVOKED')

    // 无 contacts 的 observer 查管理留痕、CSV 导出与事件流水均看不到明文新旧站长 QQ
    const obsActions = await app.inject({
      method: 'GET',
      url: '/api/admin/admin-actions?action=admin_transfer',
      headers: authHeader(observerId)
    })
    expect(obsActions.statusCode).toBe(200)
    const obsTransferReason = obsActions.json().rows[0]?.reason as string
    expect(obsTransferReason).not.toContain('100001')
    expect(obsTransferReason).not.toContain('700007')
    expect(obsTransferReason).toContain('10***01')
    expect(obsTransferReason).toContain('70***07')

    const obsCsv = await app.inject({
      method: 'GET',
      url: '/api/admin/admin-actions/export?action=admin_transfer',
      headers: authHeader(observerId)
    })
    expect(obsCsv.statusCode).toBe(200)
    expect(obsCsv.body).not.toContain('100001')
    expect(obsCsv.body).not.toContain('700007')

    const obsEvents = await app.inject({
      method: 'GET',
      url: '/api/admin/activity-events?action=admin_transfer',
      headers: authHeader(observerId)
    })
    expect(obsEvents.statusCode).toBe(200)
    const obsEventReason = obsEvents.json().rows[0]?.meta?.reason as string
    expect(obsEventReason).not.toContain('100001')
    expect(obsEventReason).not.toContain('700007')

    // 新站长（owner，具备 contacts）仍可读完整法定留痕
    const newOwnerActions = await app.inject({
      method: 'GET',
      url: '/api/admin/admin-actions?action=admin_transfer',
      headers: authHeader(sysadminId)
    })
    expect(newOwnerActions.json().rows[0]?.reason).toContain('100001')
    expect(newOwnerActions.json().rows[0]?.reason).toContain('700007')
  })

  it('P1-4(soft-delete & ban): 软删/封禁子管理员同事务清除 admin_roles，恢复/解封后不复活权限；restore 拦截受保护管理员', async () => {
    // 站长给 sysadmin 开启全隐私边界后软删之
    await app.inject({
      method: 'PUT',
      url: `/api/admin/roles/${sysadminId}`,
      headers: authHeader(ownerId),
      payload: { role: 'sysadmin', privacy: { privateOrders: true, contacts: true, files: true } }
    })

    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/admin/artists/${sysadminId}`,
      headers: authHeader(ownerId)
    })
    expect(delRes.statusCode).toBe(200)
    expect(db.prepare('SELECT * FROM admin_roles WHERE artist_id = ?').get(sysadminId)).toBeUndefined()

    // 即使随后被恢复，也不再具备管理员身份
    const restoreRes = await app.inject({
      method: 'POST',
      url: `/api/admin/artists/${sysadminId}/restore`,
      headers: authHeader(userMgrId)
    })
    expect(restoreRes.statusCode).toBe(200)
    const hitAfterRestore = await app.inject({
      method: 'GET',
      url: '/api/admin/stats',
      headers: authHeader(sysadminId)
    })
    expect(hitAfterRestore.statusCode).toBe(403)
    expect(hitAfterRestore.json().code).toBe('ADMIN_REQUIRED')

    // 防御纵深：若库中已有已软删的受保护管理员（如站长或残留行），user_manager 不可恢复
    db.prepare('UPDATE artists SET deleted_at = CURRENT_TIMESTAMP WHERE id = ?').run(observerId)
    const umRestoreProtected = await app.inject({
      method: 'POST',
      url: `/api/admin/artists/${observerId}/restore`,
      headers: authHeader(userMgrId)
    })
    expect(umRestoreProtected.statusCode).toBe(403)
    db.prepare('UPDATE artists SET deleted_at = NULL WHERE id = ?').run(observerId)

    // 站长封禁 operator → 自动撤销其 admin_roles，解封后不复活
    const banRes = await app.inject({
      method: 'POST',
      url: `/api/admin/artists/${operatorId}/ban`,
      headers: authHeader(ownerId),
      payload: { reason: '违规封禁' }
    })
    expect(banRes.statusCode).toBe(200)
    expect(db.prepare('SELECT * FROM admin_roles WHERE artist_id = ?').get(operatorId)).toBeUndefined()

    await app.inject({
      method: 'POST',
      url: `/api/admin/artists/${operatorId}/unban`,
      headers: authHeader(ownerId),
      payload: { reason: '解封' }
    })
    const hitAfterUnban = await app.inject({
      method: 'GET',
      url: '/api/admin/stats',
      headers: authHeader(operatorId)
    })
    expect(hitAfterUnban.statusCode).toBe(403)
  })

  it('P1-5: 非站长严禁对站长/其他管理员执行代理写、下架作品、自助恢复主页或窥探设备；设备清单不含 device_uuid', async () => {
    db.prepare(`
      INSERT INTO desktop_devices (artist_id, device_uuid, device_name, expires_at, last_login_ip)
      VALUES (?, 'secret-owner-uuid', '站长机', '2030-01-01 00:00:00', '192.0.2.10'),
             (?, 'secret-reg-uuid', '画师机', '2030-01-01 00:00:00', '192.0.2.20')
    `).run(ownerId, regularId)

    const blockedCalls = [
      { method: 'PUT' as const, url: `/api/admin/artists/${ownerId}/profile`, headers: authHeader(userMgrId), payload: { contact_qq: '999999' } },
      { method: 'PUT' as const, url: `/api/admin/artists/${ownerId}/status`, headers: authHeader(userMgrId), payload: { status: 'break' } },
      { method: 'PUT' as const, url: `/api/admin/artists/${ownerId}/rules`, headers: authHeader(userMgrId), payload: { content: 'hacked' } },
      { method: 'POST' as const, url: `/api/admin/artists/${ownerId}/artworks`, headers: authHeader(userMgrId), payload: { imagePath: `images/${ownerId}/x.png` } },
      { method: 'DELETE' as const, url: `/api/admin/artists/${ownerId}/artworks/${ownerArtworkId}`, headers: authHeader(userMgrId) },
      { method: 'POST' as const, url: `/api/admin/artists/${ownerId}/workflow`, headers: authHeader(userMgrId), payload: { name: '恶意节点' } },
      { method: 'POST' as const, url: `/api/admin/artists/${ownerId}/greetings`, headers: authHeader(userMgrId), payload: { text: '恶意问候' } },
      { method: 'GET' as const, url: `/api/admin/artists/${ownerId}/devices`, headers: authHeader(userMgrId) },
      { method: 'POST' as const, url: `/api/admin/content/artwork/${ownerArtworkId}/remove`, headers: authHeader(operatorId), payload: { reason: '越权下架' } }
    ]

    for (const req of blockedCalls) {
      const res = await app.inject(req)
      expect(res.statusCode, `${req.method} ${req.url} should be 403`).toBe(403)
    }

    // 站长下架 operator 主页后，operator 不可自助调 home-restore 解除处分
    const takedown = await app.inject({
      method: 'POST',
      url: `/api/admin/artists/${operatorId}/home-takedown`,
      headers: authHeader(ownerId),
      payload: { reason: '站长整改' }
    })
    expect(takedown.statusCode).toBe(200)

    const selfRestore = await app.inject({
      method: 'POST',
      url: `/api/admin/artists/${operatorId}/home-restore`,
      headers: authHeader(operatorId),
      payload: { reason: '自助解封' }
    })
    expect(selfRestore.statusCode).toBe(403)

    // 普通画师设备清单对 user_manager 可读，但必须剔除 device_uuid
    const regDevices = await app.inject({
      method: 'GET',
      url: `/api/admin/artists/${regularId}/devices`,
      headers: authHeader(userMgrId)
    })
    expect(regDevices.statusCode).toBe(200)
    expect(regDevices.json()[0].device_uuid).toBeUndefined()
    expect(regDevices.json()[0].last_login_ip).toBe('192.0.*.*')
  })

  it('P2-1 & P2-2: totp/bind-init 不漏明文 QQ、管理端订单剥离 customer_token_hash、脱敏 fail-closed、HEAD 路由正常放行', async () => {
    const bindInit = await app.inject({
      method: 'POST',
      url: `/api/admin/artists/${regularId}/totp/bind-init`,
      headers: authHeader(userMgrId)
    })
    expect(bindInit.statusCode).toBe(200)
    expect(bindInit.json().otpauthUri).not.toContain('200002')

    const orders = await app.inject({
      method: 'GET',
      url: `/api/admin/artists/${regularId}/orders`,
      headers: authHeader(supportId)
    })
    expect(orders.statusCode).toBe(200)
    expect(orders.json().items[0].customer_token_hash).toBeUndefined()

    // 脱敏 helper 缺省 access 一律 fail-closed
    expect(redactArtistContacts({ qq_number: '200002', contact_qq: '200002' }, undefined).qq_number).toBe('20***02')
    const redactedOrder = redactOrderForAdmin(
      { description: '私密', client_qq: '88889999', client_name: '甲', customer_token_hash: 'hash' },
      undefined
    )
    expect(redactedOrder.description).toBeNull()
    expect(redactedOrder.client_qq).toBe('88***99')
    expect('customer_token_hash' in redactedOrder).toBe(false)
    expect(redactReportForAdmin({ contact: 'a@b.com', report_ip: '1.2.3.4' }, undefined).report_ip).toBe('1.2.*.*')
    expect(redactAdminActionForAdmin({ admin_ip: '1.2.3.4', action: 'admin_transfer', reason: '100001 -> 200002' }, undefined).reason).toBe('10***01 -> 20***02')

    // HEAD 路由对合法角色放行、对无权路由仍 403
    const headOk = await app.inject({ method: 'HEAD', url: '/api/admin/stats', headers: authHeader(observerId) })
    expect(headOk.statusCode).toBe(200)
    const headDenied = await app.inject({ method: 'HEAD', url: '/api/admin/roles', headers: authHeader(observerId) })
    expect(headDenied.statusCode).toBe(403)
  })

  it('P2-3: 角色/隐私变更后旧 step-up 凭证失效；子管理员 TOTP 爆破锁定触发 audit_admin_totp_bruteforce 告警', async () => {
    const staleStepUpBeforeUpgrade = authHeader(supportId, 5000)

    // 站长为 support 开启隐私权限
    const upgrade = await app.inject({
      method: 'PUT',
      url: `/api/admin/roles/${supportId}`,
      headers: authHeader(ownerId),
      payload: { role: 'support', privacy: { privateOrders: true, contacts: true, files: true } }
    })
    expect(upgrade.statusCode).toBe(200)

    // 升级前签发的旧 step-up 不可直接访问敏感接口
    const staleHit = await app.inject({
      method: 'GET',
      url: `/api/admin/artists/${regularId}/orders`,
      headers: staleStepUpBeforeUpgrade
    })
    expect(staleHit.statusCode).toBe(401)
    expect(staleHit.json().code).toBe('STEP_UP_REQUIRED')

    // 升级后重新完成 step-up 放行
    const freshHit = await app.inject({
      method: 'GET',
      url: `/api/admin/artists/${regularId}/orders`,
      headers: authHeader(supportId, 0)
    })
    expect(freshHit.statusCode).toBe(200)
    expect(freshHit.json().items[0].description).toBe('私稿详情')

    // 子管理员 TOTP 连续输错触发锁定时，记录 audit_admin_totp_bruteforce 告警
    const subSecret = generateSecret()
    db.prepare('UPDATE artists SET totp_secret = ?, totp_verified = 1, totp_failed_attempts = 0, totp_locked_until = NULL WHERE id = ?')
      .run(subSecret, observerId)
    for (let i = 0; i < 6; i++) {
      await app.inject({
        method: 'POST',
        url: '/api/auth/verify',
        payload: { qqNumber: '300003', code: '000000' }
      })
    }
    expect(logLines.some(line => line.includes('audit_admin_totp_bruteforce') && line.includes('300003'))).toBe(true)
  })
})
