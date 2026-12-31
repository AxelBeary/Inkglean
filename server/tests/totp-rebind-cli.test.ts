import { spawnSync } from 'node:child_process'
import { randomInt } from 'node:crypto'
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { registerDesktopDevice } from '../src/features/auth/devices.service.js'
import { cleanDb, db, seedArtist } from './setup.js'

describe('TOTP 恢复命令', () => {
  it.each([false, true])('原子替换密钥和作废会话（设备删除失败: %s）', (failDeletion) => {
    cleanDb()
    const qq = String(randomInt(10 ** 13, 10 ** 14))
    const artist = seedArtist({ qq_number: qq })
    const other = seedArtist({ qq_number: '10002', subdomain: 'other' })
    const device = registerDesktopDevice(artist.id, 'recovery-test-device', null, null)
    registerDesktopDevice(artist.id, 'second-recovery-test-device', null, null)
    const otherDevice = registerDesktopDevice(other.id, 'unrelated-device', null, null)

    const dir = mkdtempSync(join(tmpdir(), 'inkglean-totp-rebind-'))
    const dbPath = join(dir, 'test.db')
    const fixture = new Database(db.serialize())
    try {
      // 让独立 CLI 连接使用真实迁移后的表结构，不接触当前运行目录的数据库。
      // VACUUM INTO 需要目标文件不存在。
      if (failDeletion) {
        fixture.exec(`
          CREATE TRIGGER reject_device_revocation BEFORE DELETE ON desktop_devices
          BEGIN SELECT RAISE(ABORT, 'test device deletion failure'); END;
        `)
      }
      fixture.prepare('VACUUM INTO ?').run(dbPath)

      const result = spawnSync(process.execPath, [
        '--import', import.meta.resolve('tsx'),
        // 跳过 CLI 的可选在线验证，避免把测试数据发送给本机正在运行的服务。
        '--import', 'data:text/javascript,globalThis.fetch = async () => { throw new Error() }',
        fileURLToPath(new URL('../scripts/totp-rebind.ts', import.meta.url)), qq
      ], { env: { ...process.env, DB_PATH: dbPath, TMPDIR: dir, TEMP: dir, TMP: dir }, encoding: 'utf8', timeout: 5000 })
      expect(result.error).toBeUndefined()
      expect(result.status).toBe(failDeletion ? 1 : 0)
      if (failDeletion) expect(result.stderr).toContain('test device deletion failure')

      const recovered = new Database(dbPath, { readonly: true })
      try {
        const row = recovered.prepare('SELECT totp_secret, totp_verified, token_version FROM artists WHERE id = ?')
          .get(artist.id)
        const devices = recovered.prepare('SELECT id FROM desktop_devices WHERE artist_id = ?').all(artist.id)
        const dirs = readdirSync(dir).filter(name => name.startsWith('inkglean-recovery-'))
        expect(dirs).toHaveLength(failDeletion ? 0 : 1)
        const rebound = recovered.prepare('SELECT totp_rebound_at FROM artists WHERE id = ?').get(artist.id)
        if (failDeletion) {
          expect(rebound).toEqual({ totp_rebound_at: null })
          expect(row).toEqual({
            totp_secret: artist.totp_secret, totp_verified: 1, token_version: artist.token_version
          })
          expect(devices).toContainEqual({ id: device.id })
          expect(devices).toHaveLength(2)
        } else {
          const output = result.stdout + result.stderr
          expect(output.includes((row as { totp_secret: string }).totp_secret)).toBe(false)
          expect(output.includes('otpauth://')).toBe(false)
          expect(rebound).toEqual({ totp_rebound_at: expect.any(String) })
          const qrPath = join(dir, dirs[0], 'totp.png')
          expect(output.includes(qrPath)).toBe(true)
          expect(statSync(qrPath).size).toBeGreaterThan(0)
          if (process.platform !== 'win32') expect(statSync(qrPath).mode & 0o777).toBe(0o600)
          expect(row).toEqual({
            totp_secret: expect.any(String), totp_verified: 1, token_version: artist.token_version + 1
          })
          expect(row).not.toHaveProperty('totp_secret', artist.totp_secret)
          expect(devices).toEqual([])
        }
        expect(recovered.prepare('SELECT token_version FROM artists WHERE id = ?').get(other.id))
          .toEqual({ token_version: other.token_version })
        expect(recovered.prepare('SELECT id FROM desktop_devices WHERE artist_id = ?').all(other.id))
          .toEqual([{ id: otherDevice.id }])
      } finally {
        recovered.close()
      }
    } finally {
      fixture.close()
      rmSync(dir, { force: true, recursive: true })
    }
  })
})
