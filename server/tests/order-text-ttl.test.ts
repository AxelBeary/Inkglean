import './setup.js'
import { describe, it, expect } from 'vitest'
import Database from 'better-sqlite3'
import { initDatabase } from '../src/db/init.js'
import { purgeOrderTextOn } from '../src/db/order-text-ttl.js'

/**
 * PR #126 审计 BLOCKER-2 的路径级回归。
 *
 * 缺陷实录（D:/inkglean-review/reports/pr126.md）：隐私政策「五、保存期限」写
 * 「订单完成后 90 天内，删除订单需求文本与参考图。」——这句话在对外文书里，可被逐条核验，
 * 但当时全仓零实现（grep purge / completed_at.*90 = 0 命中）。
 *
 * 本文件守的是「承诺 → 实现」这条链：清空终态单的 description / client_name，
 * 不动订单本体与金额（账务留存 3 年是同一节另一条，两者不冲突）。
 */
describe('订单需求文本 TTL（隐私政策 90 天承诺的实现）', () => {
  function freshDb(): Database.Database {
    const mem = new Database(':memory:')
    mem.pragma('foreign_keys = ON')
    initDatabase(mem)
    return mem
  }

  function seedArtist(mem: Database.Database): number {
    const row = mem.prepare('SELECT id FROM artists LIMIT 1').get() as { id: number } | undefined
    if (row) return row.id
    mem.prepare("INSERT INTO artists (id, qq_number, name, subdomain) VALUES (999, '49099', 'TTL 画师', 'ttl-artist')").run()
    return 999
  }

  function seedOrder(mem: Database.Database, opts: { no: string; status: string; completedDaysAgo: number | null }) {
    const artistId = seedArtist(mem)
    mem.prepare(
      `INSERT INTO orders (order_no, artist_id, client_qq, client_name, description, status)
       VALUES (?, ?, '49001', '客户甲', '这是需求文本', ?)`
    ).run(opts.no, artistId, opts.status)
    if (opts.completedDaysAgo !== null) {
      mem.prepare("UPDATE orders SET completed_at = datetime('now', ?) WHERE order_no = ?")
        .run(`-${opts.completedDaysAgo} days`, opts.no)
    }
  }

  it('TC-TTL-01 已完成超 90 天的单：description 与 client_name 被清空，订单本体保留', () => {
    const mem = freshDb()
    try {
      seedOrder(mem, { no: 'TTL-OLD', status: 'delivered', completedDaysAgo: 100 })
      seedOrder(mem, { no: 'TTL-NEW', status: 'delivered', completedDaysAgo: 30 })
      seedOrder(mem, { no: 'TTL-WIP', status: 'wip', completedDaysAgo: null })
      seedOrder(mem, { no: 'TTL-CANCEL', status: 'cancelled', completedDaysAgo: 200 })

      const { cleared } = purgeOrderTextOn(mem, 90)
      // OLD(100天) + CANCEL(200天) 各一条
      expect(cleared).toBe(2)

      const old = mem.prepare("SELECT description, client_name, order_no, status FROM orders WHERE order_no = 'TTL-OLD'").get() as { description: string | null; client_name: string | null; order_no: string; status: string }
      expect(old.description).toBeNull()
      expect(old.client_name).toBeNull()
      expect(old.order_no).toBe('TTL-OLD')   // 本体不动
      expect(old.status).toBe('delivered')

      // 已取消也算终态
      expect((mem.prepare("SELECT description FROM orders WHERE order_no = 'TTL-CANCEL'").get() as { description: string | null }).description).toBeNull()

      // 未超期的不动
      expect((mem.prepare("SELECT description FROM orders WHERE order_no = 'TTL-NEW'").get() as { description: string | null }).description).toBe('这是需求文本')

      // 进行中的单不动（提前清掉会让画师看不到客户要什么）
      expect((mem.prepare("SELECT description FROM orders WHERE order_no = 'TTL-WIP'").get() as { description: string | null }).description).toBe('这是需求文本')
    } finally {
      mem.close()
    }
  })

  it('TC-TTL-02 幂等：连跑两次第二次清 0 条', () => {
    const mem = freshDb()
    try {
      seedOrder(mem, { no: 'TTL-IDEM', status: 'delivered', completedDaysAgo: 120 })
      expect(purgeOrderTextOn(mem, 90).cleared).toBe(1)
      expect(purgeOrderTextOn(mem, 90).cleared).toBe(0)
    } finally {
      mem.close()
    }
  })

  it('TC-TTL-03 窗可配：TTL=365 时 100 天前的单不清', () => {
    const mem = freshDb()
    try {
      seedOrder(mem, { no: 'TTL-CFG', status: 'delivered', completedDaysAgo: 100 })
      expect(purgeOrderTextOn(mem, 365).cleared).toBe(0)
      expect((mem.prepare("SELECT description FROM orders WHERE order_no = 'TTL-CFG'").get() as { description: string | null }).description).toBe('这是需求文本')
    } finally {
      mem.close()
    }
  })
})
