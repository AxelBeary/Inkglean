import { describe, it, expect, beforeEach, afterAll } from 'vitest'
import { mkdirSync, rmSync } from 'fs'
import { join, resolve, relative, dirname } from 'path'
import sharp from 'sharp'
import { cleanDb, seedArtist } from './setup.js'
import * as artistService from '../src/features/artist/artist.service.js'

// ============================================
// P3 加固回归：作品宽高读取的路径夹取
//
// 来历：安全扫描（2026-12-08，15 条/253 处 path traversal）逐条核完后，
// 全仓围堵写法已统一为 `startsWith(root + sep)`；唯一确认缺一层守卫的点是
// artist-artwork.service.ts 中读作品宽高处 —— image_path 由调用方传入，
// 直接 join 后交给 safeSharp，未验证是否仍在上传根内。
//
// 变异口径：去掉源码里的 startsWith 夹取后，TC-CONTAIN-02/03 必红
// （sharp 会读到根外的 PNG 并把 33×21 写进作品行）。
// ============================================

const UPLOAD_DIR = resolve(process.env.UPLOAD_DIR as string)
const OUTSIDE_DIR = resolve(UPLOAD_DIR, '..', 'outside-artwork-containment')

interface ArtworkWithSize {
  id: number
  width: number | null
  height: number | null
}

async function writePng(absPath: string, width: number, height: number): Promise<void> {
  mkdirSync(dirname(absPath), { recursive: true })
  await sharp({ create: { width, height, channels: 3, background: { r: 10, g: 20, b: 30 } } })
    .png()
    .toFile(absPath)
}

describe('作品宽高读取的路径夹取（P3 加固）', () => {
  beforeEach(() => {
    cleanDb()
  })

  afterAll(() => {
    rmSync(OUTSIDE_DIR, { recursive: true, force: true })
  })

  it('TC-CONTAIN-01: 上传根内的 image_path 正常读出宽高（夹取不误伤合法路径）', async () => {
    const artist = seedArtist({ qq_number: '90001', subdomain: 'contain-a' })
    const rel = `images/${artist.id}/inside.png`
    await writePng(join(UPLOAD_DIR, rel), 12, 9)

    const art = (await artistService.createArtwork(artist.id, { imagePath: rel, title: '根内' })) as unknown as ArtworkWithSize

    expect(art.width).toBe(12)
    expect(art.height).toBe(9)
  })

  it('TC-CONTAIN-02: ../ 逃逸到上传根外时不得读取该文件（宽高留空，作品照常创建）', async () => {
    const artist = seedArtist({ qq_number: '90002', subdomain: 'contain-b' })
    const outsideAbs = join(OUTSIDE_DIR, 'escape.png')
    await writePng(outsideAbs, 33, 21)
    const escapeRel = relative(UPLOAD_DIR, outsideAbs).replace(/\\/g, '/')
    expect(escapeRel.startsWith('..')).toBe(true)

    const art = (await artistService.createArtwork(artist.id, { imagePath: escapeRel, title: '逃逸' })) as unknown as ArtworkWithSize

    expect(art.width).toBeNull()
    expect(art.height).toBeNull()
    expect(art.id).toBeGreaterThan(0)
  })

  it('TC-CONTAIN-03: 绝对路径落在根外时同样被夹掉', async () => {
    const artist = seedArtist({ qq_number: '90003', subdomain: 'contain-c' })
    const outsideAbs = join(OUTSIDE_DIR, 'absolute.png')
    await writePng(outsideAbs, 40, 30)

    const art = (await artistService.createArtwork(artist.id, { imagePath: outsideAbs, title: '绝对路径' })) as unknown as ArtworkWithSize

    expect(art.width).toBeNull()
    expect(art.height).toBeNull()
  })
})
