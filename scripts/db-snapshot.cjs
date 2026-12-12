// Run via stdin inside the running web container, from /app/server.
// The host may already be on a newer revision than the container.
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const Database = require('better-sqlite3')

const [source, target] = process.argv.slice(2)
const temporary = path.join(path.dirname(target), '.snapshot-' + randomUUID() + '.tmp')
const db = new Database(source, { readonly: true, fileMustExist: true })
try {
  db.prepare('SELECT 1 FROM artists LIMIT 1').get()
  db.prepare('SELECT 1 FROM orders LIMIT 1').get()
  db.prepare('VACUUM INTO ?').run(temporary)
  const check = new Database(temporary, { readonly: true, fileMustExist: true })
  try {
    if (check.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error('Database integrity check failed')
    if (check.pragma('foreign_key_check').length) throw new Error('Foreign key check failed')
  } finally {
    check.close()
  }
  // Same-directory hard link publishes a complete snapshot without replacing an existing one.
  fs.linkSync(temporary, target)
} finally {
  db.close()
  fs.rmSync(temporary, { force: true })
}
