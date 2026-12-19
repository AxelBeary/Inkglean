import { describe, it, expect, beforeEach } from 'vitest'
import { db, cleanDb, seedArtist, type ArtistRow } from './setup.js'
import * as orderService from '../src/features/order/order.service.js'
import * as orderStatsService from '../src/features/order/order-stats.service.js'
import * as orderQueueService from '../src/features/order/order-queue.service.js'
import * as orderGalleryService from '../src/features/order/order-gallery.service.js'
import * as orderWorkflowService from '../src/features/order/order-workflow.service.js'
import { seedArtistStages } from '../src/features/artist/workflow.service.js'
import type { OrderDetail } from '../src/types/entities.js'

/** 备注行（OrderDetail.notes 类型未含展示字段，按运行期实际结构收窄） */
interface NoteRow { id?: number; content: string; created_by: string; image_path: string | null }
/** 焦点图模式字段（OrderDetail 类型未声明，运行期返回） */
interface FocusOrderDetail extends OrderDetail { focus_image_mode: string }

/** SPEC-PRICE-2：为画师建默认画风 + 指定尺寸（替代旧 price_tiers 种子） */
function seedStyleSize(artistId: number, name: string, price: number): { id: number } {
  let style = db.prepare('SELECT id FROM art_styles WHERE artist_id = ?').get(artistId) as { id: number } | undefined
  if (!style) {
    db.prepare("INSERT INTO art_styles (artist_id, name, sort_order, is_active) VALUES (?, '默认', 0, 1)").run(artistId)
    style = db.prepare('SELECT id FROM art_styles WHERE artist_id = ?').get(artistId) as { id: number } | undefined
  }
  db.prepare('INSERT INTO style_sizes (art_style_id, name, base_price, sort_order) VALUES (?, ?, ?, 0)').run(style!.id, name, price)
  return db.prepare('SELECT * FROM style_sizes WHERE art_style_id = ? AND name = ?').get(style!.id, name) as { id: number }
}

describe('订单服务 (Order Service)', () => {
  let artist: ArtistRow

  beforeEach(() => {
    cleanDb()
    artist = seedArtist({ qq_number: '11111', subdomain: 'alice' })
  })

  // TC-O-01: 创建订单 — 正常流程（订单号 = 身份码-序号）
  it('TC-O-01: 创建订单返回正确格式', () => {
    const order = orderService.createOrder({
      artistId: artist.id,
      clientQq: '123456',
      source: 'self'
    })

    expect(order.order_no).toBe('ALICE-001')
    expect(order.status).toBe('pending')
    expect(order.queue_position).toBe(1)
    expect(order.source).toBe('self')
  })

  // TC-O-02: 创建订单 — 序号递增
  it('TC-O-02: 订单号自动递增', () => {
    orderService.createOrder({ artistId: artist.id, clientQq: '111', source: 'self' })
    const second = orderService.createOrder({ artistId: artist.id, clientQq: '222', source: 'self' })

    expect(second.order_no).toBe('ALICE-002')
  })

  // TC-O-02b: 订单号 >999 时动态位数
  it('TC-O-02b: 超过999后不补零', () => {
    // 手动插入一个序号为 999 的订单
    db.prepare(`
      INSERT INTO orders (order_no, artist_id, client_qq, priority, status, source, queue_position)
      VALUES ('ALICE-999', ?, '000', 'medium', 'delivered', 'self', 1)
    `).run(artist.id)

    const next = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    expect(next.order_no).toBe('ALICE-1000')
  })

  // TC-O-03: 创建订单 — 画师不存在
  it('TC-O-03: 画师不存在时抛出错误', () => {
    expect(() => {
      orderService.createOrder({ artistId: 999, clientQq: '123456' })
    }).toThrow('ARTIST_NOT_FOUND')
  })

  // TC-O-04: 订单状态流转 — 合法路径
  it('TC-O-04: 状态按合法路径流转', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '123456' })
    const flow = ['confirmed', 'wip', 'revision', 'wip', 'done', 'delivered']

    for (const status of flow) {
      const updated = orderService.updateOrderStatus(order.id, status)
      expect(updated.status).toBe(status)
    }
  })

  // TC-O-05: 订单状态流转 — 非法状态
  it('TC-O-05: 非法状态抛出错误', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '123456' })

    expect(() => {
      orderService.updateOrderStatus(order.id, 'invalid_status')
    }).toThrow('ORDER_INVALID_STATUS')
  })

  // TC-O-05b: 状态机 — 不允许跳跃转换
  it('TC-O-05b: pending 不能直接跳到 delivered', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '123456' })

    expect(() => {
      orderService.updateOrderStatus(order.id, 'delivered')
    }).toThrow('INVALID_TRANSITION')
  })

  // TC-O-06: 交付/取消后队列重排
  it('TC-O-06: 交付后队列位置重排', () => {
    const o1 = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    orderService.createOrder({ artistId: artist.id, clientQq: '222' })
    orderService.createOrder({ artistId: artist.id, clientQq: '333' })

    // 走合法路径到 delivered
    orderService.updateOrderStatus(o1.id, 'confirmed')
    orderService.updateOrderStatus(o1.id, 'wip')
    orderService.updateOrderStatus(o1.id, 'done')
    orderService.updateOrderStatus(o1.id, 'delivered')

    const queue = orderQueueService.getArtistQueue(artist.id)
    expect(queue).toHaveLength(2)
    expect(queue[0].queue_position).toBe(1)
    expect(queue[1].queue_position).toBe(2)
  })

  // TC-O-07: 拖拽排序 — 按传入顺序排列（N1-1: 新语义，拖拽即绝对顺序）
  it('TC-O-07: reorderQueue 按传入顺序重新排列队列', () => {
    const o1 = orderService.createOrder({ artistId: artist.id, clientQq: '111', priority: 'high' })
    const o2 = orderService.createOrder({ artistId: artist.id, clientQq: '222', priority: 'medium' })
    const o3 = orderService.createOrder({ artistId: artist.id, clientQq: '333', priority: 'low' })

    // 倒序拖拽：[o3, o2, o1]
    orderQueueService.reorderQueue(artist.id, [o3.id, o2.id, o1.id])

    const queue = orderQueueService.getArtistQueue(artist.id)
    expect(queue).toHaveLength(3)
    expect(queue[0].id).toBe(o3.id)
    expect(queue[1].id).toBe(o2.id)
    expect(queue[2].id).toBe(o1.id)
    // 优先级不应被拖拽改变
    expect(queue[0].priority).toBe('low')
    expect(queue[2].priority).toBe('high')
  })

  // TC-O-08: 更新优先级 — 非法值
  it('TC-O-08: 非法优先级抛出错误', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '123456' })

    expect(() => {
      orderQueueService.updatePriority(order.id, 'urgent')
    }).toThrow('INVALID_PRIORITY')
  })

  // TC-O-09: 客户查询排队位置（F1 围剿：需订单号 + 客户令牌验证）
  it('TC-O-09: 客户查询返回正确位置', () => {
    orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    const o2 = orderService.createOrder({ artistId: artist.id, clientQq: '222' })
    orderService.createOrder({ artistId: artist.id, clientQq: '333' })

    const result = orderService.getClientQueuePosition(o2.order_no, o2.customerToken)
    expect(result!.position).toBe(2)
    expect(result!.total).toBe(3)
  })

  // TC-O-09b: 令牌不匹配时返回 null（防枚举）
  it('TC-O-09b: 令牌不匹配返回 null', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })

    const result = orderService.getClientQueuePosition(order.order_no, 'wrong-token')
    expect(result).toBeNull()
  })

  // TC-O-10: 客户查询 — 已交付订单
  it('TC-O-10: 已交付订单位置为 null', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    orderService.updateOrderStatus(order.id, 'confirmed')
    orderService.updateOrderStatus(order.id, 'wip')
    orderService.updateOrderStatus(order.id, 'done')
    orderService.updateOrderStatus(order.id, 'delivered')

    const result = orderService.getClientQueuePosition(order.order_no, order.customerToken)
    expect(result!.position).toBeNull()
    expect(result!.total).toBeNull()
  })

  // TC-O-11: 添加备注
  it('TC-O-11: 添加备注后订单包含备注', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    const updated = orderService.addNote(order.id, '测试备注', 'artist')

    expect(updated.notes).toHaveLength(1)
    expect((updated.notes as NoteRow[] | undefined)![0].content).toBe('测试备注')
  })

  // TC-O-12: 订单列表 — 状态筛选
  it('TC-O-12: getArtistOrders 按状态筛选', () => {
    const o1 = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    orderService.createOrder({ artistId: artist.id, clientQq: '222' })
    orderService.updateOrderStatus(o1.id, 'confirmed')

    const all = orderService.getArtistOrders(artist.id, undefined)
    expect(all.items).toHaveLength(2)

    const confirmed = orderService.getArtistOrders(artist.id, 'confirmed')
    expect(confirmed.items).toHaveLength(1)
    expect(confirmed.items[0].id).toBe(o1.id)
  })

  // TC-O-13: 统计数据
  it('TC-O-13: getArtistStats 返回正确统计', () => {
    const o1 = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    orderService.createOrder({ artistId: artist.id, clientQq: '222' })
    orderService.updateOrderStatus(o1.id, 'confirmed')
    orderService.updateOrderStatus(o1.id, 'wip')
    orderService.updateOrderStatus(o1.id, 'done')
    orderService.updateOrderStatus(o1.id, 'delivered')

    const stats = orderStatsService.getArtistStats(artist.id)
    expect(stats.pendingCount).toBe(1)
    expect(stats.activeCount).toBe(1)
    expect(stats.totalCompleted).toBe(1)
  })

  // TC-O-14: 添加交付文件
  it('TC-O-14: addDeliverable 写入交付记录', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    orderGalleryService.addDeliverable(order.id, 'deliverables/1/test.png', 'test.png', 1024)

    const updated = orderService.getOrder(order.id)!
    expect(updated.deliverables).toHaveLength(1)
    expect(updated.deliverables![0].original_name).toBe('test.png')
  })

  // TC-O-15: 已随 F1 围剿退役——getClientOrdersByQq（QQ 拉订单列表）不再存在

  // TC-O-16: v0.6.3 - 创建订单时快照价格
  it('TC-O-16: createOrder 快照 price_snapshot', () => {
    const size = seedStyleSize(artist.id, 'headshot', 150)

    const order = orderService.createOrder({ artistId: artist.id, styleSizeId: size.id, clientQq: '111' })
    expect(order.price_snapshot).toBe(150)
    // 快照不应随后续改价变化
    db.prepare('UPDATE style_sizes SET base_price=999 WHERE id=?').run(size.id)
    const reloaded = orderService.getOrder(order.id)!
    expect(reloaded.price_snapshot).toBe(150)
    expect(reloaded.tier_price).toBe(999) // tier_price 字段名保留过渡，内容 = 实时 JOIN 的尺寸基础价
  })

  // TC-O-17: v0.6.3 - done/delivered 写入 completed_at
  it('TC-O-17: 进入 done 时记录 completed_at', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    expect(order.completed_at).toBeNull()

    orderService.updateOrderStatus(order.id, 'confirmed')
    orderService.updateOrderStatus(order.id, 'wip')
    const afterWip = orderService.getOrder(order.id)!
    expect(afterWip.completed_at).toBeNull()

    orderService.updateOrderStatus(order.id, 'done')
    const afterDone = orderService.getOrder(order.id)!
    expect(afterDone.completed_at).not.toBeNull()
    expect(afterDone.completed_at).toBeTruthy()
  })

  // ─── v0.11 新增用例 ───

  // TC-O-18: 报价快照字符串生成
  it('TC-O-18: createOrder 生成 quote_snapshot 字符串', () => {
    const size = seedStyleSize(artist.id, '头像', 200)

    const order = orderService.createOrder({ artistId: artist.id, styleSizeId: size.id, clientQq: '111' })
    expect(order.quote_snapshot).toContain('头像')
    expect(order.quote_snapshot).toContain('¥200')
    expect(order.quote_snapshot).toContain('→ 总价')
  })

  // TC-O-18b: 手动录单无价格时 quote_snapshot 为空
  it('TC-O-18b: 无 styleSizeId 时 quote_snapshot 为 null', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111', source: 'manual' })
    expect(order.quote_snapshot).toBeNull()
  })

  // TC-O-19: 修改最终价格 + 自动备注
  it('TC-O-19: updateFinalPrice 改价并追加备注', () => {
    const size = seedStyleSize(artist.id, '全身', 500)
    const order = orderService.createOrder({ artistId: artist.id, styleSizeId: size.id, clientQq: '111' })

    const updated = orderService.updateFinalPrice(order.id, 60000, '全身 ¥500 → 总价 ¥600')
    expect(updated.final_price_cents).toBe(60000)
    expect(updated.quote_snapshot).toBe('全身 ¥500 → 总价 ¥600')

    // 自动备注
    const note = (updated.notes as NoteRow[] | undefined)!.find(n => n.created_by === 'system')!
    expect(note).toBeTruthy()
    expect(note.content).toContain('最终价格从')
    expect(note.content).toContain('¥600.00')
  })

  // TC-O-19b: 最终价格校验 — 拒绝非法值（815 拍板 #2：上限统一 100 万元 = 100000000 分）
  it('TC-O-19b: updateFinalPrice 拒绝零/负数/超限', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })

    expect(() => orderService.updateFinalPrice(order.id, 0)).toThrow('INVALID_PRICE')
    expect(() => orderService.updateFinalPrice(order.id, -100)).toThrow('INVALID_PRICE')
    expect(() => orderService.updateFinalPrice(order.id, 100000001)).toThrow('INVALID_PRICE')
    expect(() => orderService.updateFinalPrice(order.id, 99.5)).toThrow('INVALID_PRICE')
    // 边界值合法：恰好 100 万元放行
    expect(() => orderService.updateFinalPrice(order.id, 100000000)).not.toThrow()
  })

  // TC-O-20: 焦点图设置与关闭
  it('TC-O-20: setFocusImage 设置/关闭焦点图', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    orderGalleryService.addReference(order.id, 'references/1/ref1.png', 'ref1.png', 1024)

    // 设置焦点图
    const withFocus = orderGalleryService.setFocusImage(order.id, 'references/1/ref1.png', 'large') as FocusOrderDetail
    expect(withFocus.focus_image_path).toBe('references/1/ref1.png')
    expect(withFocus.focus_image_mode).toBe('large')

    // 关闭焦点图
    const cleared = orderGalleryService.setFocusImage(order.id, null, 'off') as FocusOrderDetail
    expect(cleared.focus_image_path).toBeNull()
    expect(cleared.focus_image_mode).toBe('off')
  })

  // TC-O-20b: 焦点图路径必须属于该订单
  it('TC-O-20b: setFocusImage 拒绝非本订单参考图', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })

    expect(() => {
      orderGalleryService.setFocusImage(order.id, 'references/1/not-exist.png', 'small')
    }).toThrow('FOCUS_IMAGE_NOT_OWNED')
  })

  // TC-O-20c: 无效焦点图模式
  it('TC-O-20c: setFocusImage 拒绝无效 mode', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })

    expect(() => {
      orderGalleryService.setFocusImage(order.id, 'x.png', 'huge')
    }).toThrow('INVALID_FOCUS_MODE')
  })

  // TC-O-21: 删除参考图时清理焦点图
  it('TC-O-21: removeReference 删除焦点图参考图时清理字段', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    orderGalleryService.addReference(order.id, 'references/1/focus.png', 'focus.png', 2048)
    orderGalleryService.addReference(order.id, 'references/1/other.png', 'other.png', 1024)

    // 设为焦点图
    orderGalleryService.setFocusImage(order.id, 'references/1/focus.png', 'small')

    // 找到参考图 ID
    const refs = db.prepare('SELECT * FROM order_references WHERE order_id = ?').all(order.id) as Array<{ id: number; file_path: string; source: string }>
    const focusRef = refs.find(r => r.file_path === 'references/1/focus.png')!

    // 删除焦点图参考图
    const afterDelete = orderGalleryService.removeReference(order.id, focusRef.id) as FocusOrderDetail
    expect(afterDelete.references).toHaveLength(1)
    expect(afterDelete.focus_image_path).toBeNull()
    expect((afterDelete as FocusOrderDetail).focus_image_mode).toBe('off')
  })

  // TC-O-21b: 删除非焦点图参考图不影响焦点图
  it('TC-O-21b: removeReference 删除非焦点图不清理焦点字段', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    orderGalleryService.addReference(order.id, 'references/1/focus.png', 'focus.png', 2048)
    orderGalleryService.addReference(order.id, 'references/1/other.png', 'other.png', 1024)

    orderGalleryService.setFocusImage(order.id, 'references/1/focus.png', 'large')

    const refs = db.prepare('SELECT * FROM order_references WHERE order_id = ?').all(order.id) as Array<{ id: number; file_path: string; source: string }>
    const otherRef = refs.find(r => r.file_path === 'references/1/other.png')!

    const afterDelete = orderGalleryService.removeReference(order.id, otherRef.id) as FocusOrderDetail
    expect(afterDelete.references).toHaveLength(1)
    expect(afterDelete.focus_image_path).toBe('references/1/focus.png')
    expect((afterDelete as FocusOrderDetail).focus_image_mode).toBe('large')
  })

  // TC-O-22: 收入统计使用 paid_total_cents（SRV-01 修复后口径）
  it('TC-O-22: getArtistStats 收入使用实收额 paid_total_cents（SRV-01）', () => {
    const size = seedStyleSize(artist.id, '测试', 300)

    const order = orderService.createOrder({ artistId: artist.id, styleSizeId: size.id, clientQq: '111' })
    // 改最终价格为 800 元 = 80000 分
    orderService.updateFinalPrice(order.id, 80000)

    // 走到 done
    orderService.updateOrderStatus(order.id, 'confirmed')
    orderService.updateOrderStatus(order.id, 'wip')
    orderService.updateOrderStatus(order.id, 'done')

    // SRV-01: 收入口径 = paid_total_cents，模拟全额收款
    db.prepare('UPDATE orders SET paid_total_cents = ? WHERE id = ?').run(80000, order.id)

    const stats = orderStatsService.getArtistStats(artist.id)
    expect(stats.monthRevenueCents).toBe(80000)
    expect(stats.monthRevenue).toBe(800)
  })

  // TC-O-23: 迁移幂等 — 重复执行不报错
  it('TC-O-23: 迁移 v11 幂等（列已存在时跳过）', async () => {
    // 内存数据库已在 setup 中建表（含 v11 列），再次调用 initDatabase 不应报错
    const { initDatabase } = await import('../src/db/init.js')
    expect(() => initDatabase(db)).not.toThrow()
  })

  // ─── v0.11 R11: track 接口扩展 ───

  // TC-O-24: getClientQueuePosition 返回的订单含 artist_id（供 track 查流程）
  it('TC-O-24: getClientQueuePosition 返回 artist_id 用于查流程', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    const result = orderService.getClientQueuePosition(order.order_no, order.customerToken)
    expect(result).not.toBeNull()
    expect(result!.order.artist_id).toBe(artist.id)
  })

  // TC-O-25: current_stage_id 字段存在但无工作流时为 null
  it('TC-O-25: 无工作流时 current_stage_id 为 null', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    // seedArtist 不创建工作流节点，所以 current_stage_id 为 null
    expect(order.current_stage_id).toBeNull()
  })

  // ─── v0.12 新增用例 ───

  // TC-O-26: addReference 显式传 source（画师图 'artist'，客户图 'client'）
  it('TC-O-26: addReference 显式传 source 值', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })

    // 客户图（默认 source='client'）
    orderGalleryService.addReference(order.id, 'references/1/client.png', 'client.png', 1024)
    // 画师图（显式 source='artist'）
    orderGalleryService.addReference(order.id, 'references/1/artist.png', 'artist.png', 2048, 'artist')

    const refs = db.prepare('SELECT * FROM order_references WHERE order_id = ? ORDER BY id').all(order.id) as Array<{ source: string }>
    expect(refs[0].source).toBe('client')
    expect(refs[1].source).toBe('artist')
  })

  // TC-O-26b: createOrder 的参考图 source='client'（显式传值，不依赖 DEFAULT）
  it('TC-O-26b: createOrder 参考图 source 为 client', () => {
    const refsToAttach = ['references/1/a.png', 'references/1/b.png']
    for (const ref of refsToAttach) {
      db.prepare('INSERT INTO reference_uploads (anon_id, file_path) VALUES (1, ?)').run(ref)
    }
    const order = orderService.createOrder({
      artistId: artist.id,
      clientQq: '111',
      references: refsToAttach,
      anonId: 1
    })

    const refs = db.prepare('SELECT * FROM order_references WHERE order_id = ?').all(order.id) as Array<{ source: string }>
    expect(refs).toHaveLength(2)
    for (const r of refs) {
      expect(r.source).toBe('client')
    }
  })

  // TC-O-27: 参考图 20 张总量限制
  it('TC-O-27: addReference 超 20 张拒绝', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })

    // 插入 20 张
    for (let i = 0; i < 20; i++) {
      orderGalleryService.addReference(order.id, `references/1/img${i}.png`, `img${i}.png`, 100)
    }

    // 第 21 张被拒绝
    expect(() => {
      orderGalleryService.addReference(order.id, 'references/1/overflow.png', 'overflow.png', 100)
    }).toThrow('REFERENCES_LIMIT')
  })

  // TC-O-28: getOrder clientOnly 过滤
  it('TC-O-28: getOrder clientOnly 只返回客户图', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    orderGalleryService.addReference(order.id, 'references/1/client.png', 'client.png', 1024, 'client')
    orderGalleryService.addReference(order.id, 'references/1/artist.png', 'artist.png', 2048, 'artist')

    // 画师端：看全部
    const full = orderService.getOrder(order.id)!
    expect(full.references).toHaveLength(2)

    // 客户端：只看 client
    const clientView = orderService.getOrder(order.id, { clientOnly: true })!
    expect(clientView.references).toHaveLength(1)
    expect(clientView.references![0].source).toBe('client')
  })

  // TC-O-28b: getClientQueuePosition 使用 clientOnly
  it('TC-O-28b: 客户查询排队位置只看客户图', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    orderGalleryService.addReference(order.id, 'references/1/client.png', 'client.png', 1024, 'client')
    orderGalleryService.addReference(order.id, 'references/1/artist.png', 'artist.png', 2048, 'artist')

    const result = orderService.getClientQueuePosition(order.order_no, order.customerToken)
    expect(result!.order.references).toHaveLength(1)
    expect(result!.order.references![0].source).toBe('client')
  })

  // TC-O-29: addNote 带 imagePath
  it('TC-O-29: addNote 支持可选附图', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })

    // 纯文字备注
    const noImage = orderService.addNote(order.id, '纯文字', 'artist')
    expect(noImage.notes![0].image_path).toBeNull()

    // 带图备注
    const withImage = orderService.addNote(order.id, '带图', 'artist', 'notes/1/abc.png')
    const noteWithImg = (withImage.notes as NoteRow[] | undefined)!.find(n => n.content === '带图')!
    expect(noteWithImg.image_path).toBe('notes/1/abc.png')
  })

  // TC-O-30: 迁移 v12 幂等
  it('TC-O-30: 迁移 v12 幂等（列已存在时跳过）', async () => {
    const { initDatabase } = await import('../src/db/init.js')
    // 内存数据库已在 setup 中建表（含 v12 列），再次调用不应报错
    expect(() => initDatabase(db)).not.toThrow()
  })

  // TC-O-30b: 迁移 v12 列存在性验证
  it('TC-O-30b: 迁移 v12 三列均已存在', () => {
    const artistCols = db.prepare('PRAGMA table_info(artists)').all() as Array<{ name: string }>
    expect(artistCols.some(c => c.name === 'custom_links')).toBe(true)

    const refCols = db.prepare('PRAGMA table_info(order_references)').all() as Array<{ name: string }>
    expect(refCols.some(c => c.name === 'source')).toBe(true)

    const noteCols = db.prepare('PRAGMA table_info(order_notes)').all() as Array<{ name: string }>
    expect(noteCols.some(c => c.name === 'image_path')).toBe(true)
  })

  // TC-O-30c: source DEFAULT 'client' — 存量行读出 'client' 而非 NULL
  it('TC-O-30c: source 列默认值为 client', () => {
    // 直接 SQL 插入不指定 source（模拟存量行）
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    db.prepare('INSERT INTO order_references (order_id, file_path) VALUES (?, ?)').run(order.id, 'references/1/legacy.png')

    const ref = db.prepare('SELECT * FROM order_references WHERE order_id = ? AND file_path = ?').get(order.id, 'references/1/legacy.png') as { source: string }
    expect(ref.source).toBe('client')
  })

  // ─── v0.13 新增用例 ───

  // TC-O-31: 迁移 v13 幂等（login_codes 列类型已为 INTEGER 时跳过）
  it('TC-O-31: 迁移 v13 幂等（列类型已对齐时跳过）', async () => {
    const { initDatabase } = await import('../src/db/init.js')
    // 内存数据库已在 setup 中建表（schema 声明 expires_at INTEGER），再次调用不应报错
    expect(() => initDatabase(db)).not.toThrow()
  })

  // ─── v0.13 R30d: 流程状态机 ───

  // TC-O-32: 新订单自动接入工作流
  it('TC-O-32: createOrder 自动设 current_stage_id 为第一节点', () => {
    seedArtistStages(artist.id)
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    expect(order.current_stage_id).not.toBeNull()

    const firstStage = db.prepare(
      'SELECT id FROM artist_workflow_stages WHERE artist_id = ? ORDER BY sort_order ASC LIMIT 1'
    ).get(artist.id) as { id: number }
    expect(order.current_stage_id).toBe(firstStage.id)
    expect(order.status).toBe('pending')
  })

  // TC-O-33: advanceStage 推进 + 状态映射
  it('TC-O-33: advanceStage 推进节点并映射状态', () => {
    seedArtistStages(artist.id)
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    const stages = db.prepare(
      'SELECT * FROM artist_workflow_stages WHERE artist_id = ? ORDER BY sort_order ASC'
    ).all(artist.id) as Array<{ id: number }>

    // 推进到第 2 个节点（排期确认，收款节点）→ confirmed
    const advanced = orderWorkflowService.advanceStage(order.id, stages[1].id)
    expect(advanced.current_stage_id).toBe(stages[1].id)
    expect(advanced.status).toBe('confirmed')

    // 推进到第 3 个节点（草稿确认）→ wip
    const advanced2 = orderWorkflowService.advanceStage(order.id, stages[2].id)
    expect(advanced2.status).toBe('wip')

    // 推进到最后一个节点（交付）→ done
    const last = stages[stages.length - 1]
    const advanced3 = orderWorkflowService.advanceStage(order.id, last.id)
    expect(advanced3.status).toBe('done')
    expect(advanced3.completed_at).not.toBeNull()
  })

  // TC-O-34: advanceStage 不能后退
  it('TC-O-34: advanceStage 拒绝后退', () => {
    seedArtistStages(artist.id)
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    const stages = db.prepare(
      'SELECT * FROM artist_workflow_stages WHERE artist_id = ? ORDER BY sort_order ASC'
    ).all(artist.id) as Array<{ id: number }>

    // 先推进到第 3 个（必须逐级经过合法状态：pending→confirmed→wip，状态机不允许跳状态）
    orderWorkflowService.advanceStage(order.id, stages[1].id)
    orderWorkflowService.advanceStage(order.id, stages[2].id)

    // 尝试回到第 1 个 → 拒绝
    expect(() => {
      orderWorkflowService.advanceStage(order.id, stages[0].id)
    }).toThrow('INVALID_TRANSITION')
  })

  // TC-O-35: rollbackStage 打回 + revision + 系统备注
  it('TC-O-35: rollbackStage 打回并记录备注', () => {
    seedArtistStages(artist.id)
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    const stages = db.prepare(
      'SELECT * FROM artist_workflow_stages WHERE artist_id = ? ORDER BY sort_order ASC'
    ).all(artist.id) as Array<{ id: number }>

    // 推进到第 4 个（线稿确认）——逐级经过合法状态，不触发状态机拦截
    orderWorkflowService.advanceStage(order.id, stages[1].id)
    orderWorkflowService.advanceStage(order.id, stages[2].id)
    orderWorkflowService.advanceStage(order.id, stages[3].id)

    // 打回到第 2 个（排期确认）
    const rolledBack = orderWorkflowService.rollbackStage(order.id, stages[1].id)
    expect(rolledBack.current_stage_id).toBe(stages[1].id)
    expect(rolledBack.status).toBe('revision')

    // 系统备注
    const note = (rolledBack.notes as NoteRow[] | undefined)!.find(n => n.created_by === 'system' && n.content.includes('↩'))!
    expect(note).toBeTruthy()
    expect(note.content).toContain('打回')
  })

  // TC-O-36: rollbackStage 不能前进
  it('TC-O-36: rollbackStage 拒绝前进方向', () => {
    seedArtistStages(artist.id)
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    const stages = db.prepare(
      'SELECT * FROM artist_workflow_stages WHERE artist_id = ? ORDER BY sort_order ASC'
    ).all(artist.id) as Array<{ id: number }>

    // 当前在第 1 个，尝试"打回"到第 3 个 → 拒绝
    expect(() => {
      orderWorkflowService.rollbackStage(order.id, stages[2].id)
    }).toThrow('INVALID_TRANSITION')
  })

  // TC-O-37: advanceStage(null) 关闭流程跟踪
  it('TC-O-37: advanceStage(null) 关闭流程回退旧模式', () => {
    seedArtistStages(artist.id)
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    expect(order.current_stage_id).not.toBeNull()

    const disabled = orderWorkflowService.advanceStage(order.id, null)
    expect(disabled.current_stage_id).toBeNull()
  })

  // TC-O-38: getStageInfo 返回进度
  it('TC-O-38: getStageInfo 返回节点名和进度', () => {
    seedArtistStages(artist.id)
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    const info = orderWorkflowService.getStageInfo(order)

    expect(info!.currentStageName).toBe('定稿')
    expect(info!.stageProgress.current).toBe(1)
    expect(info!.stageProgress.total).toBe(7)
  })

  // TC-O-38b: getStageInfo 无流程时返回 null
  it('TC-O-38b: getStageInfo 无 current_stage_id 返回 null', () => {
    seedArtistStages(artist.id)
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    orderWorkflowService.advanceStage(order.id, null) // 关闭
    const fresh = orderService.getOrder(order.id)!
    expect(orderWorkflowService.getStageInfo(fresh)).toBeNull()
  })

  // TC-O-39: 迁移 v14 幂等
  it('TC-O-39: 迁移 v14 幂等（current_stage_id 已存在时跳过）', async () => {
    const { initDatabase } = await import('../src/db/init.js')
    expect(() => initDatabase(db)).not.toThrow()
  })

  // TC-O-39b: orders.current_stage_id 列存在
  it('TC-O-39b: orders 表含 current_stage_id 列', () => {
    const cols = db.prepare('PRAGMA table_info(orders)').all() as Array<{ name: string }>
    expect(cols.some(c => c.name === 'current_stage_id')).toBe(true)
  })

  // ─── v0.14: 启用流程跟踪 ───

  // TC-O-40: enableTracking 正常启用（先建订单后建工作流，模拟历史订单）
  it('TC-O-40: enableTracking 设第一节点且 status 不变', () => {
    // 先建订单（无工作流 → current_stage_id=null）
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    expect(order.current_stage_id).toBeNull()

    // 手动改 status 为 wip，验证 enableTracking 不动 status
    db.prepare("UPDATE orders SET status = 'wip' WHERE id = ?").run(order.id)

    // 后建工作流
    seedArtistStages(artist.id)

    const tracked = orderWorkflowService.enableTracking(order.id)
    const firstStage = db.prepare(
      'SELECT id FROM artist_workflow_stages WHERE artist_id = ? ORDER BY sort_order ASC LIMIT 1'
    ).get(artist.id) as { id: number }

    expect(tracked.current_stage_id).toBe(firstStage.id)
    expect(tracked.status).toBe('wip') // status 保持不变
  })

  // TC-O-41: enableTracking 已有跟踪 → 409
  it('TC-O-41: enableTracking 已有跟踪抛 TRACK_ALREADY_ON', () => {
    seedArtistStages(artist.id)
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    // createOrder 自动接入工作流，current_stage_id 非 null
    expect(order.current_stage_id).not.toBeNull()

    expect(() => orderWorkflowService.enableTracking(order.id)).toThrow('TRACK_ALREADY_ON')
  })

  // TC-O-42: enableTracking 无工作流模板 → 400
  it('TC-O-42: enableTracking 无工作流抛 NO_WORKFLOW_TEMPLATE', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    expect(order.current_stage_id).toBeNull()

    expect(() => orderWorkflowService.enableTracking(order.id)).toThrow('NO_WORKFLOW_TEMPLATE')
  })

  // ─── v0.15 R46: 备注删除 ───

  // TC-O-43: 正常删除画师备注
  it('TC-O-43: deleteNote 删除画师备注', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    orderService.addNote(order.id, '要删的备注', 'artist')
    const withNote = orderService.getOrder(order.id)!
    expect(withNote.notes).toHaveLength(1)

    const noteId = withNote.notes![0].id!
    const afterDelete = orderService.deleteNote(order.id, noteId)
    expect(afterDelete.notes).toHaveLength(0)
  })

  // TC-O-44: 系统备注拒绝删除
  it('TC-O-44: deleteNote 拒绝删除系统备注', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    // 系统备注（状态变更、改价等场景写入）
    db.prepare("INSERT INTO order_notes (order_id, content, created_by) VALUES (?, '系统记录', 'system')").run(order.id)
    const withNote = orderService.getOrder(order.id)!
    const noteId = withNote.notes![0].id!

    expect(() => orderService.deleteNote(order.id, noteId)).toThrow('SYSTEM_NOTE_PROTECTED')
  })

  // TC-O-45: 备注不存在 → NOTE_NOT_FOUND
  it('TC-O-45: deleteNote 备注不存在抛 NOTE_NOT_FOUND', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    expect(() => orderService.deleteNote(order.id, 99999)).toThrow('NOTE_NOT_FOUND')
  })

  // TC-O-46: 带图备注删除（记录删除，图片由 GC 孤儿回收清理）
  it('TC-O-46: deleteNote 删除带图备注', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    orderService.addNote(order.id, '带图备注', 'artist', 'notes/1/img.png')
    const withNote = orderService.getOrder(order.id)!
    expect(withNote.notes![0].image_path).toBe('notes/1/img.png')

    const noteId = withNote.notes![0].id!
    const afterDelete = orderService.deleteNote(order.id, noteId)
    expect(afterDelete.notes).toHaveLength(0)
    // 图片文件由 gcUploads 孤儿回收机制自动清理（app.js:60 已收集 order_notes.image_path）
  })

  // ─── v0.15 R52: 今日统计 ───

  // TC-O-47: 今日新增订单金额
  it('TC-O-47: getArtistStats 返回 todayNewOrderCents', () => {
    // 创建有价格的订单
    const size = seedStyleSize(artist.id, '头像', 200)
    orderService.createOrder({ artistId: artist.id, styleSizeId: size.id, clientQq: '111' })

    const stats = orderStatsService.getArtistStats(artist.id)
    // 200 元 = 20000 分
    expect(stats.todayNewOrderCents).toBe(20000)
  })

  // TC-O-48: 今日收入按实收聚合（SRV-01）
  it('TC-O-48: getArtistStats todayRevenueCents 按 paid_total_cents 聚合（SRV-01）', () => {
    const size = seedStyleSize(artist.id, '全身', 500)
    const order = orderService.createOrder({ artistId: artist.id, styleSizeId: size.id, clientQq: '111' })

    // 走到 done（completed_at = 当前时间 = 今天）
    orderService.updateOrderStatus(order.id, 'confirmed')
    orderService.updateOrderStatus(order.id, 'wip')
    orderService.updateOrderStatus(order.id, 'done')

    // SRV-01: 收入口径 = paid_total_cents，模拟全额收款
    db.prepare('UPDATE orders SET paid_total_cents = ? WHERE id = ?').run(50000, order.id)

    const stats = orderStatsService.getArtistStats(artist.id)
    expect(stats.todayRevenueCents).toBe(50000)
  })

  // TC-O-49: 无数据时返回 0
  it('TC-O-49: 无订单时今日统计为 0', () => {
    const stats = orderStatsService.getArtistStats(artist.id)
    expect(stats.todayNewOrderCents).toBe(0)
    expect(stats.todayRevenueCents).toBe(0)
  })

  // TC-O-50: 昨天的订单不计入今日统计
  it('TC-O-50: 昨天创建的订单不计入 todayNewOrderCents', () => {
    const size = seedStyleSize(artist.id, '测试', 100)
    const order = orderService.createOrder({ artistId: artist.id, styleSizeId: size.id, clientQq: '111' })

    // 手动把 created_at 改为昨天
    db.prepare("UPDATE orders SET created_at = datetime('now', '-1 day') WHERE id = ?").run(order.id)

    const stats = orderStatsService.getArtistStats(artist.id)
    expect(stats.todayNewOrderCents).toBe(0)
  })

  // ─── v0.15 R51: 截稿日 ───

  // TC-O-51: 迁移 v15 幂等
  it('TC-O-51: 迁移 v15 幂等（accent_color + deadline 已存在时跳过）', async () => {
    const { initDatabase } = await import('../src/db/init.js')
    expect(() => initDatabase(db)).not.toThrow()
  })

  // TC-O-51b: 迁移 v15 列存在性
  it('TC-O-51b: artists.accent_color + orders.deadline 列存在', () => {
    const artistCols = db.prepare('PRAGMA table_info(artists)').all() as Array<{ name: string }>
    expect(artistCols.some(c => c.name === 'accent_color')).toBe(true)

    const orderCols = db.prepare('PRAGMA table_info(orders)').all() as Array<{ name: string }>
    expect(orderCols.some(c => c.name === 'deadline')).toBe(true)
  })

  // TC-O-52: updateDeadline 设置截稿日
  it('TC-O-52: updateDeadline 设置和清除截稿日', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    expect(order.deadline).toBeNull()

    // 设置（ISO 8601 输入 → SQLite 格式存储）
    const withDeadline = orderService.updateDeadline(order.id, '2026-08-15T00:00:00.000Z')
    expect(withDeadline.deadline).toBe('2026-08-15 00:00:00')

    // 清除
    const cleared = orderService.updateDeadline(order.id, null)
    expect(cleared.deadline).toBeNull()
  })

  // TC-O-53: updateDeadline 拒绝非法格式
  it('TC-O-53: updateDeadline 拒绝非法日期', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    expect(() => orderService.updateDeadline(order.id, 'not-a-date')).toThrow('INVALID_DEADLINE')
  })

  // TC-O-54: getUpcomingDeadlines 返回 7 天内到期订单
  it('TC-O-54: getUpcomingDeadlines 返回即将到期订单', () => {
    const o1 = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    const o2 = orderService.createOrder({ artistId: artist.id, clientQq: '222' })
    const o3 = orderService.createOrder({ artistId: artist.id, clientQq: '333' })

    // o1: 3 天后到期（应出现）
    const d3 = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString()
    orderService.updateDeadline(o1.id, d3, undefined, { orderTimezone: 'UTC' })

    // o2: 10 天后到期（超出 7 天，不出现）
    const d10 = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString()
    orderService.updateDeadline(o2.id, d10, undefined, { orderTimezone: 'UTC' })

    // o3: 已取消（不出现）
    const d1 = new Date(Date.now() + 1 * 24 * 60 * 60 * 1000).toISOString()
    orderService.updateDeadline(o3.id, d1, undefined, { orderTimezone: 'UTC' })
    orderService.updateOrderStatus(o3.id, 'cancelled')

    const upcoming = orderStatsService.getUpcomingDeadlines(artist.id)
    expect(upcoming).toHaveLength(1)
    expect(upcoming[0].id).toBe(o1.id)
    expect(upcoming[0].order_no).toBe(o1.order_no)
  })

  // TC-O-55: todayTodoCount 统计
  it('TC-O-55: getArtistStats 返回 todayTodoCount', () => {
    // pending 订单（应计入）
    orderService.createOrder({ artistId: artist.id, clientQq: '111' })

    // wip 订单（不计入，除非今天截稿）
    const o2 = orderService.createOrder({ artistId: artist.id, clientQq: '222' })
    orderService.updateOrderStatus(o2.id, 'confirmed')
    orderService.updateOrderStatus(o2.id, 'wip')

    // wip + 今天截稿（应计入）
    const o3 = orderService.createOrder({ artistId: artist.id, clientQq: '333' })
    orderService.updateOrderStatus(o3.id, 'confirmed')
    orderService.updateOrderStatus(o3.id, 'wip')
    const today = new Date()
    today.setHours(12, 0, 0, 0)
    orderService.updateDeadline(o3.id, today.toISOString(), undefined, {
      orderTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone
    })

    const stats = orderStatsService.getArtistStats(artist.id)
    // pending(1) + wip今天截稿(1) = 2
    expect(stats.todayTodoCount).toBe(2)
  })

  // ─── v0.16 BUG-3: 图库去重 ───

  // TC-O-35: 同图重复加入被拒绝（409）
  it('TC-O-35: addReference 同 order_id + file_path 去重', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    orderGalleryService.addReference(order.id, 'references/1/dup.png', 'dup.png', 1024)

    expect(() => {
      orderGalleryService.addReference(order.id, 'references/1/dup.png', 'dup.png', 1024)
    }).toThrow('REFERENCE_DUPLICATE')

    // 确认只有一条
    const refs = db.prepare('SELECT * FROM order_references WHERE order_id = ?').all(order.id)
    expect(refs).toHaveLength(1)
  })

  // TC-O-35b: 不同 file_path 不受去重影响
  it('TC-O-35b: addReference 不同路径正常插入', () => {
    const order = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    orderGalleryService.addReference(order.id, 'references/1/a.png', 'a.png', 100)
    orderGalleryService.addReference(order.id, 'references/1/b.png', 'b.png', 200)

    const refs = db.prepare('SELECT * FROM order_references WHERE order_id = ?').all(order.id)
    expect(refs).toHaveLength(2)
  })

  // ─── REQ-013 #7: 完成区（getCompletedQueue） ───

  // TC-O-36: delivered 订单出现在完成区
  it('TC-O-36: getCompletedQueue 返回近期 delivered 订单', () => {
    const o1 = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    orderService.updateOrderStatus(o1.id, 'confirmed')
    orderService.updateOrderStatus(o1.id, 'wip')
    orderService.updateOrderStatus(o1.id, 'done')
    orderService.updateOrderStatus(o1.id, 'delivered')

    const completed = orderQueueService.getCompletedQueue(artist.id)
    expect(completed).toHaveLength(1)
    expect(completed[0].id).toBe(o1.id)
    expect(completed[0].status).toBe('delivered')
  })

  // TC-O-36b: 超过 N 天的 delivered 订单不出现（L-13 口径：completed_at 判定）
  it('TC-O-36b: getCompletedQueue 过滤超期订单（completed_at 超窗）', () => {
    const o1 = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    orderService.updateOrderStatus(o1.id, 'confirmed')
    orderService.updateOrderStatus(o1.id, 'wip')
    orderService.updateOrderStatus(o1.id, 'done')
    orderService.updateOrderStatus(o1.id, 'delivered')

    // 手动把 completed_at 改到 8 天前（旧口径曾以 updated_at 判定，任意写操作会复活展示）
    db.prepare("UPDATE orders SET completed_at = datetime('now', '-8 days'), updated_at = datetime('now') WHERE id = ?").run(o1.id)

    const completed = orderQueueService.getCompletedQueue(artist.id, 7)
    expect(completed).toHaveLength(0)
  })

  // TC-O-36c: 非 delivered 状态不出现
  it('TC-O-36c: getCompletedQueue 不含非 delivered 订单', () => {
    orderService.createOrder({ artistId: artist.id, clientQq: '111' }) // pending
    const o2 = orderService.createOrder({ artistId: artist.id, clientQq: '222' })
    orderService.updateOrderStatus(o2.id, 'confirmed') // confirmed

    const completed = orderQueueService.getCompletedQueue(artist.id)
    expect(completed).toHaveLength(0)
  })

  // TC-O-36d: 其他画师的 delivered 订单不出现
  it('TC-O-36d: getCompletedQueue 隔离画师', () => {
    const other = seedArtist({ qq_number: '22222', subdomain: 'bob' })
    const o1 = orderService.createOrder({ artistId: other.id, clientQq: '111' })
    orderService.updateOrderStatus(o1.id, 'confirmed')
    orderService.updateOrderStatus(o1.id, 'wip')
    orderService.updateOrderStatus(o1.id, 'done')
    orderService.updateOrderStatus(o1.id, 'delivered')

    const completed = orderQueueService.getCompletedQueue(artist.id)
    expect(completed).toHaveLength(0)
  })

  // L-13（审计 九#7）: 沉底窗口以 completed_at 判定——任意写操作刷新 updated_at 不再复活展示
  it('TC-O-36e: 完成区沉底以 completed_at 判定，updated_at 被刷新不复活（L-13）', () => {
    const o1 = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    orderService.updateOrderStatus(o1.id, 'confirmed')
    orderService.updateOrderStatus(o1.id, 'wip')
    orderService.updateOrderStatus(o1.id, 'done')
    orderService.updateOrderStatus(o1.id, 'delivered')
    // completed_at 已超过窗口，但 updated_at 被后续写操作刷新到今天
    db.prepare("UPDATE orders SET completed_at = datetime('now', '-8 days'), updated_at = datetime('now') WHERE id = ?").run(o1.id)

    const completed = orderQueueService.getCompletedQueue(artist.id, 7)
    expect(completed).toHaveLength(0)

    // 无 completed_at 的存量订单回落 updated_at（兼容口径）
    const o2 = orderService.createOrder({ artistId: artist.id, clientQq: '222' })
    orderService.updateOrderStatus(o2.id, 'confirmed')
    orderService.updateOrderStatus(o2.id, 'wip')
    orderService.updateOrderStatus(o2.id, 'done')
    orderService.updateOrderStatus(o2.id, 'delivered')
    db.prepare('UPDATE orders SET completed_at = NULL, updated_at = datetime(\'now\') WHERE id = ?').run(o2.id)
    const completed2 = orderQueueService.getCompletedQueue(artist.id, 7)
    expect(completed2.map(o => o.id)).toEqual([o2.id])
  })

  // L-3（审计 三#6）: 终态订单拒绝调优先级（防 updated_at 复活完成区沉底窗口）
  it('TC-O-36f: delivered/cancelled 订单 updatePriority 拒绝（L-3）', () => {
    const o1 = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    orderService.updateOrderStatus(o1.id, 'confirmed')
    orderService.updateOrderStatus(o1.id, 'wip')
    orderService.updateOrderStatus(o1.id, 'done')
    orderService.updateOrderStatus(o1.id, 'delivered')
    const o2 = orderService.createOrder({ artistId: artist.id, clientQq: '222' })
    orderService.updateOrderStatus(o2.id, 'cancelled')

    const v1 = db.prepare('SELECT version, priority, updated_at FROM orders WHERE id = ?').get(o1.id) as { version: number; priority: string; updated_at: string }
    const v2 = db.prepare('SELECT version, priority, updated_at FROM orders WHERE id = ?').get(o2.id) as { version: number; priority: string; updated_at: string }
    expect(() => orderQueueService.updatePriority(o1.id, 'high')).toThrow('INVALID_TRANSITION')
    expect(() => orderQueueService.updatePriority(o2.id, 'high')).toThrow('INVALID_TRANSITION')
    // 拒绝后无任何写痕迹（version/updated_at 不变，不会重置沉底窗口）
    const a1 = db.prepare('SELECT version, priority, updated_at FROM orders WHERE id = ?').get(o1.id) as { version: number; priority: string; updated_at: string }
    const a2 = db.prepare('SELECT version, priority, updated_at FROM orders WHERE id = ?').get(o2.id) as { version: number; priority: string; updated_at: string }
    expect(a1).toEqual(v1)
    expect(a2).toEqual(v2)
  })

  // ─── P0-3a: 正式队列不含缓冲订单 ───

  it('TC-O-37: getArtistQueue 不返回 buffer 订单', () => {
    const formal = orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    // 手动插入一个 buffer 订单
    db.prepare(`
      INSERT INTO orders (order_no, artist_id, client_qq, priority, status, source, queue_position, queue_zone)
      VALUES ('ALICE-BUF', ?, '222', 'medium', 'pending', 'self', 99, 'buffer')
    `).run(artist.id)

    const queue = orderQueueService.getArtistQueue(artist.id)
    expect(queue).toHaveLength(1)
    expect(queue[0].id).toBe(formal.id)
  })

  it('TC-O-37b: reorderQueue 拒绝 buffer 订单 ID', () => {
    orderService.createOrder({ artistId: artist.id, clientQq: '111' })
    const bufResult = db.prepare(`
      INSERT INTO orders (order_no, artist_id, client_qq, priority, status, source, queue_position, queue_zone)
      VALUES ('ALICE-BUF2', ?, '222', 'medium', 'pending', 'self', 99, 'buffer')
    `).run(artist.id)

    expect(() => {
      orderQueueService.reorderQueue(artist.id, [Number(bufResult.lastInsertRowid)])
    }).toThrow('QUEUE_NOT_OWNED')
  })

  // ─── generateInstallmentsForOrder（导出后供 demo-data 复用） ───

  /** 直插一条正式区带报价订单（模拟 demo-data 绕过 createOrder 的场景） */
  function seedDirectOrder(overrides: { order_no?: string; queue_zone?: string; total_price_cents?: number | null; final_price_cents?: number | null } = {}): number {
    // 注意：total_price_cents 允许显式传 null（测无报价分支），故用 in 判断而非 ??
    const totalCents = 'total_price_cents' in overrides ? overrides.total_price_cents : 20000
    const r = db.prepare(`
      INSERT INTO orders (order_no, artist_id, client_qq, priority, status, source, queue_position, queue_zone, total_price_cents, final_price_cents)
      VALUES (?, ?, '99887', 'medium', 'pending', 'self', 1, ?, ?, ?)
    `).run(
      overrides.order_no ?? `ALICE-DIR-${Math.floor(Math.random() * 100000)}`,
      artist.id,
      overrides.queue_zone ?? 'formal',
      totalCents,
      overrides.final_price_cents ?? totalCents
    )
    return Number(r.lastInsertRowid)
  }

  function instsOf(orderId: number): Array<{ label: string; basis_points: number; amount_cents: number }> {
    return db.prepare('SELECT * FROM order_payment_installments WHERE order_id = ? ORDER BY sort_order ASC').all(orderId) as Array<{ label: string; basis_points: number; amount_cents: number }>
  }

  it('TC-O-38: 正式区订单按收款节点生成分期（默认模板 3000+7000）', () => {
    seedArtistStages(artist.id)
    const orderId = seedDirectOrder({ total_price_cents: 20000 })

    orderService.generateInstallmentsForOrder(orderId)

    const insts = instsOf(orderId)
    expect(insts).toHaveLength(2)
    // 排期确认 30% → 6000；交付 70% → 14000
    expect(insts[0].label).toBe('排期确认')
    expect(insts[0].basis_points).toBe(3000)
    expect(insts[0].amount_cents).toBe(6000)
    expect(insts[1].label).toBe('交付')
    expect(insts[1].basis_points).toBe(7000)
    expect(insts[1].amount_cents).toBe(14000)
    // 合计与总价一致
    expect(insts.reduce((s, i) => s + i.amount_cents, 0)).toBe(20000)
  })

  it('TC-O-38b: 幂等——已有分期节点不重复插入', () => {
    seedArtistStages(artist.id)
    const orderId = seedDirectOrder()

    orderService.generateInstallmentsForOrder(orderId)
    const first = instsOf(orderId).length
    orderService.generateInstallmentsForOrder(orderId)

    expect(instsOf(orderId)).toHaveLength(first)
  })

  it('TC-O-38c: 缓冲订单不生成（queue_zone 守卫，对齐 createOrder 条件）', () => {
    seedArtistStages(artist.id)
    const orderId = seedDirectOrder({ queue_zone: 'buffer' })

    orderService.generateInstallmentsForOrder(orderId)

    expect(instsOf(orderId)).toHaveLength(0)
  })

  it('TC-O-38d: 无报价订单不生成', () => {
    seedArtistStages(artist.id)
    const orderId = seedDirectOrder({ total_price_cents: null })

    orderService.generateInstallmentsForOrder(orderId)

    expect(instsOf(orderId)).toHaveLength(0)
  })
})
