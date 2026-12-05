import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdirSync, readdirSync, existsSync, writeFileSync } from 'fs'
import { resolve, join } from 'path'
import { db, cleanDb, seedArtist } from './setup.js'
import { buildApp } from '../src/app.js'
import { createSession } from '../src/features/auth/auth.service.js'
import { createArtwork } from '../src/features/artist/artist-artwork.service.js'
import {
  safeSharp,
  resolveInputPixelLimit,
  resetPixelLimitWarnState,
  SAFE_SHARP_INPUT_LIMIT,
  SHARP_MAX_INPUT_PIXELS,
  UPLOAD_MAX_INPUT_PIXELS_ENV
} from '../src/shared/sharp-safe.js'
import type { FastifyInstance } from 'fastify'

/**
 * A1 + A2 回归（wave-20261205b）：图片像素炸弹与「魔数 = 扩展名」一致性
 *
 * 为什么必须走真实入口：这两条防线的价值全在「上传路由真的调了它」——
 * 只测 safeSharp/sniffImageMagic 这类辅助函数，删掉路由里的调用点用例照样全绿。
 * 因此主用例全部 app.inject 打 /api/upload/image（与生产同一条中间件/落盘/清理链路）。
 *
 * 像素炸弹夹具：**只声明尺寸、不带真实像素数据**的 PNG（IHDR 写 10000×10000，IDAT 为压缩空数据）。
 * 为什么这么造：真的解一张 1 亿像素的图，测试自己就会吃掉 400MB 并可能把 CI 打挂——
 * 而攻击者本来也不需要带像素数据，libvips 是按**文件头声明尺寸**判定的，这正是攻击面。
 */

const UPLOAD_DIR = process.env.UPLOAD_DIR || './uploads'

/** crc32（PNG 每个 chunk 都要）：手写表，避免依赖 node:zlib 的 crc32 版本差异 */
const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  return table
})()

function crc32(buf: Buffer): number {
  let c = -1
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xFF] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'latin1')
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crc])
}

/**
 * 造「声明 width×height 的 PNG」：IHDR 尺寸是真的，IDAT 只有一个空 zlib 流。
 * libvips 在读文件头阶段按 IHDR 面积判定 limitInputPixels（不需要解像素），因此这张
 * 几十字节的文件足以代表「50000×50000 的几百 KB PNG」那类炸弹。
 */
function pngDeclaring(width: number, height: number): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // color type: RGBA
  const idat = Buffer.from([0x78, 0x9C, 0x63, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01])
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

/** 真实小 PNG（用 sharp 现生成，只作夹具，不是被测路径） */
async function realPng(width = 16, height = 16): Promise<Buffer> {
  const sharp = (await import('sharp')).default
  return sharp({ create: { width, height, channels: 3, background: '#336699' } }).png().toBuffer()
}

async function realJpeg(): Promise<Buffer> {
  const sharp = (await import('sharp')).default
  return sharp({ create: { width: 8, height: 8, channels: 3, background: '#993366' } }).jpeg().toBuffer()
}

function multipartBody(filename: string, contentType: string, content: Buffer) {
  const boundary = '----GuardBoundary' + Date.now() + Math.random().toString(36).slice(2)
  const head = Buffer.from(
    '--' + boundary + '\r\n' +
    'Content-Disposition: form-data; name="file"; filename="' + filename + '"\r\n' +
    'Content-Type: ' + contentType + '\r\n' +
    '\r\n',
    'utf8'
  )
  const tail = Buffer.from('\r\n--' + boundary + '--\r\n')
  return { boundary, body: Buffer.concat([head, content, tail]) }
}

/**
 * 超时保护：像素炸弹的失败形态不是报错而是「卡住/被 OOM Kill」。
 * 用例要能证明「被判据挡住」而不是「恰好还没解完」，所以给每张炸弹一个硬截止。
 */
async function withinDeadline<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} 超时 ${ms}ms 未返回：疑似按声明尺寸解码/卡死`)), ms)
  })
  try {
    return await Promise.race([work, deadline])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

describe('A1 图片像素炸弹防护（真实上传入口）', () => {
  let app: FastifyInstance

  beforeEach(async () => {
    cleanDb()
    mkdirSync(resolve(UPLOAD_DIR), { recursive: true })
    app = await buildApp({ logger: false })
    await app.ready()
  })

  afterEach(async () => {
    await app.close()
  })

  function artistDir(artistId: number): string {
    return resolve(join(UPLOAD_DIR, 'images', String(artistId)))
  }

  async function upload(token: string, filename: string, contentType: string, content: Buffer) {
    const { boundary, body } = multipartBody(filename, contentType, content)
    return app.inject({
      method: 'POST',
      url: '/api/upload/image',
      headers: {
        Authorization: `Bearer ${token}`,
        'content-type': 'multipart/form-data; boundary=' + boundary
      },
      payload: body
    })
  }

  it('TC-IMG-01: 声明 10000×10000（1 亿像素）的 PNG → 400 拒绝、不落盘、不卡死', async () => {
    const artist = seedArtist({ qq_number: '70001', subdomain: 'guard-a' })
    const token = createSession(artist.id, artist.token_version)
    // 前置：这张图的声明面积确实超过默认预算（否则用例就是自欺欺人）
    expect(10_000 * 10_000).toBeGreaterThan(SAFE_SHARP_INPUT_LIMIT)

    const started = Date.now()
    const res = await withinDeadline(
      upload(token, 'bomb.png', 'image/png', pngDeclaring(10_000, 10_000)),
      5000,
      '像素炸弹上传'
    )
    expect(Date.now() - started).toBeLessThan(5000)

    expect(res.statusCode).toBe(400)
    expect((res.json() as { code?: string }).code).toBe('ILLEGAL_FILE_TYPE')
    // 半文件必须清干净：留一张炸弹在磁盘上，下游任何一次 sharp 读取都可能被它带崩
    const dir = artistDir(artist.id)
    expect(existsSync(dir) ? readdirSync(dir) : []).toHaveLength(0)
  })

  it('TC-IMG-02: 正常 PNG 仍能上传成功（防误伤）', async () => {
    const artist = seedArtist({ qq_number: '70002', subdomain: 'guard-b' })
    const token = createSession(artist.id, artist.token_version)

    const res = await upload(token, 'ok.png', 'image/png', await realPng())
    expect(res.statusCode).toBe(200)
    const filePath = (res.json() as { filePath: string }).filePath
    expect(existsSync(resolve(join(UPLOAD_DIR, filePath)))).toBe(true)
  })

  it('TC-IMG-03: 服务层 createArtwork 遇到炸弹 → 不抛错、宽高留 null（可用性不被炸弹拖垮）', async () => {
    const artist = seedArtist({ qq_number: '70003', subdomain: 'guard-c' })
    const rel = `images/${artist.id}/bomb-direct.png`
    const abs = resolve(join(UPLOAD_DIR, rel))
    mkdirSync(resolve(join(UPLOAD_DIR, 'images', String(artist.id))), { recursive: true })
    writeFileSync(abs, pngDeclaring(12_000, 12_000))

    const started = Date.now()
    const artwork = await withinDeadline(
      createArtwork(artist.id, { imagePath: rel, title: '炸弹降级' }),
      5000,
      'createArtwork 读炸弹宽高'
    )
    expect(Date.now() - started).toBeLessThan(5000)
    expect(artwork?.id).toBeGreaterThan(0)
    expect(artwork?.width).toBeNull()
    expect(artwork?.height).toBeNull()
    expect(db.prepare('SELECT width, height FROM artworks WHERE id = ?').get(artwork?.id)).toEqual({ width: null, height: null })
  })

  it('TC-IMG-04: safeSharp 读炸弹文件头即抛错（三处调用共用的同一道闸）', async () => {
    const abs = resolve(join(UPLOAD_DIR, 'bomb-unit.png'))
    mkdirSync(resolve(UPLOAD_DIR), { recursive: true })
    writeFileSync(abs, pngDeclaring(10_000, 10_000))
    await expect(withinDeadline(safeSharp(abs).metadata(), 5000, 'metadata 读炸弹')).rejects.toThrow(/pixel limit/i)
  })
})

describe('A1 像素上限解析 resolveInputPixelLimit', () => {
  let saved: string | undefined

  beforeEach(() => {
    saved = process.env[UPLOAD_MAX_INPUT_PIXELS_ENV]
    delete process.env[UPLOAD_MAX_INPUT_PIXELS_ENV]
    resetPixelLimitWarnState()
  })

  afterEach(() => {
    if (saved === undefined) delete process.env[UPLOAD_MAX_INPUT_PIXELS_ENV]
    else process.env[UPLOAD_MAX_INPUT_PIXELS_ENV] = saved
    resetPixelLimitWarnState()
  })

  it('TC-IMG-05: 未配置 / 空串 → 默认 40,000,000', () => {
    expect(resolveInputPixelLimit()).toBe(SAFE_SHARP_INPUT_LIMIT)
    expect(resolveInputPixelLimit('')).toBe(SAFE_SHARP_INPUT_LIMIT)
    expect(resolveInputPixelLimit('   ')).toBe(SAFE_SHARP_INPUT_LIMIT)
  })

  it('TC-IMG-06: 合法值生效（含 sharp 自身上限）', () => {
    expect(resolveInputPixelLimit('80000000')).toBe(80_000_000)
    expect(resolveInputPixelLimit(String(SHARP_MAX_INPUT_PIXELS))).toBe(SHARP_MAX_INPUT_PIXELS)
    process.env[UPLOAD_MAX_INPUT_PIXELS_ENV] = '60000000'
    expect(resolveInputPixelLimit()).toBe(60_000_000)
  })

  it('TC-IMG-07: 脏值一律回落默认且不抛异常（启动/热路径不能被脏配置带崩）', () => {
    for (const dirty of ['abc', '0', '-1', '1.5', 'NaN', 'Infinity', String(SHARP_MAX_INPUT_PIXELS + 1)]) {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        expect(() => resolveInputPixelLimit(dirty)).not.toThrow()
        expect(resolveInputPixelLimit(dirty)).toBe(SAFE_SHARP_INPUT_LIMIT)
      } finally {
        warn.mockRestore()
      }
    }
  })

  it('TC-IMG-08: 脏值只 warn 一次（上传高频路径不刷日志）', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      resolveInputPixelLimit('abc')
      resolveInputPixelLimit('0')
      resolveInputPixelLimit('999999999999')
      expect(warn).toHaveBeenCalledTimes(1)
    } finally {
      warn.mockRestore()
    }
    // 合法值不告警
    const warn2 = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      resolveInputPixelLimit('50000000')
      expect(warn2).not.toHaveBeenCalled()
    } finally {
      warn2.mockRestore()
    }
  })
})

describe('A2 真实格式与扩展名一致（真实上传入口）', () => {
  let app: FastifyInstance

  beforeEach(async () => {
    cleanDb()
    mkdirSync(resolve(UPLOAD_DIR), { recursive: true })
    app = await buildApp({ logger: false })
    await app.ready()
  })

  afterEach(async () => {
    await app.close()
  })

  async function upload(token: string, filename: string, contentType: string, content: Buffer) {
    const { boundary, body } = multipartBody(filename, contentType, content)
    return app.inject({
      method: 'POST',
      url: '/api/upload/image',
      headers: {
        Authorization: `Bearer ${token}`,
        'content-type': 'multipart/form-data; boundary=' + boundary
      },
      payload: body
    })
  }

  it('TC-IMG-09: PNG 内容命名 .jpg → 400 且半文件清理', async () => {
    const artist = seedArtist({ qq_number: '70009', subdomain: 'guard-fmt-a' })
    const token = createSession(artist.id, artist.token_version)

    const res = await upload(token, 'fake.jpg', 'image/jpeg', await realPng())
    expect(res.statusCode).toBe(400)
    expect((res.json() as { code?: string }).code).toBe('ILLEGAL_FILE_TYPE')
    const dir = resolve(join(UPLOAD_DIR, 'images', String(artist.id)))
    expect(existsSync(dir) ? readdirSync(dir) : []).toHaveLength(0)
  })

  it('TC-IMG-10: JPEG 内容命名 .png → 400', async () => {
    const artist = seedArtist({ qq_number: '70010', subdomain: 'guard-fmt-b' })
    const token = createSession(artist.id, artist.token_version)

    const res = await upload(token, 'fake.png', 'image/png', await realJpeg())
    expect(res.statusCode).toBe(400)
    expect((res.json() as { code?: string }).code).toBe('ILLEGAL_FILE_TYPE')
  })

  it('TC-IMG-11: .jpeg 与 .jpg 同族——JPEG 内容命名 .jpeg 放行', async () => {
    const artist = seedArtist({ qq_number: '70011', subdomain: 'guard-fmt-c' })
    const token = createSession(artist.id, artist.token_version)

    const res = await upload(token, 'photo.jpeg', 'image/jpeg', await realJpeg())
    expect(res.statusCode).toBe(200)
    expect((res.json() as { filePath: string }).filePath).toMatch(/\.jpeg$/)
  })

  it('TC-IMG-12: GIF / WebP 真图正常放行（防误伤其它格式族）', async () => {
    const artist = seedArtist({ qq_number: '70012', subdomain: 'guard-fmt-d' })
    const token = createSession(artist.id, artist.token_version)
    const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
    const webp = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEALmk0mk0iIiIiIgBoSygABc6zbAAA', 'base64')

    expect((await upload(token, 'a.gif', 'image/gif', gif)).statusCode).toBe(200)
    expect((await upload(token, 'b.webp', 'image/webp', webp)).statusCode).toBe(200)
  })
})
