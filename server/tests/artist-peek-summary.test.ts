import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { db, cleanDb, seedArtist } from './setup.js'
import { buildApp } from '../src/app.js'
import { listPublicArtistCards, stripHtmlToSummary } from '../src/features/artist/artist.service.js'

// ============================================
// REQ-046 W3-2：门户预览卡服务端单次聚合（防 N+1 + 隐私/隐藏边界）
// ============================================

function seedArtwork(artistId: number, path = 'images/demo.png'): void {
  db.prepare('INSERT INTO artworks (artist_id, image_path, title) VALUES (?, ?, ?)').run(artistId, path, 'demo')
}

function seedStyle(artistId: number, name: string, opts: { isActive?: number; sortOrder?: number } = {}): number {
  const res = db.prepare(
    'INSERT INTO art_styles (artist_id, name, is_active, sort_order) VALUES (?, ?, ?, ?)'
  ).run(artistId, name, opts.isActive ?? 1, opts.sortOrder ?? 0)
  return Number(res.lastInsertRowid)
}

function seedSize(
  styleId: number,
  name: string,
  basePrice: number,
  opts: { displayStatus?: 'available' | 'showcase' | 'closed'; sortOrder?: number } = {}
): void {
  db.prepare(
    'INSERT INTO style_sizes (art_style_id, name, base_price, display_status, sort_order) VALUES (?, ?, ?, ?, ?)'
  ).run(styleId, name, basePrice, opts.displayStatus ?? 'available', opts.sortOrder ?? 0)
}

function seedRules(artistId: number, html: string): void {
  db.prepare(
    'INSERT INTO commission_rules (artist_id, content) VALUES (?, ?) ON CONFLICT(artist_id) DO UPDATE SET content = excluded.content'
  ).run(artistId, html)
}

describe('W3-2 公开画师预览聚合（listPublicArtistCards / GET /api/artists）', () => {
  let app: FastifyInstance

  beforeEach(async () => {
    cleanDb()
    if (!app) {
      app = await buildApp({ logger: false })
      await app.ready()
    }
  })

  afterAll(async () => {
    await app?.close()
  })

  it('防 N+1：1 位画师与 8 位画师的 db.prepare 调用次数完全恒定（O(1) 批量查询）', () => {
    const a1 = seedArtist({ qq_number: '50001', subdomain: 'peek1', name: '画师1', multi_style_enabled: 1 })
    seedArtwork(a1.id)
    const s1 = seedStyle(a1.id, '日系')
    seedSize(s1, '头像', 120)
    seedRules(a1.id, '<p>请先阅读须知再下单。</p>')

    const spy1 = vi.spyOn(db, 'prepare')
    const one = listPublicArtistCards()
    const queriesForOne = spy1.mock.calls.length
    spy1.mockRestore()
    expect(one).toHaveLength(1)

    for (let i = 2; i <= 8; i++) {
      const a = seedArtist({ qq_number: String(50000 + i), subdomain: `peek${i}`, name: `画师${i}`, multi_style_enabled: 1 })
      seedArtwork(a.id)
      const st = seedStyle(a.id, `画风${i}`)
      seedSize(st, '半身', 200 + i * 10)
      seedRules(a.id, `<p>画师 ${i} 的约稿须知</p>`)
    }

    const spy8 = vi.spyOn(db, 'prepare')
    const eight = listPublicArtistCards()
    const queriesForEight = spy8.mock.calls.length
    spy8.mockRestore()

    expect(eight).toHaveLength(8)
    expect(queriesForEight).toBe(queriesForOne)
  })

  it('聚合价格区间、公开画风、纯文本须知与未过期公告，严格排除 closed 尺寸与非默认画风', async () => {
    // 1) 多画风关闭：只允许纳入默认第一启用画风，次画风和停用画风与 closed 尺寸均不得泄漏
    const single = seedArtist({ qq_number: '50101', subdomain: 'singlemode', name: '单画风画师' })
    db.prepare('UPDATE artists SET multi_style_enabled = 0, announcement = ?, announcement_expires_at = ? WHERE id = ?')
      .run('本月接单正常', '2099-12-31', single.id)
    seedArtwork(single.id)
    seedStyle(single.id, '已停用画风', { isActive: 0, sortOrder: 0 })
    const defStyle = seedStyle(single.id, '水墨默认', { isActive: 1, sortOrder: 1 })
    seedSize(defStyle, '闭档特价', 10, { displayStatus: 'closed', sortOrder: 0 })
    seedSize(defStyle, '头像', 150, { displayStatus: 'available', sortOrder: 1 })
    seedSize(defStyle, '立绘展示', 480, { displayStatus: 'showcase', sortOrder: 2 })
    const secStyle = seedStyle(single.id, '次画风不可见', { isActive: 1, sortOrder: 2 })
    seedSize(secStyle, '超低价次画风', 50, { displayStatus: 'available', sortOrder: 0 })
    seedRules(single.id, '<h2>须知</h2><p>不支持加急；<b>商稿×2</b> &amp; 不接同人。</p><script>alert(1)</script>')

    // 2) 多画风开启 + 已过期公告（公告应为 null）
    const multi = seedArtist({ qq_number: '50102', subdomain: 'multimode', name: '多画风画师' })
    db.prepare('UPDATE artists SET multi_style_enabled = 1, announcement = ?, announcement_expires_at = ? WHERE id = ?')
      .run('过期公告不可展示', '2020-01-01', multi.id)
    seedArtwork(multi.id)
    const m1 = seedStyle(multi.id, 'Q版', { sortOrder: 1 })
    seedSize(m1, '头像', 80)
    const m2 = seedStyle(multi.id, '厚涂', { sortOrder: 2 })
    seedSize(m2, '全身', 600)

    const res = await app.inject({ method: 'GET', url: '/api/artists' })
    expect(res.statusCode).toBe(200)
    const list = res.json() as Array<{
      subdomain: string
      priceSummary: { minPrice: number; maxPrice: number; styleNames: string[]; sizeCount: number } | null
      noticeSummary: string | null
      announcement: string | null
    }>

    const singleItem = list.find(a => a.subdomain === 'singlemode')
    expect(singleItem).toBeDefined()
    expect(singleItem?.priceSummary).toEqual({
      minPrice: 150,
      maxPrice: 480,
      styleNames: ['水墨默认'],
      sizeCount: 2
    })
    expect(singleItem?.noticeSummary).toContain('不支持加急')
    expect(singleItem?.noticeSummary).toContain('商稿×2 & 不接同人')
    expect(singleItem?.noticeSummary).not.toContain('<')
    expect(singleItem?.noticeSummary).not.toContain('alert(1)')
    expect(singleItem?.announcement).toBe('本月接单正常')

    const multiItem = list.find(a => a.subdomain === 'multimode')
    expect(multiItem?.priceSummary).toEqual({
      minPrice: 80,
      maxPrice: 600,
      styleNames: ['Q版', '厚涂'],
      sizeCount: 2
    })
    expect(multiItem?.announcement).toBeNull()
  })

  it('隐私/隐藏边界：hidden / 平台下架 / 封禁画师全部排除在目录响应外', async () => {
    const visible = seedArtist({ qq_number: '50201', subdomain: 'vis1', status: 'open' })
    const hidden = seedArtist({ qq_number: '50202', subdomain: 'hid1', status: 'hidden' })
    const banned = seedArtist({ qq_number: '50203', subdomain: 'ban1', status: 'open' })
    db.prepare('UPDATE artists SET is_banned = 1 WHERE id = ?').run(banned.id)
    const takedown = seedArtist({ qq_number: '50204', subdomain: 'td1', status: 'open' })
    db.prepare('UPDATE artists SET home_takedown_at = ? WHERE id = ?').run('2026-12-01T00:00:00Z', takedown.id)

    for (const a of [visible, hidden, banned, takedown]) {
      seedArtwork(a.id)
      const st = seedStyle(a.id, '日系')
      seedSize(st, '头像', 100)
      seedRules(a.id, `<p>${a.subdomain} 私密须知</p>`)
    }

    const res = await app.inject({ method: 'GET', url: '/api/artists' })
    expect(res.statusCode).toBe(200)
    const list = res.json() as Array<{ subdomain: string }>
    expect(list.map(a => a.subdomain)).toEqual(['vis1'])
  })

  it('stripHtmlToSummary 经 DOMPurify 剥离标签、防止双重反转义并按码点安全截断', () => {
    expect(stripHtmlToSummary('<p>  </p>')).toBeNull()
    expect(stripHtmlToSummary('<div>第一行<br/>第二行</div>')).toBe('第一行 第二行')
    expect(stripHtmlToSummary('<script>alert(1)</script ><p>正文</p>')).toBe('正文')
    expect(stripHtmlToSummary('<script>unclosed_xss')).toBeNull()
    expect(stripHtmlToSummary('<p>&amp;lt;b&amp;gt;不二次解码</p>')).toBe('&lt;b&gt;不二次解码')
    const longText = '<p>' + '约'.repeat(200) + '</p>'
    const trimmed = stripHtmlToSummary(longText, 20)
    expect(trimmed).toBe('约'.repeat(20) + '…')
    // Emoji 代理对不被拦腰截断（不产生孤立代理码元）
    const emojiTrimmed = stripHtmlToSummary('<p>🎨🖌️✨🖋️🌟</p>', 3)
    expect(emojiTrimmed).toBe('🎨🖌️…')
  })
})
