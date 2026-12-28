import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { db, cleanDb, seedArtist } from './setup.js'
import { buildApp } from '../src/app.js'
import { createSession } from '../src/features/auth/auth.service.js'
import { getSchedule } from '../src/features/artist/dashboard.service.js'
import { resolveOrderSummaryLocale } from '../src/features/order/order-summary.serializer.js'
import { getPublicStatusSnapshot, resetPublicStatusCache } from '../src/features/admin/business-probes.service.js'
import { toLocalDateString } from '../src/utils/date.js'

function tokenFor(artistId: number, tokenVersion = 1): string {
  return createSession(artistId, tokenVersion)
}

describe('深度 Debug 第二批：后端时区、门面发布、订单终态与公开状态页回归', () => {
  let app: FastifyInstance

  beforeAll(async () => {
    app = await buildApp({ logger: false })
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(() => {
    cleanDb()
    resetPublicStatusCache()
  })

  it('P1-6: dashboard getSchedule 按 order_timezone 精准换算跨午夜日历日，并拒绝非法时区回退', () => {
    const artist = seedArtist({ subdomain: 'schedtz' })
    const now = new Date()
    const fromDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
    const beforeFromDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 2)
    const fromStr = toLocalDateString(fromDate)
    const beforeFromStr = toLocalDateString(beforeFromDate)
    const todayLocal = toLocalDateString(now)

    // 1) 非法 order_timezone → 绝不静默回退到服务端时区或原始前缀
    db.prepare(`
      INSERT INTO orders (order_no, artist_id, client_qq, status, deadline, order_timezone)
      VALUES ('ORD-BAD-TZ', ?, '10001', 'wip', ?, 'Invalid/Zone')
    `).run(artist.id, `${todayLocal} 12:00:00`)

    // 2) UTC 落在 from-1 日 23:00，但在 Pacific/Kiritimati (UTC+14) 已进入 from 当日 → 应入选
    db.prepare(`
      INSERT INTO orders (order_no, artist_id, client_qq, status, deadline, order_timezone)
      VALUES ('ORD-EAST-IN', ?, '10002', 'wip', ?, 'Pacific/Kiritimati')
    `).run(artist.id, `${beforeFromStr} 23:00:00`)

    // 3) UTC 落在 from 当日 01:00，但在 Pacific/Honolulu (UTC-10) 仍在 from-1 日 → 不应入选
    db.prepare(`
      INSERT INTO orders (order_no, artist_id, client_qq, status, deadline, order_timezone)
      VALUES ('ORD-WEST-OUT', ?, '10003', 'wip', ?, 'Pacific/Honolulu')
    `).run(artist.id, `${fromStr} 01:00:00`)

    // 4) 纯日期 start_date 命中窗口即使无时区，按明确 start_date 入选
    db.prepare(`
      INSERT INTO orders (order_no, artist_id, client_qq, status, start_date, order_timezone)
      VALUES ('ORD-START-ONLY', ?, '10004', 'wip', ?, NULL)
    `).run(artist.id, todayLocal)

    const items = getSchedule(artist.id)
    const orderNos = items.map(i => i.orderNo)
    expect(orderNos).not.toContain('ORD-BAD-TZ')
    expect(orderNos).toContain('ORD-EAST-IN')
    expect(orderNos).not.toContain('ORD-WEST-OUT')
    expect(orderNos).toContain('ORD-START-ONLY')
  })

  it('P1-7 & P2-6 & P2-7: 门面发布拒绝非预设强调色、默认模板历史回滚保留 classic、空/误拼草稿返回 400', async () => {
    const artist = seedArtist({ subdomain: 'showcasehard', template_id: 'default' })
    const headers = { authorization: `Bearer ${tokenFor(artist.id, artist.token_version ?? 1)}` }

    // 1) 发布传入非 5 色预设强调色 → 400，且绝不污染 artists.accent_color
    const badAccent = await app.inject({
      method: 'POST',
      url: '/api/artist/showcase/publish',
      headers,
      payload: {
        skeleton: 'gallery',
        blocks: [{ id: 'b1', type: 'intro', span: 'full', hidden: false }],
        accentColor: '#123456'
      }
    })
    expect(badAccent.statusCode).toBe(400)

    // 2) 传入大小写合法预设色 → 放行，且后续 PUT /api/artist/profile 携带原值保存绝不 400 锁死
    const pubV1 = await app.inject({
      method: 'POST',
      url: '/api/artist/showcase/publish',
      headers,
      payload: {
        skeleton: 'gallery',
        blocks: [{ id: 'b1', type: 'intro', span: 'full', hidden: false }],
        accentColor: '#356B69'
      }
    })
    expect(pubV1.statusCode).toBe(200)
    expect(pubV1.json().published.accentColor.toLowerCase()).toBe('#356b69')
    // 默认 template_id='default' 归一为 'classic'
    expect(pubV1.json().published.templateId).toBe('classic')

    const profileSave = await app.inject({
      method: 'PUT',
      url: '/api/artist/profile',
      headers,
      payload: { accentColor: pubV1.json().published.accentColor, paletteId: 'ink' }
    })
    expect(profileSave.statusCode).toBe(200)

    // 3) 二次发布切为 folio 后，再从历史恢复 v1 并重发 → 必须还原为 classic（不再丢 templateId）
    const pubV2 = await app.inject({
      method: 'POST',
      url: '/api/artist/showcase/publish',
      headers,
      payload: {
        skeleton: 'brand',
        templateId: 'folio',
        blocks: [{ id: 'b2', type: 'pricing', span: 'full', hidden: false }]
      }
    })
    expect(pubV2.statusCode).toBe(200)
    const v1HistoryId = pubV2.json().history[0].id as string
    expect(pubV2.json().history[0].config.templateId).toBe('classic')

    const restored = await app.inject({
      method: 'POST',
      url: `/api/artist/showcase/history/${v1HistoryId}/restore`,
      headers
    })
    expect(restored.statusCode).toBe(200)
    expect(restored.json().draft.templateId).toBe('classic')

    // 4) PUT /draft 拒绝空体与误拼字段返回 400；全非法积木不抹空草稿
    expect((await app.inject({ method: 'PUT', url: '/api/artist/showcase/draft', headers, payload: {} })).statusCode).toBe(400)
    expect((await app.inject({ method: 'PUT', url: '/api/artist/showcase/draft', headers, payload: { skeletn: 'brand' } })).statusCode).toBe(400)

    const allBadBlocks = await app.inject({
      method: 'PUT',
      url: '/api/artist/showcase/draft',
      headers,
      payload: { skeleton: 'shop', blocks: [{ id: 'x', type: 'invalid', span: 'full', hidden: false }] }
    })
    expect(allBadBlocks.statusCode).toBe(200)
    expect(allBadBlocks.json().draft.blocks.length).toBeGreaterThan(0)

    // 5) 混合大小写预设色（#3F5e80）草稿与发布大小写口径一致：草稿返回的值可直接提交发布返回 200
    const mixedDraft = await app.inject({
      method: 'PUT',
      url: '/api/artist/showcase/draft',
      headers,
      payload: { skeleton: 'gallery', blocks: [], accentColor: '#3F5e80' }
    })
    expect(mixedDraft.statusCode).toBe(200)
    const draftAccent = mixedDraft.json().draft.accentColor as string
    expect(draftAccent.toLowerCase()).toBe('#3f5e80')

    const mixedPub = await app.inject({
      method: 'POST',
      url: '/api/artist/showcase/publish',
      headers,
      payload: { skeleton: 'gallery', blocks: [], accentColor: draftAccent }
    })
    expect(mixedPub.statusCode).toBe(200)
    expect(mixedPub.json().published.accentColor.toLowerCase()).toBe('#3f5e80')

    // 6) 历史模板 ID dark-gallery / single-page 在读取已发布配置时映射到 gallery / folio，不被覆盖为 classic
    db.prepare("UPDATE artists SET template_id = 'dark-gallery' WHERE id = ?").run(artist.id)
    const dgState = await app.inject({ method: 'GET', url: '/api/artist/showcase', headers })
    expect(dgState.statusCode).toBe(200)
    expect(dgState.json().published.templateId).toBe('gallery')

    db.prepare("UPDATE artists SET template_id = 'single-page' WHERE id = ?").run(artist.id)
    const spState = await app.inject({ method: 'GET', url: '/api/artist/showcase', headers })
    expect(spState.statusCode).toBe(200)
    expect(spState.json().published.templateId).toBe('folio')
  })

  it('P2-4 & P2-5: 终态订单禁止改期/改开工日；无变动不推进 version（仍校验乐观锁）；附言不丢失', async () => {
    const artist = seedArtist({ subdomain: 'orderfields' })
    const headers = { authorization: `Bearer ${tokenFor(artist.id, artist.token_version ?? 1)}` }

    const deliveredId = Number(db.prepare(`
      INSERT INTO orders (order_no, artist_id, client_qq, status, deadline, order_timezone, version)
      VALUES ('ORD-DEL-1', ?, '20001', 'delivered', '2026-08-10', 'Asia/Shanghai', 1)
    `).run(artist.id).lastInsertRowid)

    const activeId = Number(db.prepare(`
      INSERT INTO orders (order_no, artist_id, client_qq, status, deadline, confirmed_delivery_date, order_timezone, version)
      VALUES ('ORD-WIP-1', ?, '20002', 'wip', '2026-08-10', '2026-08-12', 'Asia/Shanghai', 1)
    `).run(artist.id).lastInsertRowid)

    // 终态单改 deadline / start-date 均 400 拒绝
    expect((await app.inject({
      method: 'PUT', url: `/api/artist/orders/${deliveredId}/deadline`, headers,
      payload: { deadline: '2026-09-01' }
    })).statusCode).toBe(400)
    expect((await app.inject({
      method: 'PUT', url: `/api/artist/orders/${deliveredId}/start-date`, headers,
      payload: { startDate: '2026-08-01' }
    })).statusCode).toBe(400)

    // 无实际变动但传错 version：仍 409 拒绝
    const conflictNoop = await app.inject({
      method: 'PUT', url: `/api/artist/orders/${activeId}/deadline`, headers,
      payload: { deadline: '2026-08-10', confirmedDeliveryDate: '2026-08-12', orderTimezone: 'Asia/Shanghai', version: 99 }
    })
    expect(conflictNoop.statusCode).toBe(409)

    // 无实际变动且无附言：返回 200 但 version 维持 1 不推进
    const noop = await app.inject({
      method: 'PUT', url: `/api/artist/orders/${activeId}/deadline`, headers,
      payload: { deadline: '2026-08-10', confirmedDeliveryDate: '2026-08-12', orderTimezone: 'Asia/Shanghai', version: 1 }
    })
    expect(noop.statusCode).toBe(200)
    expect(noop.json().version).toBe(1)

    // 值未变但带非空 dateNote → 按 Wave 7A 契约落库 deadline 事件且推进 version
    const noteOnly = await app.inject({
      method: 'PUT', url: `/api/artist/orders/${activeId}/deadline`, headers,
      payload: { deadline: '2026-08-10', confirmedDeliveryDate: '2026-08-12', dateNote: '维持原确认交付日', version: 1 }
    })
    expect(noteOnly.statusCode).toBe(200)
    expect(noteOnly.json().version).toBe(2)
    const eventsAfterNote = db.prepare('SELECT field, note FROM order_date_events WHERE order_id = ?').all(activeId) as Array<{ field: string; note: string | null }>
    expect(eventsAfterNote).toHaveLength(1)
    expect(eventsAfterNote[0]).toEqual({ field: 'deadline', note: '维持原确认交付日' })

    // 三列同改 + dateNote → 每条变动事件均携带该次附言（Wave 7A / Audit Wave 2 契约）
    const multiChange = await app.inject({
      method: 'PUT', url: `/api/artist/orders/${activeId}/deadline`, headers,
      payload: { deadline: '2026-08-15', confirmedDeliveryDate: '2026-08-16', orderTimezone: 'Asia/Tokyo', dateNote: '整体顺延', version: 2 }
    })
    expect(multiChange.statusCode).toBe(200)
    const notesAttached = db.prepare("SELECT field FROM order_date_events WHERE order_id = ? AND note = '整体顺延'").all(activeId)
    expect(notesAttached).toHaveLength(3)
  })

  it('P2-8 & P3-1 & P3-2: 公开状态页短缓存复用、schema 索引齐备、多语言 Accept-Language 正确识别英文', async () => {
    const s1 = await getPublicStatusSnapshot()
    const s2 = await getPublicStatusSnapshot()
    expect(s1.checkedAt).toBe(s2.checkedAt)

    const idxNames = (db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all() as Array<{ name: string }>).map(i => i.name)
    expect(idxNames).toContain('idx_reference_uploads_order')
    expect(idxNames).toContain('idx_order_date_events_order')

    expect(resolveOrderSummaryLocale('en,zh-CN;q=0.8')).toBe('en')
    expect(resolveOrderSummaryLocale('en;q=0.9,zh-CN;q=0.7')).toBe('en')
    expect(resolveOrderSummaryLocale('zh-CN;q=0.5,en-US;q=0.9')).toBe('en')
    expect(resolveOrderSummaryLocale('zh-CN,en;q=0.8')).toBe('zh-CN')
  })
})
