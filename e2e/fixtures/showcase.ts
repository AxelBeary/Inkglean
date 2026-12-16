import { createRequire } from 'node:module'
import { dirname, resolve, sep } from 'node:path'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { E2E_TOTP_SECRET } from '../totp-util.js'

interface Statement {
  run(...values: (string | number | null)[]): { lastInsertRowid: number | bigint }
  get(...values: (string | number)[]): unknown
  all(...values: (string | number)[]): unknown[]
}
interface Database {
  prepare(sql: string): Statement
  close(): void
}

/** Only the current globalSetup-owned database is writable. Never fall back to a product database. */
export function showcaseDatabase(): { db: Database; uploads: string } {
  const tokens = process.env.E2E_TOKENS_FILE
  if (!tokens) throw new Error('Showcase tests require an isolated E2E run')
  const root = resolve(dirname(tokens))
  const e2e = resolve('e2e')
  if (!root.startsWith(e2e + sep) || !/^\.run-[\w-]+$/.test(root.slice(e2e.length + 1))) {
    throw new Error('Refusing to write outside the current isolated E2E run')
  }
  const path = resolve(root, 'test.db')
  if (!existsSync(path)) throw new Error('Current isolated database does not exist')
  const requireServer = createRequire(resolve('server/package.json'))
  const Sqlite = requireServer('better-sqlite3') as new (file: string) => Database
  const db = new Sqlite(path)
  db.prepare('PRAGMA foreign_keys = ON').run()
  return { db, uploads: resolve(root, 'uploads') }
}

export interface ShowcaseSeed {
  bobWorks: number[]
  orderIds: number[]
  newArtistQq: string
  cleanup(): void
  setBob(fields: { status?: 'open' | 'full' | 'break' | 'hidden'; takedown?: boolean }): void
}

/** Generated geometric images are labelled as test material. Existing seed records are restored. */
export async function seedShowcase(): Promise<ShowcaseSeed> {
  const { db, uploads } = showcaseDatabase()
  const generatedImages: string[] = []
  let committed = false
  try {
    db.prepare('BEGIN').run()
    const bob = db.prepare('SELECT id, status, home_takedown_at FROM artists WHERE subdomain = ?').get('bob') as {
      id: number; status: string; home_takedown_at: string | null
    }
    const priorDirectory = db.prepare("SELECT value FROM platform_config WHERE key = 'directory_enabled'").get() as { value: string } | undefined
    const originalWorks = db.prepare('SELECT id FROM artworks WHERE artist_id = ?').all(bob.id) as { id: number }[]
    const requireServer = createRequire(resolve('server/package.json'))
    const sharp = requireServer('sharp') as (source: Buffer) => { png(): { toFile(path: string): Promise<unknown> } }
    const newArtistIds: number[] = []
    const bobWorks: number[] = []
    const orderIds: number[] = []
    const alice = db.prepare("SELECT id FROM artists WHERE subdomain = 'alice'").get() as { id: number }
    const size = db.prepare('SELECT ss.id FROM style_sizes ss JOIN art_styles s ON s.id = ss.art_style_id WHERE s.artist_id = ? LIMIT 1').get(alice.id) as { id: number }
    for (let index = 0; index < 65; index++) {
      orderIds.push(Number(db.prepare(`INSERT INTO orders
        (order_no, artist_id, style_size_id, client_qq, client_name, description, status, source,
         priority, price_snapshot, total_price_cents, queue_position, start_date, deadline, created_at)
        VALUES (?, ?, ?, ?, ?, 'REQ045 isolated test', 'confirmed', 'manual', ?, 50, 5000, ?, ?, ?, ?)`)
        .run(`R045-${index.toString().padStart(3, '0')}`, alice.id, size.id, `94000${index}`,
          `REQ045 客户 ${index}`, index % 2 ? 'high' : 'medium', index + 1,
          '2026-12-10', '2026-12-30', `2026-12-${(index % 15 + 1).toString().padStart(2, '0')} 10:00:00`).lastInsertRowid))
    }
    const newArtistQq = '9300099'
    newArtistIds.push(Number(db.prepare(`INSERT INTO artists
      (qq_number, name, subdomain, artist_code, bio, status, totp_secret, totp_verified)
      VALUES (?, 'REQ045 新画师', 'req045new', 'REQ045NEW', '仅限隔离验收的新画师', 'hidden', ?, 1)`)
      .run(newArtistQq, E2E_TOTP_SECRET).lastInsertRowid))
    for (let index = 0; index < 16; index++) {
      let artistId = bob.id
      if (index >= 4) {
        artistId = Number(db.prepare(`INSERT INTO artists (qq_number, name, subdomain, artist_code, bio, status)
          VALUES (?, ?, ?, ?, ?, 'open')`).run(`93000${index}`, `REQ045 测试 ${index}`, `req045${index}`, `REQ045${index}`, 'REQ045 isolated test').lastInsertRowid)
        newArtistIds.push(artistId)
        const style = db.prepare("INSERT INTO art_styles (artist_id, name, is_active) VALUES (?, '测试画风', 1)").run(artistId)
        db.prepare("INSERT INTO style_sizes (art_style_id, name, base_price, work_days) VALUES (?, '测试插画', 100, 3)").run(Number(style.lastInsertRowid))
      }
      const image = `images/${artistId}/req045-${index}.png`
      mkdirSync(dirname(resolve(uploads, image)), { recursive: true })
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="680"><rect width="900" height="680" fill="#f4e6c9"/><circle cx="640" cy="180" r="100" fill="#d88d63"/><path d="M0 680V560L200 260L430 500L650 350L900 590V680Z" fill="#405c58"/><text x="48" y="80" font-family="sans-serif" font-size="32">REQ045 TEST ${index}</text></svg>`
      const imageFile = resolve(uploads, image)
      if (existsSync(imageFile)) throw new Error('Refusing to overwrite an existing fixture image')
      generatedImages.push(imageFile)
      await sharp(Buffer.from(svg)).png().toFile(imageFile)
      const id = Number(db.prepare(`INSERT INTO artworks (artist_id, image_path, title, is_cover, sort_order, width, height)
        VALUES (?, ?, ?, ?, ?, 900, 680)`).run(artistId, image, `REQ045 测试作品 ${index}`, index === 0 || index >= 4 ? 1 : 0, index).lastInsertRowid)
      if (index < 4) bobWorks.push(id)
      else db.prepare(`INSERT INTO artworks (artist_id, image_path, title, is_cover, sort_order, width, height)
        VALUES (?, ?, ?, 0, ?, 900, 680)`).run(artistId, image, `REQ045 测试作品 ${index} 第二幅`, index + 100)
    }
    db.prepare('COMMIT').run()
    committed = true
    return {
      bobWorks,
      orderIds,
      newArtistQq,
      setBob(fields) {
        const { db: current } = showcaseDatabase()
        try {
          if (fields.status) current.prepare('UPDATE artists SET status = ? WHERE id = ?').run(fields.status, bob.id)
          if (fields.takedown !== undefined) current.prepare('UPDATE artists SET home_takedown_at = ? WHERE id = ?').run(fields.takedown ? new Date().toISOString() : null, bob.id)
        } finally { current.close() }
      },
      cleanup() {
        const { db: current } = showcaseDatabase()
        try {
          current.prepare('UPDATE artists SET status = ?, home_takedown_at = ? WHERE id = ?').run(bob.status, bob.home_takedown_at, bob.id)
          for (const id of bobWorks) {
            if (!originalWorks.some(work => work.id === id)) current.prepare('DELETE FROM artworks WHERE id = ?').run(id)
          }
          for (const id of newArtistIds) current.prepare('DELETE FROM artists WHERE id = ?').run(id)
          for (const id of orderIds) current.prepare('DELETE FROM orders WHERE id = ?').run(id)
          if (priorDirectory) current.prepare("INSERT OR REPLACE INTO platform_config (key, value) VALUES ('directory_enabled', ?)").run(priorDirectory.value)
          else current.prepare("DELETE FROM platform_config WHERE key = 'directory_enabled'").run()
        } finally { current.close() }
        for (const image of generatedImages) rmSync(image, { force: true })
      }
    }
  } finally {
    try {
      if (!committed) {
        db.prepare('ROLLBACK').run()
      }
    } finally {
      db.close()
      if (!committed) for (const image of generatedImages) rmSync(image, { force: true })
    }
  }
}
