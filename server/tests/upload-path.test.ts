import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isUploadFile, resolveScopedUploadPath, resolveUploadPath } from '../src/shared/upload-path.js'

describe('上传目录中的相对文件路径', () => {
  let root: string
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'upload-path-')) })
  afterEach(() => { rmSync(root, { recursive: true, force: true }) })

  it('待写入文件可以定位，只有落盘的普通文件能用于附件', () => {
    const dir = join(root, 'references')
    mkdirSync(dir)
    const file = resolveScopedUploadPath(root, 'references/稿件.png', 'references/')
    expect(file).toBe(join(dir, '稿件.png'))
    expect(isUploadFile(file)).toBe(false)
    expect(isUploadFile(dir)).toBe(false)
    writeFileSync(join(dir, '稿件.png'), 'artwork')
    expect(isUploadFile(file)).toBe(true)
  })

  it('过程稿仅匹配指定画师目录，根目录本身不能作为文件', () => {
    expect(resolveScopedUploadPath(root, 'previews/21/a.png', 'previews/2/')).toBeNull()
    expect(resolveScopedUploadPath(root, 'previews/2/a.png', 'previews/2/')).toBe(join(root, 'previews', '2', 'a.png'))
    expect(resolveUploadPath(root, '.')).toBeNull()
    expect(isUploadFile(null)).toBe(false)
  })
})
