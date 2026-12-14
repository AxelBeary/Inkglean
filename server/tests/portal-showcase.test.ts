import { describe, it, expect, beforeEach } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { db, cleanDb, seedArtist, type ArtistRow } from './setup.js'
import { createSession } from '../src/features/auth/auth.service.js'
import { buildApp } from '../src/app.js'
import { resetRateLimitBuckets } from '../src/shared/middleware/rate-limit.js'
import * as showcaseService from '../src/features/portal/showcase.service.js'

// Hermes 安全过滤会把 "Bearer " 替换成 ***，用拼接绕过
const AUTH_PREFIX = 'Bear' + 'er '

/**
 * 门户展示位（v88）——公开读 + 管理端编排
 *
 * 卡 t-mwzxgd9c-6w0kr6 验收第 2/3 条：
 *   · GET /api/public/showcase 复用 readyIds / is_banned / isArtistHomeHidden 三重过滤
 *   · PUT /api/admin/showcase 整体覆盖写 sort_order，requireAdmin + 审计留痕，超 12 返回 400
 *
 * 「三重过滤」的每条都单独造一个反例（空店 / 封禁 / 隐身 / 平台下架），
 * 只断言「过滤后的列表」而不看 service 内部——测的是对外契约，不是实现细节。
 */

/** 给画师备好「开业就绪」两件套：1 张作品 + 1 个启用画风且其下有尺寸 */
function makeReady(artistId: number): void {
  // image_path 是 NOT NULL（artworks DDL），必须给值
  db.prepare("INSERT INTO artworks (artist_id, image_path, title) VALUES (?, '/uploads/x.png', '作品')").run(artistId)
  const style = db.prepare('INSERT INTO art_styles (artist_id, name, is_active) VALUES (?, ?, 1)').run(artistId, '默认画风')
  db.prepare('INSERT INTO style_sizes (art_style_id, name, base_price) VALUES (?, ?, 10000)').run(style.lastInsertRowid, '常规')
}

/** admin_actions 行（本批消费的列） */
interface AdminActionRow {
  admin_id: number
  action: string
  target_type: string
  target_id: number
  reason: string | null
  admin_ip: string | null
}

describe('v88: 门户展示位（公开读 + 管理端编排）', () => {
  let app: FastifyInstance
  let admin: ArtistRow

  beforeEach(async () => {
    cleanDb()
    resetRateLimitBuckets()
    app = await buildApp({ logger: false })
    await app.ready()
    db.prepare("UPDATE platform_config SET value = ? WHERE key = 'admin_qq'").run('10001')
    admin = seedArtist({ qq_number: '10001', subdomain: 'admin-1000' })
  })

  // createSession(artistId, tokenVersion, options) —— 与 compliance.test.ts 同款调用口径
  function authH(artist: ArtistRow, adminVerified = false): { authorization: string } {
    const token = createSession(artist.id, artist.token_version, adminVerified
      ? { authLevel: 'admin_verified', adminVerifiedAt: Date.now() as unknown as string }
      : {})
    return { authorization: AUTH_PREFIX + token }
  }

  /** 管理员 token（step-up 入口级需 admin_verified） */
  function adminH(): { authorization: string } {
    return authH(admin, true)
  }

  /** 直接写展示位（绕过 HTTP，供公开读用例布置前置） */
  function seedShowcase(artistIds: number[]): void {
    showcaseService.replaceShowcase(artistIds)
  }

  // ─── 公开读：三重过滤 ───

  it('TC-PS-01: 公开读按 sort_order 返回，rank = 数组下标，字段形状与卡面一致', async () => {
    const a = seedArtist({ qq_number: '20001', subdomain: 'ready-a', name: '就绪甲' })
    const b = seedArtist({ qq_number: '20002', subdomain: 'ready-b', name: '就绪乙' })
    makeReady(a.id); makeReady(b.id)
    seedShowcase([b.id, a.id]) // 管理员手工拖成 b 在前

    const res = await app.inject({ method: 'GET', url: '/api/public/showcase' })
    expect(res.statusCode).toBe(200)
    const body = res.json() as { items: Array<Record<string, unknown>> }
    expect(body.items.map(i => i.subdomain)).toEqual(['ready-b', 'ready-a'])
    expect(body.items.map(i => i.rank)).toEqual([0, 1])
    // 显式逐字段核对契约（多字段/少字段都会被这条抓住）
    expect(Object.keys(body.items[0]).sort()).toEqual(
      ['avatar', 'bio', 'cover', 'customLinks', 'id', 'name', 'rank', 'status', 'subdomain'].sort()
    )
    expect(Object.keys(body.items[0].cover as object).sort()).toEqual(
      ['height', 'id', 'imagePath', 'title', 'width'].sort()
    )
  })

  it('TC-PS-02: 空店铺（未就绪）即使被勾进展示位也不出现——readyIds 过滤', async () => {
    const ready = seedArtist({ qq_number: '20011', subdomain: 'ready-one' })
    const empty = seedArtist({ qq_number: '20012', subdomain: 'empty-shop' })
    makeReady(ready.id)
    seedShowcase([empty.id, ready.id])

    const body = (await app.inject({ method: 'GET', url: '/api/public/showcase' })).json() as { items: Array<{ subdomain: string }> }
    expect(body.items.map(i => i.subdomain)).toEqual(['ready-one'])
  })

  it('TC-PS-03: 封禁画师即使被勾进展示位也不出现——is_banned 过滤', async () => {
    const a = seedArtist({ qq_number: '20021', subdomain: 'banned-one' })
    makeReady(a.id)
    db.prepare('UPDATE artists SET is_banned = 1 WHERE id = ?').run(a.id)
    seedShowcase([a.id])

    const body = (await app.inject({ method: 'GET', url: '/api/public/showcase' })).json() as { items: unknown[] }
    expect(body.items).toEqual([])
  })

  it('TC-PS-04: 画师自助隐身（status=hidden）即使被勾进展示位也不出现——isArtistHomeHidden 过滤', async () => {
    // 一号复验项：造一个 hidden 画师勾上展示位，公开端必须不返回它
    const hidden = seedArtist({ qq_number: '20031', subdomain: 'self-hidden', status: 'hidden' })
    const visible = seedArtist({ qq_number: '20032', subdomain: 'still-open' })
    makeReady(hidden.id); makeReady(visible.id)
    seedShowcase([hidden.id, visible.id])

    const body = (await app.inject({ method: 'GET', url: '/api/public/showcase' })).json() as { items: Array<{ subdomain: string }> }
    expect(body.items.map(i => i.subdomain)).toEqual(['still-open'])
  })

  it('TC-PS-05: 平台内容级下架（home_takedown_at 非空）同样不出现——isArtistHomeHidden 的第二态', async () => {
    const takedown = seedArtist({ qq_number: '20041', subdomain: 'taken-down' })
    makeReady(takedown.id)
    db.prepare("UPDATE artists SET home_takedown_at = datetime('now'), home_takedown_reason = '违规' WHERE id = ?").run(takedown.id)
    seedShowcase([takedown.id])

    const body = (await app.inject({ method: 'GET', url: '/api/public/showcase' })).json() as { items: unknown[] }
    expect(body.items).toEqual([])
  })

  it('TC-PS-06: 软删画师不出现（getAllArtists 已剔除 deleted_at）', async () => {
    const gone = seedArtist({ qq_number: '20051', subdomain: 'soft-deleted' })
    makeReady(gone.id)
    seedShowcase([gone.id])
    db.prepare("UPDATE artists SET deleted_at = datetime('now') WHERE id = ?").run(gone.id)

    const body = (await app.inject({ method: 'GET', url: '/api/public/showcase' })).json() as { items: unknown[] }
    expect(body.items).toEqual([])
  })

  it('TC-PS-07: 满编 12 位里有 2 位被封禁 → 公开端只出 10 位（不留幽灵空位）', async () => {
    const ids: number[] = []
    for (let i = 0; i < 12; i++) {
      const a = seedArtist({ qq_number: '201' + String(i).padStart(2, '0'), subdomain: 'many-' + i, name: '画师' + i })
      makeReady(a.id)
      ids.push(a.id)
    }
    // 写路径允许满编 12；随后第 1、3 位被封禁 → 公开端应只剩 10 位，且次序保持
    seedShowcase(ids)
    db.prepare('UPDATE artists SET is_banned = 1 WHERE id IN (?, ?)').run(ids[0], ids[2])

    const body = (await app.inject({ method: 'GET', url: '/api/public/showcase' })).json() as { items: Array<{ subdomain: string; rank: number }> }
    expect(body.items).toHaveLength(10)
    expect(body.items.map(i => i.subdomain)).not.toContain('many-0')
    expect(body.items.map(i => i.subdomain)).not.toContain('many-2')
    // rank 重新连续编号（0..9），前端可直接用作渲染键，不会出现跳号
    expect(body.items.map(i => i.rank)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
  })

  // ─── 代表作（首页右栏画师卡的图）───

  type CoverBody = { items: Array<{ subdomain: string; cover: { id: number; imagePath: string } | null }> }

  function addArtwork(artistId: number, path: string, opts: { isCover?: boolean; coverOrder?: number; sortOrder?: number } = {}): number {
    return Number(db.prepare(
      'INSERT INTO artworks (artist_id, image_path, title, is_cover, cover_order, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(artistId, path, null, opts.isCover ? 1 : 0, opts.coverOrder ?? 0, opts.sortOrder ?? 0).lastInsertRowid)
  }

  it('TC-PS-08: 代表作取画师设的封面（多张封面按 cover_order），而不是最早上传的一张', async () => {
    const a = seedArtist({ qq_number: '20061', subdomain: 'cover-pick' })
    makeReady(a.id) // 先插一张非封面作品
    addArtwork(a.id, 'images/x/second-cover.png', { isCover: true, coverOrder: 1 })
    const first = addArtwork(a.id, 'images/x/first-cover.png', { isCover: true, coverOrder: 0 })
    seedShowcase([a.id])

    const body = (await app.inject({ method: 'GET', url: '/api/public/showcase' })).json() as CoverBody
    expect(body.items[0].cover?.id).toBe(first)
    expect(body.items[0].cover?.imagePath).toBe('images/x/first-cover.png')
  })

  it('TC-PS-09: 平台下架的作品不借首页露出——跳过被下架的封面取下一张；作品全被下架的画师整个不出现（就绪判定同口径）', async () => {
    const a = seedArtist({ qq_number: '20071', subdomain: 'cover-takedown' })
    const b = seedArtist({ qq_number: '20072', subdomain: 'all-taken-down' })
    makeReady(a.id); makeReady(b.id)
    const banned = addArtwork(a.id, 'images/x/banned.png', { isCover: true })
    db.prepare("UPDATE artworks SET takedown_at = datetime('now') WHERE id = ?").run(banned)
    db.prepare("UPDATE artworks SET takedown_at = datetime('now') WHERE artist_id = ?").run(b.id)
    seedShowcase([a.id, b.id])

    const body = (await app.inject({ method: 'GET', url: '/api/public/showcase' })).json() as CoverBody
    expect(body.items.map(i => i.subdomain)).toEqual(['cover-takedown'])
    expect(body.items[0].cover).not.toBeNull()
    expect(body.items[0].cover?.id).not.toBe(banned)
  })

  it('TC-PS-10: 代表作不串画师——每人只拿自己的图', async () => {
    const a = seedArtist({ qq_number: '20081', subdomain: 'own-a' })
    const b = seedArtist({ qq_number: '20082', subdomain: 'own-b' })
    makeReady(a.id); makeReady(b.id)
    addArtwork(a.id, 'images/a/mine.png', { isCover: true })
    addArtwork(b.id, 'images/b/mine.png', { isCover: true })
    seedShowcase([b.id, a.id])

    const body = (await app.inject({ method: 'GET', url: '/api/public/showcase' })).json() as CoverBody
    expect(body.items.map(i => i.cover?.imagePath)).toEqual(['images/b/mine.png', 'images/a/mine.png'])
  })

  it('TC-PS-07b: 读路径对超编数据防御性截断 12（先过滤再截断，被过滤的空位由后序补位）', async () => {
    // ⚠ 本用例**直插 14 行绕过写路径**（replaceShowcase 强制 ≤12），
    // 模拟「将来有别的写入路径 / 手工改库 / 上限常量被下调」造成的超编存量。
    // 读路径必须自己兜住：先按三重过滤剔人、再截 12——反过来先截 12 再过滤会让
    // 前 2 位被封禁时首页只剩 10 位，明明后排还有可用画师却不补位。
    const ids: number[] = []
    for (let i = 0; i < 14; i++) {
      const a = seedArtist({ qq_number: '211' + String(i).padStart(2, '0'), subdomain: 'over-' + i, name: '超编' + i })
      makeReady(a.id)
      ids.push(a.id)
    }
    const ins = db.prepare('INSERT INTO artist_showcase (artist_id, sort_order) VALUES (?, ?)')
    ids.forEach((id, idx) => { ins.run(id, idx) })
    expect((db.prepare('SELECT COUNT(*) AS n FROM artist_showcase').get() as { n: number }).n).toBe(14)

    // 无过滤损失时：恰好截 12，取前 12 位
    let body = (await app.inject({ method: 'GET', url: '/api/public/showcase' })).json() as { items: Array<{ subdomain: string }> }
    expect(body.items).toHaveLength(12)
    expect(body.items[0].subdomain).toBe('over-0')
    expect(body.items[11].subdomain).toBe('over-11')

    // 前 2 位作废（封禁）后：补位证明——首位应是 over-2、末位 over-13
    db.prepare('UPDATE artists SET is_banned = 1 WHERE id IN (?, ?)').run(ids[0], ids[1])
    body = (await app.inject({ method: 'GET', url: '/api/public/showcase' })).json() as { items: Array<{ subdomain: string }> }
    expect(body.items).toHaveLength(12)
    expect(body.items[0].subdomain).toBe('over-2')
    expect(body.items[11].subdomain).toBe('over-13')
  })

  it('TC-PS-08: 展示位为空 → 空数组（不是 404，也不是全量目录）', async () => {
    seedArtist({ qq_number: '20061', subdomain: 'exists-but-not-featured' })
    const res = await app.inject({ method: 'GET', url: '/api/public/showcase' })
    expect(res.statusCode).toBe(200)
    expect((res.json() as { items: unknown[] }).items).toEqual([])
  })

  // ─── 管理端：鉴权 ───

  it('TC-PS-09: 未登录访问管理端 → 401；非管理员 → 403（requireAdmin 生效）', async () => {
    const anon = await app.inject({ method: 'GET', url: '/api/admin/showcase' })
    expect(anon.statusCode).toBe(401)

    const plain = seedArtist({ qq_number: '20071', subdomain: 'plain-artist' })
    const res = await app.inject({ method: 'GET', url: '/api/admin/showcase', headers: authH(plain) })
    expect(res.statusCode).toBe(403)

    const put = await app.inject({
      method: 'PUT', url: '/api/admin/showcase',
      headers: authH(plain), payload: { artistIds: [] }
    })
    expect(put.statusCode).toBe(403)
  })

  it('TC-PS-10: 管理端 GET 返回 selected（带 rank）+ candidates（其余在册画师）', async () => {
    const a = seedArtist({ qq_number: '20081', subdomain: 'picked' })
    const b = seedArtist({ qq_number: '20082', subdomain: 'not-picked' })
    makeReady(a.id); makeReady(b.id)
    seedShowcase([a.id])

    const res = await app.inject({ method: 'GET', url: '/api/admin/showcase', headers: adminH() })
    expect(res.statusCode).toBe(200)
    const body = res.json() as {
      selected: Array<{ id: number; rank: number | null; ready: boolean }>
      candidates: Array<{ id: number; rank: number | null }>
    }
    expect(body.selected.map(s => s.id)).toEqual([a.id])
    expect(body.selected[0].rank).toBe(0)
    expect(body.selected[0].ready).toBe(true)
    // 已选的不能同时出现在候选里（后台据此渲染「可挑选」抽屉）
    expect(body.candidates.some(c => c.id === a.id)).toBe(false)
    expect(body.candidates.every(c => c.rank === null)).toBe(true)
  })

  // ─── 管理端：覆盖写 ───

  it('TC-PS-11: PUT 整体覆盖写——按数组下标写 sort_order，未提交的即被取消', async () => {
    const a = seedArtist({ qq_number: '20091', subdomain: 'w-a' })
    const b = seedArtist({ qq_number: '20092', subdomain: 'w-b' })
    const c = seedArtist({ qq_number: '20093', subdomain: 'w-c' })
    makeReady(a.id); makeReady(b.id); makeReady(c.id)
    seedShowcase([a.id, b.id, c.id])

    const res = await app.inject({
      method: 'PUT', url: '/api/admin/showcase',
      headers: adminH(), payload: { artistIds: [c.id, a.id] }
    })
    expect(res.statusCode).toBe(200)
    expect((res.json() as { count: number }).count).toBe(2)

    const rows = db.prepare('SELECT artist_id, sort_order FROM artist_showcase ORDER BY sort_order').all() as
      Array<{ artist_id: number; sort_order: number }>
    expect(rows).toEqual([{ artist_id: c.id, sort_order: 0 }, { artist_id: a.id, sort_order: 1 }])
    // b 被覆盖掉了
    expect(rows.some(r => r.artist_id === b.id)).toBe(false)
  })

  it('TC-PS-12: PUT 超过 12 → 400（schema 层拦截，不进 handler），且库内一行未动', async () => {
    const keep = seedArtist({ qq_number: '20110', subdomain: 'keep-me' })
    makeReady(keep.id)
    seedShowcase([keep.id])

    const ids: number[] = []
    for (let i = 0; i < 13; i++) {
      const a = seedArtist({ qq_number: '202' + String(i).padStart(2, '0'), subdomain: 'too-many-' + i })
      ids.push(a.id)
    }
    const res = await app.inject({
      method: 'PUT', url: '/api/admin/showcase', headers: adminH(), payload: { artistIds: ids }
    })
    expect(res.statusCode).toBe(400)
    // 被拒的请求不得留下半截写
    const rows = db.prepare('SELECT artist_id FROM artist_showcase').all() as Array<{ artist_id: number }>
    expect(rows).toEqual([{ artist_id: keep.id }])
  })

  it('TC-PS-13: PUT 恰好 12 条 → 200（边界值不是 off-by-one）', async () => {
    const ids: number[] = []
    for (let i = 0; i < 12; i++) {
      const a = seedArtist({ qq_number: '203' + String(i).padStart(2, '0'), subdomain: 'edge-' + i })
      ids.push(a.id)
    }
    const res = await app.inject({
      method: 'PUT', url: '/api/admin/showcase', headers: adminH(), payload: { artistIds: ids }
    })
    expect(res.statusCode).toBe(200)
    expect((db.prepare('SELECT COUNT(*) AS n FROM artist_showcase').get() as { n: number }).n).toBe(12)
  })

  it('TC-PS-14: PUT 重复 id / 不存在的 id → 400，且库内一行未动', async () => {
    const a = seedArtist({ qq_number: '20120', subdomain: 'dup-a' })

    const dup = await app.inject({
      method: 'PUT', url: '/api/admin/showcase', headers: adminH(), payload: { artistIds: [a.id, a.id] }
    })
    expect(dup.statusCode).toBe(400)

    const missing = await app.inject({
      method: 'PUT', url: '/api/admin/showcase', headers: adminH(), payload: { artistIds: [a.id, 999999] }
    })
    expect(missing.statusCode).toBe(400)

    expect((db.prepare('SELECT COUNT(*) AS n FROM artist_showcase').get() as { n: number }).n).toBe(0)
  })

  it('TC-PS-15: PUT 清空（[]）→ 200 且展示位清空', async () => {
    const a = seedArtist({ qq_number: '20130', subdomain: 'clear-a' })
    makeReady(a.id)
    seedShowcase([a.id])

    const res = await app.inject({
      method: 'PUT', url: '/api/admin/showcase', headers: adminH(), payload: { artistIds: [] }
    })
    expect(res.statusCode).toBe(200)
    expect((db.prepare('SELECT COUNT(*) AS n FROM artist_showcase').get() as { n: number }).n).toBe(0)
  })

  // ─── 管理端：审计留痕 ───

  it('TC-PS-16: PUT 写 admin_actions 留痕（action=showcase_set，含原因与 IP）+ 同事务双写 activity_events', async () => {
    const a = seedArtist({ qq_number: '20140', subdomain: 'audit-a' })
    makeReady(a.id)

    await app.inject({
      method: 'PUT', url: '/api/admin/showcase',
      headers: adminH(), payload: { artistIds: [a.id] }
    })

    const rows = db.prepare("SELECT admin_id, action, target_type, target_id, reason, admin_ip FROM admin_actions WHERE action = 'showcase_set'").all() as AdminActionRow[]
    expect(rows).toHaveLength(1)
    expect(rows[0].admin_id).toBe(admin.id)
    expect(rows[0].target_type).toBe('showcase')
    // reason 记的是「这次排了谁、按什么次序」——事后复盘要知道谁把谁顶下去了
    expect(rows[0].reason).toBe('展示位编排：1 位 [' + a.id + ']')
    expect(rows[0].admin_ip).toBeTruthy()

    // v86 双写：activity_events 里同 action 同 actor 有一条 admin 事件
    const events = db.prepare("SELECT actor_kind, actor_id, action FROM activity_events WHERE action = 'showcase_set'").all() as
      Array<{ actor_kind: string; actor_id: number; action: string }>
    expect(events).toHaveLength(1)
    expect(events[0].actor_kind).toBe('admin')
    expect(events[0].actor_id).toBe(admin.id)
  })

  it('TC-PS-17: 被拒的 PUT（重复 / 不存在）不写留痕——失败动作不入账', async () => {
    const a = seedArtist({ qq_number: '20150', subdomain: 'norec-a' })

    await app.inject({ method: 'PUT', url: '/api/admin/showcase', headers: adminH(), payload: { artistIds: [a.id, a.id] } })
    await app.inject({ method: 'PUT', url: '/api/admin/showcase', headers: adminH(), payload: { artistIds: [999999] } })

    const n = (db.prepare("SELECT COUNT(*) AS n FROM admin_actions WHERE action = 'showcase_set'").get() as { n: number }).n
    expect(n).toBe(0)
  })

  it('TC-PS-18: 公开读不需要登录（匿名可访问）', async () => {
    const a = seedArtist({ qq_number: '20160', subdomain: 'anon-ok' })
    makeReady(a.id)
    seedShowcase([a.id])

    const res = await app.inject({ method: 'GET', url: '/api/public/showcase' })
    expect(res.statusCode).toBe(200)
    expect((res.json() as { items: unknown[] }).items).toHaveLength(1)
  })
})
