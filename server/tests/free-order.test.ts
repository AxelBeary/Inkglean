// issue #188-9 收尾：无偿单保留尺寸档位、跳过整条金额链
// 产品拍板：final_price_cents 为 NULL 即无偿；艺术家又要把画风/尺寸留在订单上。
// 契约：POST /api/artist/orders/manual 的 freeOrder=true 时
//   1) styleSizeId 照常校验归属/存在/可接单并落库；
//   2) total_price_cents / final_price_cents / price_snapshot / quote_snapshot 全 NULL；
//   3) 不生成价格明细、分期、收款条目（增项在无偿单里同样不计价、不落明细）；
//   4) freeOrder 同时夹带价格字段 → 400（明确拒绝，不静默吞）；
//   5) freeOrder 缺省/false → 与改造前逐字节一致（本文件用回归用例钉住）。
// 全部走真实 HTTP 入口（app.inject），不直调内部函数。
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { db, cleanDb, seedArtist } from './setup.js'
import { createSession } from '../src/features/auth/auth.service.js'
import { buildApp } from '../src/app.js'
import * as styleService from '../src/features/pricing/style.service.js'

// ─── 辅助 ───

/** 订单金额相关列（只取断言需要的列，避免把 OrderDetail 全字段搬进测试） */
interface MoneyColumns {
  style_size_id: number | null
  total_price_cents: number | null
  final_price_cents: number | null
  price_snapshot: number | null
  quote_snapshot: string | null
  free_revision_limit: number
}

type MoneyTable = 'order_price_breakdown' | 'order_payment_installments' | 'order_price_entries' | 'order_extra_items'

function orderColumns(orderId: number): MoneyColumns {
  return db.prepare(
    'SELECT style_size_id, total_price_cents, final_price_cents, price_snapshot, quote_snapshot, free_revision_limit FROM orders WHERE id = ?'
  ).get(orderId) as MoneyColumns
}

function countRows(table: MoneyTable, orderId: number): number {
  return (db.prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE order_id = ?`).get(orderId) as { c: number }).c
}

/** 断言「这条单没有任何金额产物」——四个金额列 + 四张金额表全空 */
function expectNoMoney(orderId: number): void {
  const row = orderColumns(orderId)
  expect(row.total_price_cents).toBeNull()
  expect(row.final_price_cents).toBeNull()
  expect(row.price_snapshot).toBeNull()
  expect(row.quote_snapshot).toBeNull()
  expect(countRows('order_price_breakdown', orderId)).toBe(0)
  expect(countRows('order_payment_installments', orderId)).toBe(0)
  expect(countRows('order_price_entries', orderId)).toBe(0)
  expect(countRows('order_extra_items', orderId)).toBe(0)
}

/** 场景：画师 + 收款工作流 + 画风 + 三档尺寸（含橱窗款）+ 一个数量增项 */
function setupScene() {
  const artist = seedArtist({ qq_number: '88401', subdomain: 'free-order' })
  const insertStage = db.prepare(
    'INSERT INTO artist_workflow_stages (artist_id, name, sort_order, takes_payment, basis_points) VALUES (?, ?, ?, 1, ?)'
  )
  insertStage.run(artist.id, '定金', 1, 3000)
  insertStage.run(artist.id, '尾款', 2, 7000)

  const tplQty = styleService.createAddonTemplate(artist.id, {
    name: '加人', control_type: 'quantity', price_mode: 'fixed', default_price: 100, unit_label: '人'
  })
  const style = styleService.createArtStyle(artist.id, { name: '日系', importAddons: false })
  const sizeAvatar = styleService.createStyleSize(artist.id, style.id, { name: '头像', base_price: 200 })
  // free_revisions=3：档位自带的免费修改次数不是金额，无偿单也应照旧快照
  const sizeFull = styleService.createStyleSize(artist.id, style.id, { name: '全身', base_price: 600, free_revisions: 3 })
  const sizeShowcase = styleService.createStyleSize(artist.id, style.id, { name: '橱窗款', base_price: 500, display_status: 'showcase' })

  styleService.setStyleAddons(artist.id, style.id, [{ addon_template_id: tplQty.id }])
  const addonQty = styleService.getStyleAddons(style.id).find(a => a.addon_template_id === tplQty.id)!

  return { artist, sizeAvatar, sizeFull, sizeShowcase, addonQty }
}

function authHeaders(artist: { id: number; token_version: number }): Record<string, string> {
  return { Authorization: `Bearer ${createSession(artist.id, artist.token_version)}` }
}

describe('无偿单保留档位 (POST /api/artist/orders/manual · #188-9 收尾)', () => {
  let app: FastifyInstance

  beforeEach(async () => {
    cleanDb()
    app = await buildApp({ logger: false })
    await app.ready()
  })

  afterEach(() => app.close())

  it('无偿 + 档位 + 增项 → 200：尺寸落库，四列金额全 NULL，无明细/分期/收款条目', async () => {
    const { artist, sizeFull, addonQty } = setupScene()

    const res = await app.inject({
      method: 'POST',
      url: '/api/artist/orders/manual',
      headers: authHeaders(artist),
      payload: {
        clientQq: '88402',
        freeOrder: true,
        styleSizeId: sizeFull.id,
        styleAddons: [{ styleAddonId: addonQty.id, quantity: 2 }]
      }
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.id).toBeTypeOf('number')
    // 响应体先对齐前端：总价为 null（= 无偿），档位信息在
    expect(body.total_price_cents).toBeNull()
    expect(body.style_size_id).toBe(sizeFull.id)

    const row = orderColumns(body.id)
    expect(row.style_size_id).toBe(sizeFull.id)
    expect(row.free_revision_limit).toBe(3)
    expectNoMoney(body.id)
  })

  it('无偿无档位 → 200：仍是一张无价单（金额全 NULL）', async () => {
    const { artist } = setupScene()

    const res = await app.inject({
      method: 'POST',
      url: '/api/artist/orders/manual',
      headers: authHeaders(artist),
      payload: { clientQq: '88403', freeOrder: true }
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.style_size_id).toBeNull()
    expect(body.total_price_cents).toBeNull()
    expectNoMoney(body.id)
  })

  it.each([
    ['finalPriceCents', 12345],
    ['totalPriceCents', 12345],
    ['quoteSnapshot', '基础¥600 → 总价 ¥600']
  ] as const)('无偿单夹带 %s → 400 且不建单', async (field, value) => {
    const { artist, sizeFull } = setupScene()

    const res = await app.inject({
      method: 'POST',
      url: '/api/artist/orders/manual',
      headers: authHeaders(artist),
      payload: { clientQq: '88404', freeOrder: true, styleSizeId: sizeFull.id, [field]: value }
    })

    expect(res.statusCode).toBe(400)
    const body = res.json()
    expect(body.code).toBe('VALIDATION')
    expect(body.detail.message).toContain('无偿单不接受价格字段')
    expect(body.detail.fields).toEqual([field])
    // 拒绝在事务之前：库里不该留下半张单
    expect((db.prepare('SELECT COUNT(*) AS c FROM orders').get() as { c: number }).c).toBe(0)
  })

  it('无偿单档位校验照旧：外部画师的档位 → 404，橱窗款 → 400', async () => {
    const { artist, sizeShowcase } = setupScene()
    const other = seedArtist({ qq_number: '88405', subdomain: 'free-order-other' })
    const otherStyle = styleService.createArtStyle(other.id, { name: '别人的画风', importAddons: false })
    const otherSize = styleService.createStyleSize(other.id, otherStyle.id, { name: '别人的档位', base_price: 999 })

    const foreign = await app.inject({
      method: 'POST',
      url: '/api/artist/orders/manual',
      headers: authHeaders(artist),
      payload: { clientQq: '88406', freeOrder: true, styleSizeId: otherSize.id }
    })
    expect(foreign.statusCode).toBe(404)
    expect(foreign.json().code).toBe('STYLE_SIZE_NOT_FOUND')

    const showcase = await app.inject({
      method: 'POST',
      url: '/api/artist/orders/manual',
      headers: authHeaders(artist),
      payload: { clientQq: '88407', freeOrder: true, styleSizeId: sizeShowcase.id }
    })
    expect(showcase.statusCode).toBe(400)
    expect(showcase.json().code).toBe('STYLE_SIZE_NOT_AVAILABLE')
  })

  it('无偿单带折扣码 → 400（无计价基准，不静默忽略）', async () => {
    const { artist, sizeFull } = setupScene()

    const res = await app.inject({
      method: 'POST',
      url: '/api/artist/orders/manual',
      headers: authHeaders(artist),
      payload: { clientQq: '88408', freeOrder: true, styleSizeId: sizeFull.id, discountCode: 'FREE10' }
    })

    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('VALIDATION')
    expect((db.prepare('SELECT COUNT(*) AS c FROM orders').get() as { c: number }).c).toBe(0)
  })

  it('回归·普通单不带 freeOrder：引擎照常算价，明细/分期/收款条目照旧', async () => {
    const { artist, sizeFull, addonQty } = setupScene()

    const res = await app.inject({
      method: 'POST',
      url: '/api/artist/orders/manual',
      headers: authHeaders(artist),
      payload: {
        clientQq: '88409',
        styleSizeId: sizeFull.id,
        styleAddons: [{ styleAddonId: addonQty.id, quantity: 2 }]
      }
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    // 600 + 100×2 = 800 元 → 80000 分
    expect(body.total_price_cents).toBe(80000)
    const row = orderColumns(body.id)
    expect(row.style_size_id).toBe(sizeFull.id)
    expect(row.total_price_cents).toBe(80000)
    expect(row.final_price_cents).toBe(80000)
    expect(row.price_snapshot).toBe(600)
    expect(row.quote_snapshot).toContain('基础¥600')
    expect(countRows('order_price_breakdown', body.id)).toBe(2) // base + 数量增项
    expect(countRows('order_payment_installments', body.id)).toBe(2) // 定金/尾款
    expect(countRows('order_price_entries', body.id)).toBe(1) // 初始报价 base 条目
  })

  it('回归·显式 freeOrder=false 与不传等价（默认值不改既有行为）', async () => {
    const { artist, sizeAvatar } = setupScene()

    const res = await app.inject({
      method: 'POST',
      url: '/api/artist/orders/manual',
      headers: authHeaders(artist),
      payload: { clientQq: '88410', freeOrder: false, styleSizeId: sizeAvatar.id }
    })

    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.total_price_cents).toBe(20000)
    expect(orderColumns(body.id).final_price_cents).toBe(20000)
  })
})
