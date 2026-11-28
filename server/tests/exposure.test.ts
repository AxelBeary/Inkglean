// 展示位曝光聚合 + 画师「悄悄话」（B7 / v89）后端行为测试
//
// 钉住的四条口径（卡面验收）：
//   ① 曝光上报：批量 ≤ 40、枚举校验、未知 slug 忽略、按 (artist, day, kind, surface) 累加；
//   ② 悄悄话一天最一句；昨天 0 曝光返回 null 且**不占用当天名额**；
//   ③ 悄悄话仅限登录画师本人（别人的 slug → 403）；
//   ④ **不记录任何访客标识**——上报后表里除了计数没有别的东西可查（无 IP/UA 列）。
import { describe, it, expect, beforeEach } from 'vitest'
import { db, cleanDb, seedArtist, type ArtistRow } from './setup.js'
import { buildApp } from '../src/app.js'
import { createSession } from '../src/features/auth/auth.service.js'
import {
  exposureDay,
  exposureYesterday,
  parseExposureEvents,
  recordExposure,
  getExposureTotals,
  claimQuietNote,
  FIRST_QUIET_NOTE,
  MAX_EXPOSURE_EVENTS
} from '../src/features/exposure/exposure.service.js'
import type { FastifyInstance } from 'fastify'

const AUTH_PREFIX = 'Bearer '

function authHeader(artist: ArtistRow): Record<string, string> {
  return { authorization: AUTH_PREFIX + createSession(artist.id, artist.token_version) }
}

interface ExposureRow {
  artist_id: number
  day: string
  kind: string
  surface: string
  count: number
}

function rowsOf(artistId: number): ExposureRow[] {
  return db.prepare('SELECT * FROM artist_exposure_daily WHERE artist_id = ? ORDER BY kind, surface').all(artistId) as ExposureRow[]
}

/** 造「昨天该画师有 N 次 impression」的种子行（day 用同一条时区逻辑算，避免测试与实现口径分叉） */
function seedYesterday(artistId: number, kind: string, surface: string, count: number): void {
  db.prepare('INSERT INTO artist_exposure_daily (artist_id, day, kind, surface, count) VALUES (?, ?, ?, ?, ?)')
    .run(artistId, exposureYesterday(), kind, surface, count)
}

describe('曝光聚合：日界时区（固定 Asia/Shanghai）', () => {
  it('TC-EXP-00: exposureDay 与进程 TZ 无关，且 yesterday 恰为前一日（跨月/跨年边界正确）', () => {
    // 2026-12-31T15:59:59Z = 2026-12-31 23:59:59 +08:00
    const beforeMidnight = new Date('2026-12-31T15:59:59Z')
    expect(exposureDay(beforeMidnight)).toBe('2026-12-31')
    // 2026-12-31T16:00:00Z = 2027-01-01 00:00:00 +08:00 —— 跨年边界
    const afterMidnight = new Date('2026-12-31T16:00:00Z')
    expect(exposureDay(afterMidnight)).toBe('2027-01-01')
    expect(exposureYesterday(afterMidnight)).toBe('2026-12-31')
    // 跨月边界
    expect(exposureYesterday(new Date('2026-03-01T04:00:00Z'))).toBe('2026-02-28')
  })
})

describe('曝光聚合：parseExposureEvents（枚举校验 / 长度 / 批量上限）', () => {
  it('TC-EXP-01: 枚举外 kind/surface、空 slug、超长 slug 逐条丢弃，合法条目全留', () => {
    const parsed = parseExposureEvents({
      events: [
        { slug: 'alice', kind: 'impression', surface: 'hub' },
        { slug: 'alice', kind: 'ghost', surface: 'hub' },
        { slug: 'alice', kind: 'impression', surface: 'nowhere' },
        { slug: '', kind: 'impression', surface: 'hub' },
        { slug: 'x'.repeat(65), kind: 'impression', surface: 'hub' },
        { slug: 'bob', kind: 'peek', surface: 'peek' },
        { slug: 'bob', kind: 'visit', surface: 'list' }
      ]
    })
    expect(parsed).toEqual([
      { slug: 'alice', kind: 'impression', surface: 'hub' },
      { slug: 'bob', kind: 'peek', surface: 'peek' },
      { slug: 'bob', kind: 'visit', surface: 'list' }
    ])
  })

  it('TC-EXP-02: 批量超 40 条只取前 40（卡面「批量 ≤ 40」，不报错）', () => {
    const events = Array.from({ length: 60 }, () => ({ slug: 'alice', kind: 'impression', surface: 'hub' }))
    expect(parseExposureEvents({ events })).toHaveLength(MAX_EXPOSURE_EVENTS)
    expect(MAX_EXPOSURE_EVENTS).toBe(40)
  })

  it('TC-EXP-03: 非数组 / 缺 events / 非对象条目一律返回空数组，不抛错', () => {
    expect(parseExposureEvents({})).toEqual([])
    expect(parseExposureEvents({ events: 'nope' })).toEqual([])
    expect(parseExposureEvents(null)).toEqual([])
    expect(parseExposureEvents({ events: [null, 3, 'x'] })).toEqual([])
  })
})

describe('曝光聚合：recordExposure（未知 slug 忽略 / 四维累加）', () => {
  beforeEach(() => { cleanDb() })

  it('TC-EXP-04: 未知 slug 直接忽略，已知 slug 按 (kind, surface) 各自成行且同批内先合并', () => {
    const artist = seedArtist({ qq_number: '80001', subdomain: 'exp-a' })
    const received = recordExposure([
      { slug: 'exp-a', kind: 'impression', surface: 'hub' },
      { slug: 'exp-a', kind: 'impression', surface: 'hub' },
      { slug: 'exp-a', kind: 'peek', surface: 'peek' },
      { slug: 'nobody', kind: 'impression', surface: 'hub' }
    ])
    expect(received).toBe(3) // 未知 slug 不计入 received
    expect(rowsOf(artist.id)).toEqual([
      { artist_id: artist.id, day: exposureDay(), kind: 'impression', surface: 'hub', count: 2 },
      { artist_id: artist.id, day: exposureDay(), kind: 'peek', surface: 'peek', count: 1 }
    ])
  })

  it('TC-EXP-05: 跨请求累加（ON CONFLICT DO UPDATE count+excluded），不是覆盖', () => {
    const artist = seedArtist({ qq_number: '80002', subdomain: 'exp-b' })
    recordExposure([{ slug: 'exp-b', kind: 'impression', surface: 'hub' }])
    recordExposure([{ slug: 'exp-b', kind: 'impression', surface: 'hub' }])
    recordExposure([{ slug: 'exp-b', kind: 'impression', surface: 'hub' }])
    expect(rowsOf(artist.id)[0].count).toBe(3)
  })

  it('TC-EXP-06: 软删画师的 slug 视为未知（不计数），且不留孤儿行', () => {
    const artist = seedArtist({ qq_number: '80003', subdomain: 'exp-c' })
    db.prepare("UPDATE artists SET deleted_at = datetime('now') WHERE id = ?").run(artist.id)
    expect(recordExposure([{ slug: 'exp-c', kind: 'impression', surface: 'hub' }])).toBe(0)
    expect(rowsOf(artist.id)).toEqual([])
  })

  it('TC-EXP-07: **不记录任何访客标识**——表里只有五列，没有任何 ip/ua/cookie/session 列', () => {
    const cols = (db.prepare('PRAGMA table_info(artist_exposure_daily)').all() as Array<{ name: string }>).map(c => c.name)
    expect(cols).toEqual(['artist_id', 'day', 'kind', 'surface', 'count'])
    for (const forbidden of ['ip', 'ua', 'user_agent', 'cookie', 'session', 'fingerprint', 'anon_id', 'visitor']) {
      expect(cols).not.toContain(forbidden)
    }
  })
})

describe('悄悄话：claimQuietNote（一天一句 / 0 曝光不说话且不占名额 / 首次文案）', () => {
  beforeEach(() => { cleanDb() })

  it('TC-QN-01: 昨天 0 曝光 → null，且**不占用当天名额**（quiet_note_day 仍为 NULL）', () => {
    const artist = seedArtist({ qq_number: '80101', subdomain: 'qn-a' })
    expect(claimQuietNote(artist.id)).toBeNull()
    const row = db.prepare('SELECT quiet_note_day FROM artists WHERE id = ?').get(artist.id) as { quiet_note_day: string | null }
    expect(row.quiet_note_day).toBeNull()
    // 名额没用掉：今天晚些时候真有曝光了，同一天仍能说（模拟「昨天的计数后来补齐」）
    seedYesterday(artist.id, 'impression', 'hub', 5)
    expect(claimQuietNote(artist.id)).toBe(FIRST_QUIET_NOTE)
  })

  it('TC-QN-02: 首次露出只说「已经在展示位里了」，不需要画师做任何设置', () => {
    const artist = seedArtist({ qq_number: '80102', subdomain: 'qn-b' })
    seedYesterday(artist.id, 'impression', 'hub', 3)
    expect(claimQuietNote(artist.id)).toBe(FIRST_QUIET_NOTE)
    expect(FIRST_QUIET_NOTE).toContain('展示位')
    // 首句不含数字（口径：第一次不报数据，只报「你在里面」）
    expect(FIRST_QUIET_NOTE).not.toMatch(/\d/)
  })

  it('TC-QN-03: 说过一次后，同一天第二次返回 null（quiet_note_day 已写今天）', () => {
    const artist = seedArtist({ qq_number: '80103', subdomain: 'qn-c' })
    seedYesterday(artist.id, 'impression', 'hub', 2)
    expect(claimQuietNote(artist.id)).toBe(FIRST_QUIET_NOTE)
    expect(claimQuietNote(artist.id)).toBeNull()
    const row = db.prepare('SELECT quiet_note_day FROM artists WHERE id = ?').get(artist.id) as { quiet_note_day: string }
    expect(row.quiet_note_day).toBe(exposureDay())
  })

  it('TC-QN-04: 第二次以后报数字，为 0 的分句省略（peek=0 只说看到 N 次）', () => {
    const artist = seedArtist({ qq_number: '80104', subdomain: 'qn-d' })
    // 先过一次「首次」把 quiet_note_day 写成过去某天
    db.prepare('UPDATE artists SET quiet_note_day = ? WHERE id = ?').run('2020-01-01', artist.id)
    seedYesterday(artist.id, 'impression', 'hub', 7)
    seedYesterday(artist.id, 'peek', 'peek', 0) // 0 行不该被写，这里只造 impression
    const note = claimQuietNote(artist.id)
    expect(note).toBe('昨天，你的主页被看到 7 次。')
    expect(note).not.toContain('点开了预览')
    expect(note).not.toContain('走进了你的主页')
  })

  it('TC-QN-05: 三档都有时全部分句，且访问数与预览数并入同一句', () => {
    const artist = seedArtist({ qq_number: '80105', subdomain: 'qn-e' })
    db.prepare('UPDATE artists SET quiet_note_day = ? WHERE id = ?').run('2020-01-01', artist.id)
    seedYesterday(artist.id, 'impression', 'hub', 12)
    seedYesterday(artist.id, 'peek', 'peek', 3)
    seedYesterday(artist.id, 'visit', 'list', 2)
    expect(claimQuietNote(artist.id)).toBe('昨天，你的主页被看到 12 次，3 位点开了预览，2 位走进了你的主页。')
  })

  it('TC-QN-06: 只看「昨天」——今天的曝光不会让悄悄话提前开口；前天的也不会', () => {
    const artist = seedArtist({ qq_number: '80106', subdomain: 'qn-f' })
    db.prepare('INSERT INTO artist_exposure_daily (artist_id, day, kind, surface, count) VALUES (?, ?, ?, ?, ?)')
      .run(artist.id, exposureDay(), 'impression', 'hub', 9)
    const twoDaysAgo = exposureDay(new Date(Date.now() - 2 * 86_400_000))
    db.prepare('INSERT INTO artist_exposure_daily (artist_id, day, kind, surface, count) VALUES (?, ?, ?, ?, ?)')
      .run(artist.id, twoDaysAgo, 'impression', 'hub', 9)
    expect(claimQuietNote(artist.id)).toBeNull()
  })

  it('TC-QN-07: 软删画师不产生悄悄话；getExposureTotals 缺档按 0', () => {
    const artist = seedArtist({ qq_number: '80107', subdomain: 'qn-g' })
    seedYesterday(artist.id, 'impression', 'hub', 4)
    db.prepare("UPDATE artists SET deleted_at = datetime('now') WHERE id = ?").run(artist.id)
    expect(claimQuietNote(artist.id)).toBeNull()
    expect(getExposureTotals(artist.id, exposureYesterday())).toEqual({ impression: 4, peek: 0, visit: 0 })
    expect(getExposureTotals(artist.id, '1970-01-01')).toEqual({ impression: 0, peek: 0, visit: 0 })
  })

  it('TC-QN-08: 并发抢占——同一画师连续两次调用只有一次拿到句子（条件 UPDATE 的 changes=1）', () => {
    const artist = seedArtist({ qq_number: '80108', subdomain: 'qn-h' })
    seedYesterday(artist.id, 'impression', 'hub', 1)
    const first = claimQuietNote(artist.id)
    const second = claimQuietNote(artist.id)
    expect(first).toBe(FIRST_QUIET_NOTE)
    expect(second).toBeNull()
    // 直接验证 SQL 条件：把 quiet_note_day 置成今天后再更新，changes 必为 0
    const changes = db.prepare(
      'UPDATE artists SET quiet_note_day = ? WHERE id = ? AND (quiet_note_day IS NULL OR quiet_note_day <> ?)'
    ).run(exposureDay(), artist.id, exposureDay()).changes
    expect(changes).toBe(0)
  })
})

describe('HTTP 面：/api/portal/exposure 与 /api/studio/:slug/quiet-note', () => {
  let app: FastifyInstance
  beforeEach(async () => {
    cleanDb()
    app = await buildApp({ logger: false })
  })

  it('TC-API-EXP-01: 公开上报 200 { ok, received, ignored }，无需登录、不设 cookie', async () => {
    const artist = seedArtist({ qq_number: '80201', subdomain: 'api-a' })
    const res = await app.inject({
      method: 'POST',
      url: '/api/portal/exposure',
      payload: { events: [
        { slug: 'api-a', kind: 'impression', surface: 'hub' },
        { slug: 'api-a', kind: 'impression', surface: 'hub' },
        { slug: 'ghost-slug', kind: 'impression', surface: 'hub' },
        { slug: 'api-a', kind: 'bad-kind', surface: 'hub' }
      ] }
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ ok: true, received: 2, ignored: 2 })
    expect(res.headers['set-cookie']).toBeUndefined()
    expect(rowsOf(artist.id)[0].count).toBe(2)
    await app.close()
  })

  it('TC-API-EXP-02: 空 events 数组 200 且零入库（不报错，埋点永不打断业务）', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/portal/exposure', payload: { events: [] } })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ ok: true, received: 0, ignored: 0 })
    await app.close()
  })

  it('TC-API-EXP-03: 缺 events 字段 → 400 VALIDATION（结构彻底不对才走错误路径）', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/portal/exposure', payload: {} })
    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('VALIDATION')
    await app.close()
  })

  it('TC-API-QN-01: 未登录 → 401（悄悄话只给登录画师）', async () => {
    seedArtist({ qq_number: '80202', subdomain: 'api-b' })
    const res = await app.inject({ method: 'POST', url: '/api/studio/api-b/quiet-note' })
    expect(res.statusCode).toBe(401)
    await app.close()
  })

  it('TC-API-QN-02: 登录画师用别人的 slug → 403 ARTIST_SLUG_MISMATCH', async () => {
    const mine = seedArtist({ qq_number: '80203', subdomain: 'api-c' })
    seedArtist({ qq_number: '80204', subdomain: 'api-other' })
    const res = await app.inject({
      method: 'POST',
      url: '/api/studio/api-other/quiet-note',
      headers: authHeader(mine)
    })
    expect(res.statusCode).toBe(403)
    expect(res.json().code).toBe('ARTIST_SLUG_MISMATCH')
    await app.close()
  })

  it('TC-API-QN-03: 本人 + 昨天有曝光 → 首句；再请求一次 → null（一天一句落库）', async () => {
    const mine = seedArtist({ qq_number: '80205', subdomain: 'api-d' })
    seedYesterday(mine.id, 'impression', 'hub', 6)
    const first = await app.inject({ method: 'POST', url: '/api/studio/api-d/quiet-note', headers: authHeader(mine) })
    expect(first.statusCode).toBe(200)
    expect(first.json()).toEqual({ note: FIRST_QUIET_NOTE })
    const second = await app.inject({ method: 'POST', url: '/api/studio/api-d/quiet-note', headers: authHeader(mine) })
    expect(second.json()).toEqual({ note: null })
    await app.close()
  })

  it('TC-API-QN-04: 本人 + 昨天 0 曝光 → note null，且 artists.quiet_note_day 仍为 NULL', async () => {
    const mine = seedArtist({ qq_number: '80206', subdomain: 'api-e' })
    const res = await app.inject({ method: 'POST', url: '/api/studio/api-e/quiet-note', headers: authHeader(mine) })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ note: null })
    const row = db.prepare('SELECT quiet_note_day FROM artists WHERE id = ?').get(mine.id) as { quiet_note_day: string | null }
    expect(row.quiet_note_day).toBeNull()
    await app.close()
  })
})
