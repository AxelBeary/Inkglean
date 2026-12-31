import { appendFileSync, mkdtempSync, mkdirSync, readdirSync, renameSync, rmdirSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { expect, it, vi } from 'vitest'
import { backupUploads, listUploadFiles } from '../scripts/backup-uploads.js'

const { beforeOpen, beforeRead } = vi.hoisted(() => ({
  beforeOpen: vi.fn<(path: string) => void>(),
  beforeRead: vi.fn<(path: string) => void>()
}))

vi.mock('fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('fs/promises')>()
  return {
    ...fs,
    open: async (path: string, flags: string | number) => {
      beforeOpen(path)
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

it('archives regular files only, skipping directory links and file links where supported', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'backup-uploads-links-'))
  const uploadDir = join(dir, 'uploads')
  const sourceDir = join(dir, 'source')
  const directoryLink = join(uploadDir, 'directory-link')
  let hasJunction = false
  try {
    mkdirSync(uploadDir)
    mkdirSync(sourceDir)
    writeFileSync(join(uploadDir, 'regular.txt'), 'local')
    const source = join(sourceDir, 'sample.txt')
    writeFileSync(source, 'sample')
    symlinkSync(sourceDir, directoryLink, 'junction')
    hasJunction = process.platform === 'win32'
    try {
      symlinkSync(source, join(uploadDir, 'file-link'), 'file')
    } catch (err) {
      if (process.platform !== 'win32' || (err as NodeJS.ErrnoException).code !== 'EPERM') throw err
    }
    expect(listUploadFiles(uploadDir)).toEqual(['regular.txt'])
    const result = await backupUploads({ uploadDir, backupDir: join(dir, 'backups') })
    expect(result.files).toBe(1)
  } finally {
    if (hasJunction) rmdirSync(directoryLink)
    rmSync(dir, { recursive: true, force: true })
  }
})

it('aborts before reading a replacement file and keeps the previous archive', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'backup-uploads-replace-'))
  const uploadDir = join(dir, 'uploads')
  const backupDir = join(dir, 'backups')
  try {
    mkdirSync(uploadDir)
    mkdirSync(backupDir)
    writeFileSync(join(uploadDir, 'regular.txt'), 'original')
    writeFileSync(join(backupDir, 'uploads-previous.tar.gz'), 'previous')
    beforeOpen.mockImplementationOnce(path => {
      renameSync(path, join(dir, 'original.txt'))
      writeFileSync(path, 'replacement')
    })
    beforeRead.mockClear()
    await expect(backupUploads({ uploadDir, backupDir })).rejects.toThrow(/source changed/)
    expect(beforeRead).not.toHaveBeenCalled()
    expect(readdirSync(backupDir)).toEqual(['uploads-previous.tar.gz'])
  } finally {
    beforeOpen.mockReset()
    rmSync(dir, { recursive: true, force: true })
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
