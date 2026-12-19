import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { db, cleanDb, seedArtist, seedOrder, type ArtistRow } from './setup.js'
import { createSession } from '../src/features/auth/auth.service.js'
import { buildApp } from '../src/app.js'
import * as orderService from '../src/features/order/order.service.js'
import * as wf from '../src/features/artist/workflow.service.js'
import {
  buildDesensitizedOrderSummary,
  formatOrderSummaryText,
  ORDER_SUMMARY_DISCLAIMER,
  ORDER_SUMMARY_DISCLAIMER_EN,
  ORDER_SUMMARY_FORMAT,
  ORDER_SUMMARY_RECORD_SOURCE
} from '../src/features/order/order-summary.serializer.js'

interface DateEventRow {
  id: number
  field: string
  actor_role: string
  old_value: string | null
  new_value: string | null
  note: string | null
  order_timezone: string | null
}

function artistHeaders(artist: ArtistRow): Record<string, string> {
  return { Authorization: `Bearer ${createSession(artist.id, artist.token_version)}` }
}

function setAdmin(qqNumber: string): ArtistRow {
  db.prepare("UPDATE platform_config SET value = ? WHERE key = 'admin_qq'").run(qqNumber)
  return seedArtist({ qq_number: qqNumber, subdomain: `a1-adm-${qqNumber.slice(-4)}` })
}

function adminHeaders(admin: ArtistRow): Record<string, string> {
  const token = createSession(admin.id, admin.token_version, {
    authLevel: 'admin_verified',
    adminVerifiedAt: new Date().toISOString()
  })
  return { Authorization: `Bearer ${token}` }
}

function dateEventsOf(orderId: number): DateEventRow[] {
  return db.prepare(
    'SELECT id, field, actor_role, old_value, new_value, note, order_timezone FROM order_date_events WHERE order_id = ? ORDER BY id ASC'
  ).all(orderId) as DateEventRow[]
}

describe('订单推进、日历日与金额记录', () => {
  let app: FastifyInstance

  beforeAll(async () => {
    app = await buildApp({ logger: false })
    await app.ready()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(() => {
    cleanDb()
  })

  // ─── 1. 极简工作流死锁 ───

  describe('极简工作流状态机与最少 3 节点下限', () => {
    it('3 节点「接单→定金(收款)→交付(收款)」沿真路由推进到 done 不卡死，pending→done 跳步仍拒', async () => {
      const artist = seedArtist({ qq_number: '96001', subdomain: 'a1-min3' })
      db.prepare('DELETE FROM artist_workflow_stages WHERE artist_id = ?').run(artist.id)
      const ins = db.prepare(
        'INSERT INTO artist_workflow_stages (artist_id, name, sort_order, takes_payment, basis_points) VALUES (?, ?, ?, ?, ?)'
      )
      const s1 = Number(ins.run(artist.id, '接单', 1, 0, null).lastInsertRowid)
      const s2 = Number(ins.run(artist.id, '定金', 2, 1, 3000).lastInsertRowid)
      const s3 = Number(ins.run(artist.id, '交付', 3, 1, 7000).lastInsertRowid)

      const order = orderService.createOrder({ artistId: artist.id, clientQq: '111222' })
      expect(order.status).toBe('pending')
      expect(order.current_stage_id).toBe(s1)

      // 跳步 pending → done 必须仍然拒绝（保护 TC-B1-01/02 语义）
      const skipRes = await app.inject({
        method: 'PUT',
        url: `/api/artist/orders/${order.id}/stage`,
        headers: artistHeaders(artist),
        payload: { stageId: s3 }
      })
      expect(skipRes.statusCode).toBe(400)
      expect(skipRes.json().code).toBe('INVALID_TRANSITION')

      // 合法推进：接单(pending) → 定金(confirmed)
      const step2 = await app.inject({
        method: 'PUT',
        url: `/api/artist/orders/${order.id}/stage`,
        headers: artistHeaders(artist),
        payload: { stageId: s2 }
      })
      expect(step2.statusCode).toBe(200)
      expect(step2.json().status).toBe('confirmed')

      // 合法推进：定金(confirmed) → 交付(done)（修复前此处卡 400 INVALID_TRANSITION）
      const step3 = await app.inject({
        method: 'PUT',
        url: `/api/artist/orders/${order.id}/stage`,
        headers: artistHeaders(artist),
        payload: { stageId: s3 }
      })
      expect(step3.statusCode).toBe(200)
      expect(step3.json().status).toBe('done')
      expect(step3.json().currentStageId).toBe(s3)
    })

    it('deleteStage 删到 3 节点后拒绝继续删除（MIN_STAGES）', async () => {
      const artist = seedArtist({ qq_number: '96002', subdomain: 'a1-del3' })
      db.prepare('DELETE FROM artist_workflow_stages WHERE artist_id = ?').run(artist.id)
      const ins = db.prepare(
        'INSERT INTO artist_workflow_stages (artist_id, name, sort_order, takes_payment, basis_points) VALUES (?, ?, ?, ?, ?)'
      )
      const s1 = Number(ins.run(artist.id, '接单', 1, 0, null).lastInsertRowid)
      const s2 = Number(ins.run(artist.id, '定金', 2, 1, 3000).lastInsertRowid)
      const s3 = Number(ins.run(artist.id, '草稿', 3, 0, null).lastInsertRowid)
      ins.run(artist.id, '交付', 4, 1, 7000)

      // 4 节点删 1 个剩 3 个：允许
      const okDel = await app.inject({
        method: 'DELETE',
        url: `/api/artist/workflow/${s3}`,
        headers: artistHeaders(artist)
      })
      expect(okDel.statusCode).toBe(200)
      expect(wf.getWorkflow(artist.id)).toHaveLength(3)

      // 仅剩 3 节点时再删非尾款节点：抛 MIN_STAGES
      const blockDel = await app.inject({
        method: 'DELETE',
        url: `/api/artist/workflow/${s1}`,
        headers: artistHeaders(artist)
      })
      expect(blockDel.statusCode).toBe(400)
      expect(blockDel.json().code).toBe('MIN_STAGES')
      expect(wf.getWorkflow(artist.id)).toHaveLength(3)
      // 确认 s2 未被破坏
      expect(wf.getWorkflow(artist.id).some(s => s.id === s2)).toBe(true)
    })

    it('默认模板 <3 节点在 service 与 admin 路由双层拒绝，3 节点放行', async () => {
      const admin = setAdmin('96003')
      wf.resetDefaultTemplate()

      // service 层直调传 2 节点 → 抛 MIN_STAGES，且原默认模板不被清空
      expect(() => wf.updateDefaultTemplate([
        { name: '定金', takesPayment: true, basisPoints: 5000 },
        { name: '尾款', takesPayment: true, basisPoints: 5000 }
      ])).toThrow('MIN_STAGES')
      expect(wf.getDefaultTemplate()).toHaveLength(7)

      // 管理端路由传 2 节点 → schema minItems: 3 拦截 400
      const badRoute = await app.inject({
        method: 'PUT',
        url: '/api/admin/default-workflow',
        headers: adminHeaders(admin),
        payload: {
          nodes: [
            { name: '定金', takesPayment: true, basisPoints: 5000 },
            { name: '尾款', takesPayment: true, basisPoints: 5000 }
          ]
        }
      })
      expect(badRoute.statusCode).toBe(400)

      // 管理端路由传 3 节点 → 200
      const okRoute = await app.inject({
        method: 'PUT',
        url: '/api/admin/default-workflow',
        headers: adminHeaders(admin),
        payload: {
          nodes: [
            { name: '接单', takesPayment: false },
            { name: '定金', takesPayment: true, basisPoints: 3000 },
            { name: '交付', takesPayment: true, basisPoints: 7000 }
          ]
        }
      })
      expect(okRoute.statusCode).toBe(200)
      expect(okRoute.json()).toHaveLength(3)
    })
  })

  // ─── 2. order-fields.ts ───

  describe('日期说明不丢弃与订单时区交叉校验', () => {
    it('截稿日与时区未变但填写非空 dateNote → 同事务落库 order_date_events；纯空白不刷噪音', async () => {
      const artist = seedArtist({ qq_number: '96011', subdomain: 'a1-note' })
      const order = seedOrder(artist.id, { status: 'wip' })

      // 先设初始截稿日与时区
      const init = await app.inject({
        method: 'PUT',
        url: `/api/artist/orders/${order.id}/deadline`,
        headers: artistHeaders(artist),
        payload: { deadline: '2026-12-20T12:00:00Z', orderTimezone: 'Asia/Tokyo' }
      })
      expect(init.statusCode).toBe(200)
      expect(dateEventsOf(order.id)).toHaveLength(2)

      // 保持截稿日与时区完全不变，只补充买家可见说明（带首尾空白）
      const noteOnly = await app.inject({
        method: 'PUT',
        url: `/api/artist/orders/${order.id}/deadline`,
        headers: artistHeaders(artist),
        payload: {
          deadline: '2026-12-20T12:00:00Z',
          orderTimezone: 'Asia/Tokyo',
          dateNote: '  与买家沟通后维持原截稿日  '
        }
      })
      expect(noteOnly.statusCode).toBe(200)

      const eventsAfterNote = dateEventsOf(order.id)
      expect(eventsAfterNote).toHaveLength(3)
      const latest = eventsAfterNote[2]
      expect(latest.field).toBe('deadline')
      expect(latest.old_value).toBe('2026-12-20 12:00:00')
      expect(latest.new_value).toBe('2026-12-20 12:00:00')
      expect(latest.note).toBe('与买家沟通后维持原截稿日')
      expect(latest.order_timezone).toBe('Asia/Tokyo')
      expect(noteOnly.json().dateHistory).toHaveLength(3)

      // 日期/时区不变且 dateNote 仅空白 → 不应写入噪音历史
      const blankRes = await app.inject({
        method: 'PUT',
        url: `/api/artist/orders/${order.id}/deadline`,
        headers: artistHeaders(artist),
        payload: { deadline: '2026-12-20T12:00:00Z', orderTimezone: 'Asia/Tokyo', dateNote: '   ' }
      })
      expect(blankRes.statusCode).toBe(200)
      expect(dateEventsOf(order.id)).toHaveLength(3)
    })

    it('updateDeadline 交叉校验按订单时区（优先本次新 normalizedTz）而非服务器本地时区', async () => {
      const artist = seedArtist({ qq_number: '96012', subdomain: 'a1-tz1' })
      const order = seedOrder(artist.id, { status: 'wip' })
      // 订单开工日 2026-08-10，原时区 Asia/Tokyo
      db.prepare('UPDATE orders SET start_date = ?, order_timezone = ? WHERE id = ?')
        .run('2026-08-10', 'Asia/Tokyo', order.id)

      // 2026-08-10T02:00:00Z：
      // - 在 America/New_York (UTC-4) 是 2026-08-09 22:00（早于 2026-08-10 → 必须 400）
      // - 在 Asia/Shanghai (UTC+8) 是 2026-08-10 10:00（旧代码走本地时区会误放行！）
      const rejectNewTz = await app.inject({
        method: 'PUT',
        url: `/api/artist/orders/${order.id}/deadline`,
        headers: artistHeaders(artist),
        payload: { deadline: '2026-08-10T02:00:00Z', orderTimezone: 'America/New_York' }
      })
      expect(rejectNewTz.statusCode).toBe(400)
      expect(rejectNewTz.json().code).toBe('INVALID_DEADLINE')
      // 拒绝后未写库
      const unchanged = db.prepare('SELECT deadline, order_timezone FROM orders WHERE id = ?').get(order.id) as { deadline: string | null; order_timezone: string | null }
      expect(unchanged.deadline).toBeNull()
      expect(unchanged.order_timezone).toBe('Asia/Tokyo')

      // 同一 UTC 时刻按订单既有 Asia/Tokyo（UTC+9 → 2026-08-10 11:00）→ 合法放行 200
      const allowTokyo = await app.inject({
        method: 'PUT',
        url: `/api/artist/orders/${order.id}/deadline`,
        headers: artistHeaders(artist),
        payload: { deadline: '2026-08-10T02:00:00Z' }
      })
      expect(allowTokyo.statusCode).toBe(200)
      expect(allowTokyo.json().deadline).toBe('2026-08-10 02:00:00')

      // 日期选择器只提交日历日。同日开工与截稿在美东也应合法。
      const sameDay = orderService.updateDeadline(order.id, '2026-08-10', undefined, { orderTimezone: 'America/New_York' })
      expect(sameDay.deadline).toBe('2026-08-10')
    })

    it('updateStartDate 交叉校验对称使用 order.order_timezone（西时区拦/东时区放）', async () => {
      const artist = seedArtist({ qq_number: '96013', subdomain: 'a1-tz2' })

      // 场景 A（西时区）：美东订单截稿 2026-08-10 02:00:00 UTC = 美东 2026-08-09 22:00
      const nyOrder = seedOrder(artist.id, { status: 'wip' })
      db.prepare('UPDATE orders SET deadline = ?, order_timezone = ? WHERE id = ?')
        .run('2026-08-10 02:00:00', 'America/New_York', nyOrder.id)

      const nyBad = await app.inject({
        method: 'PUT',
        url: `/api/artist/orders/${nyOrder.id}/start-date`,
        headers: artistHeaders(artist),
        payload: { startDate: '2026-08-10' }
      })
      expect(nyBad.statusCode).toBe(400)
      expect(nyBad.json().code).toBe('INVALID_START_DATE')

      const nyOk = await app.inject({
        method: 'PUT',
        url: `/api/artist/orders/${nyOrder.id}/start-date`,
        headers: artistHeaders(artist),
        payload: { startDate: '2026-08-09' }
      })
      expect(nyOk.statusCode).toBe(200)

      // 场景 B（东时区）：奥克兰(UTC+12)订单截稿 2026-08-09 14:00:00 UTC = 奥克兰 2026-08-10 02:00
      // （在 UTC+8 服务器上本地是 2026-08-09 22:00，旧代码会误拒 2026-08-10）
      const nzOrder = seedOrder(artist.id, { status: 'wip' })
      db.prepare('UPDATE orders SET deadline = ?, order_timezone = ? WHERE id = ?')
        .run('2026-08-09 14:00:00', 'Pacific/Auckland', nzOrder.id)

      const nzOk = await app.inject({
        method: 'PUT',
        url: `/api/artist/orders/${nzOrder.id}/start-date`,
        headers: artistHeaders(artist),
        payload: { startDate: '2026-08-10' }
      })
      expect(nzOk.statusCode).toBe(200)
      expect(nzOk.json().startDate).toBe('2026-08-10')
    })
  })

  // ─── 3. 无偿单增删 ¥0 附加项 ───

  describe('无偿单追加/删除 ¥0 附加项保持 NULL 且不误报已付清', () => {
    it('无偿单加/删 ¥0 附加项后 final_price_cents 保持 NULL、version 递增、备注不误判已付清', async () => {
      const artist = seedArtist({ qq_number: '96021', subdomain: 'a1-free0' })
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/artist/orders/manual',
        headers: artistHeaders(artist),
        payload: { clientQq: '96022', freeOrder: true }
      })
      expect(createRes.statusCode).toBe(200)
      const orderId = createRes.json().id as number

      const before = db.prepare('SELECT final_price_cents, version FROM orders WHERE id = ?').get(orderId) as { final_price_cents: number | null; version: number }
      expect(before.final_price_cents).toBeNull()

      // 追加 ¥0 附加项
      const addRes = await app.inject({
        method: 'POST',
        url: `/api/artist/orders/${orderId}/extra-items`,
        headers: artistHeaders(artist),
        payload: { name: '附赠小草图', priceCents: 0 }
      })
      expect(addRes.statusCode).toBe(200)
      const afterAddRow = db.prepare('SELECT final_price_cents, total_price_cents, version FROM orders WHERE id = ?').get(orderId) as { final_price_cents: number | null; total_price_cents: number | null; version: number }
      expect(afterAddRow.final_price_cents).toBeNull()
      expect(afterAddRow.total_price_cents).toBeNull()
      expect(afterAddRow.version).toBe(before.version + 1)

      const addNotes = addRes.json().notes as Array<{ content: string; created_by: string }>
      const addSystemNote = addNotes.find(n => n.created_by === 'system' && n.content.includes('附赠小草图'))
      expect(addSystemNote).toBeDefined()
      expect(addSystemNote!.content).toBe('📎 附加工作项「附赠小草图」（不计费）')
      expect(addSystemNote!.content).not.toContain('已付清订单追加')

      // 删除该 ¥0 附加项
      const itemId = (addRes.json().extraItems as Array<{ id: number }>)[0].id
      const delRes = await app.inject({
        method: 'DELETE',
        url: `/api/artist/orders/${orderId}/extra-items/${itemId}`,
        headers: artistHeaders(artist)
      })
      expect(delRes.statusCode).toBe(200)
      const afterDelRow = db.prepare('SELECT final_price_cents, version FROM orders WHERE id = ?').get(orderId) as { final_price_cents: number | null; version: number }
      expect(afterDelRow.final_price_cents).toBeNull()
      expect(afterDelRow.version).toBe(afterAddRow.version + 1)

      const delNotes = delRes.json().notes as Array<{ content: string; created_by: string }>
      const delSystemNote = delNotes.find(n => n.created_by === 'system' && n.content.includes('移除附加工作项'))
      expect(delSystemNote).toBeDefined()
      expect(delSystemNote!.content).toBe('📎 移除附加工作项「附赠小草图」（不计费）')
      expect(delSystemNote!.content).not.toContain('已付清订单移除')
    })

    it('有价且已付清订单追加 ¥0 附加项仍维持有价与既有线下结算备注', async () => {
      const artist = seedArtist({ qq_number: '96023', subdomain: 'a1-paid0' })
      const order = seedOrder(artist.id, { status: 'wip' })
      db.prepare('UPDATE orders SET total_price_cents = 5000, final_price_cents = 5000, paid_total_cents = 5000 WHERE id = ?')
        .run(order.id)

      const res = await app.inject({
        method: 'POST',
        url: `/api/artist/orders/${order.id}/extra-items`,
        headers: artistHeaders(artist),
        payload: { name: '免费赠品', priceCents: 0 }
      })
      expect(res.statusCode).toBe(200)
      expect(res.json().final_price_cents).toBe(5000)
      const notes = res.json().notes as Array<{ content: string }>
      expect(notes.some(n => n.content.includes('已付清订单追加，线下结算'))).toBe(true)
    })
  })

  // ─── 4. 手动录单幂等指纹不含 request.ip ───

  describe('手动录单幂等指纹剔除 request.ip', () => {
    it('同幂等键切换 IP 重试 → 200 回放首单不撞 409；建单日志仍保留真实 IP；换载荷仍 409', async () => {
      const artist = seedArtist({ qq_number: '96031', subdomain: 'a1-idem-ip' })
      const idemKey = 'manual-ip-switch-key-001'
      const payload = { clientQq: '96032', clientName: '小青', description: '立绘' }

      const first = await app.inject({
        method: 'POST',
        url: '/api/artist/orders/manual',
        remoteAddress: '127.0.0.1',
        headers: { ...artistHeaders(artist), 'idempotency-key': idemKey },
        payload
      })
      expect(first.statusCode).toBe(200)
      const firstId = first.json().id as number

      // 验证建单事件流水仍然正常写入来源 IP（未因剔除指纹而丢 IP）
      const evt = db.prepare(
        "SELECT ip FROM activity_events WHERE target_type = 'order' AND target_id = ? ORDER BY id DESC LIMIT 1"
      ).get(firstId) as { ip: string | null } | undefined
      expect(evt?.ip).toBe('127.0.0.1')

      // 切换 WiFi/4G（IP 变化），同幂等键同业务载荷重试 → 200 回放，不撞 409
      const retryOtherIp = await app.inject({
        method: 'POST',
        url: '/api/artist/orders/manual',
        remoteAddress: '127.0.0.2',
        headers: { ...artistHeaders(artist), 'idempotency-key': idemKey },
        payload
      })
      expect(retryOtherIp.statusCode).toBe(200)
      expect(retryOtherIp.json().id).toBe(firstId)
      const count = (db.prepare('SELECT COUNT(*) AS c FROM orders WHERE artist_id = ?').get(artist.id) as { c: number }).c
      expect(count).toBe(1)

      // 同幂等键换业务载荷 → 依然 409 IDEMPOTENCY_CONFLICT
      const conflict = await app.inject({
        method: 'POST',
        url: '/api/artist/orders/manual',
        remoteAddress: '127.0.0.2',
        headers: { ...artistHeaders(artist), 'idempotency-key': idemKey },
        payload: { ...payload, description: '改成全身插画' }
      })
      expect(conflict.statusCode).toBe(409)
      expect(conflict.json().code).toBe('IDEMPOTENCY_CONFLICT')
    })
  })

  // ─── 5. order-summary.serializer.ts & order-list.routes.ts ───

  describe('空时间戳保底与英文脱敏摘要', () => {
    it('order_date_events.created_at 为 NULL 时不静默吞掉事件，中英文分别保底非空标签', async () => {
      const artist = seedArtist({ qq_number: '96041', subdomain: 'a1-sum-null', name: '摘要测试画师' })
      const order = seedOrder(artist.id, { status: 'wip' })
      db.prepare(`
        INSERT INTO order_date_events (order_id, field, actor_role, old_value, new_value, note, order_timezone, created_at)
        VALUES (?, 'deadline', 'artist', NULL, '2026-12-30 00:00:00', '首批约定', 'Asia/Tokyo', NULL)
      `).run(order.id)

      const zhRes = await app.inject({
        method: 'GET',
        url: `/api/artist/orders/${order.id}/summary`,
        headers: artistHeaders(artist)
      })
      expect(zhRes.statusCode).toBe(200)
      const zhStatements = zhRes.json().order.statements as Array<{ actor: string; content: string; recordedAt: string }>
      expect(zhStatements).toHaveLength(1)
      expect(zhStatements[0].actor).toBe('artist')
      expect(zhStatements[0].recordedAt).toBe('时间未记录')
      expect(zhStatements[0].content).toContain('deadline')
      expect(zhStatements[0].content).toContain('首批约定')

      const enRes = await app.inject({
        method: 'GET',
        url: `/api/artist/orders/${order.id}/summary?locale=en`,
        headers: artistHeaders(artist)
      })
      expect(enRes.statusCode).toBe(200)
      const enStatements = enRes.json().order.statements as Array<{ actor: string; content: string; recordedAt: string }>
      expect(enStatements).toHaveLength(1)
      expect(enStatements[0].recordedAt).toBe('Time not recorded')
      expect(enStatements[0].content).toContain('Date field deadline changed from Not recorded to 2026-12-30 00:00:00')
      expect(enStatements[0].content).toContain('(Note: 首批约定)')
    })

    it('GET /summary?locale=en 输出英文免责与时区文案，结构与 v1 白名单 100% 一致且零泄露', async () => {
      const artist = seedArtist({ qq_number: '96042', subdomain: 'a1-sum-en', name: 'Studio Ink' })
      const confirmedOrder = seedOrder(artist.id, { status: 'wip' })
      db.prepare('UPDATE orders SET order_timezone = ? WHERE id = ?').run('America/New_York', confirmedOrder.id)
      db.prepare("INSERT INTO order_notes (order_id, content, created_by) VALUES (?, '内部私密备注勿泄', 'artist')").run(confirmedOrder.id)

      const enRes = await app.inject({
        method: 'GET',
        url: `/api/artist/orders/${confirmedOrder.id}/summary?locale=en`,
        headers: artistHeaders(artist)
      })
      expect(enRes.statusCode).toBe(200)
      const enBody = enRes.json()
      expect(enBody.format).toBe(ORDER_SUMMARY_FORMAT)
      expect(enBody.recordSource).toBe(ORDER_SUMMARY_RECORD_SOURCE)
      expect(enBody.disclaimer).toBe(ORDER_SUMMARY_DISCLAIMER_EN)
      expect(enBody.order.dateFact.timezoneConfirmed).toBe(true)
      expect(enBody.order.dateFact.calendarDayNote).toContain('America/New_York')
      expect(enBody.order.dateFact.calendarDayNote).toMatch(/recorded timezone/i)
      // 白名单顶层键集零漂移
      expect(Object.keys(enBody).sort()).toEqual(
        ['disclaimer', 'format', 'generatedAt', 'order', 'recordSource', 'siteName'].sort()
      )
      const rawEn = JSON.stringify(enBody)
      for (const poison of ['trackToken', 'clientQq', 'artistNote', '内部私密备注']) {
        expect(rawEn).not.toContain(poison)
      }

      // 显式 ?locale=zh-CN 返回中文免责声明
      const zhRes = await app.inject({
        method: 'GET',
        url: `/api/artist/orders/${confirmedOrder.id}/summary?locale=zh-CN`,
        headers: artistHeaders(artist)
      })
      expect(zhRes.statusCode).toBe(200)
      expect(zhRes.json().disclaimer).toBe(ORDER_SUMMARY_DISCLAIMER)

      // 未设时区单 + ?locale=en → 英文未确认说明
      const unconfirmedOrder = seedOrder(artist.id, { status: 'pending' })
      const unconfRes = await app.inject({
        method: 'GET',
        url: `/api/artist/orders/${unconfirmedOrder.id}/summary?locale=en`,
        headers: artistHeaders(artist)
      })
      expect(unconfRes.statusCode).toBe(200)
      expect(unconfRes.json().order.dateFact.timezoneConfirmed).toBe(false)
      expect(unconfRes.json().order.dateFact.calendarDayNote).toContain('not confirmed')
    })

    it('formatOrderSummaryText 支持英文纯文本渲染，无偿单不落 ¥0.00', () => {
      const summary = buildDesensitizedOrderSummary({
        siteName: 'Inkglean Studio',
        orderNo: 'ORD-20261216-EN01',
        status: 'wip',
        tierName: 'Portrait / Bust',
        artistName: 'Kuro',
        createdAt: '2026-12-01 10:00:00',
        updatedAt: '2026-12-05 12:00:00',
        currentStageName: 'Lineart',
        finalPriceCents: null,
        paidTotalCents: null,
        extraItems: [],
        rawDeadline: '2026-12-30 00:00:00',
        rawStartDate: '2026-12-10',
        orderTimezone: null,
        statements: [{ actor: 'artist', content: 'Date field deadline kept at 2026-12-30 00:00:00', recordedAt: 'Time not recorded' }]
      }, { now: new Date('2026-12-16T08:00:00Z'), locale: 'en' })

      const text = formatOrderSummaryText(summary, { locale: 'en' })
      expect(text).toContain('[Inkglean Studio Order Record Summary]')
      expect(text).toContain(`Record Source: Site-recorded facts only (${ORDER_SUMMARY_RECORD_SOURCE})`)
      expect(text).toContain(`Disclaimer: ${ORDER_SUMMARY_DISCLAIMER_EN}`)
      expect(text).toContain('Final Price: Not recorded (free order, not zero-priced)')
      expect(text).toContain('Order Timezone: Not confirmed')
      expect(text).toContain('[Time not recorded] artist: Date field deadline kept at 2026-12-30 00:00:00')
      expect(text).not.toContain('¥0.00')
      expect(text).not.toContain('免责声明')
    })
  })
})
