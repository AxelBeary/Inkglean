import { appendFileSync, mkdtempSync, mkdirSync, readdirSync, rmSync, truncateSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { expect, it, vi } from 'vitest'
import { backupUploads } from '../scripts/backup-uploads.js'

const { beforeRead } = vi.hoisted(() => ({
  beforeRead: vi.fn<(path: string) => void>()
}))

vi.mock('fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('fs/promises')>()
  return {
    ...fs,
    open: async (path: string, flags: string) => {
      const file = await fs.open(path, flags)
      const read = file.read.bind(file)
      return Object.assign(file, {
        read: (buffer: Buffer, offset: number, length: number, position: number) => {
          beforeRead(path)
          return read(buffer, offset, length, position)
        }
      })
    }
  }
})

it.each([
  { label: 'grows', mutate: (path: string) => appendFileSync(path, 'more'), error: /source changed/ },
  { label: 'shrinks', mutate: (path: string) => truncateSync(path, 1), error: /source was truncated/ }
])('does not publish or rotate backups when a source $label during the read', async ({ mutate, error }) => {
  const dir = mkdtempSync(join(tmpdir(), 'backup-uploads-race-'))
  const uploadDir = join(dir, 'uploads')
  const backupDir = join(dir, 'backups')
  const previous = ['uploads-2020-01-01.tar.gz', 'uploads-2020-01-02.tar.gz']
  try {
    mkdirSync(uploadDir)
    mkdirSync(backupDir)
    writeFileSync(join(uploadDir, 'deliverable.txt'), 'initial contents')
    for (const name of previous) writeFileSync(join(backupDir, name), 'previous backup')
    // Mutate a real file after the archiver has captured its initial size.
    beforeRead.mockImplementationOnce(mutate)

    await expect(backupUploads({ uploadDir, backupDir })).rejects.toThrow(error)
    expect(readdirSync(backupDir).sort()).toEqual(previous)
  } finally {
    beforeRead.mockReset()
    rmSync(dir, { recursive: true, force: true })
  }
})
