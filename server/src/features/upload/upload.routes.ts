import { requireAuth } from '../../shared/middleware/auth.js'
import { mkdirSync, existsSync, unlinkSync, statSync, openSync, readSync, closeSync } from 'fs'
import { join, extname, basename, resolve, relative, sep } from 'path'
import { pipeline } from 'stream/promises'
import { createWriteStream } from 'fs'
import { nanoid } from 'nanoid'
// 合规整改（legal-audit-20261128 · 裁决书 §4.5）: 公开作品图剥 EXIF（与「发布为作品」共用一份实现）
import { stripPublicImageMetadata } from '../../shared/image-metadata.js'
import { rateLimit } from '../../shared/middleware/rate-limit.js'
import { signedUrl } from '../../shared/file-sign.js'
import { AppError, E } from '../../shared/errors.js'
import { getDiskHeadroom } from '../admin/health.service.js'
import * as trackingService from '../tracking/tracking.service.js'
// v86（事件流水幕布步 1）：参考图上传落流水
import { recordEvent, ACTIONS } from '../activity/activity.service.js'
import db from '../../db/connection.js'
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'

// ============================================
// 文件上传路由
// UPLOAD_DIR 优先由 app.js 通过插件选项传入，保证与静态服务路径一致
// ============================================
const MAX_FILE_SIZE = 10 * 1024 * 1024 // 10MB（图片/参考图）
const DELIVER_MAX_SIZE = 50 * 1024 * 1024 // P2-A: 交付文件放宽到 50MB
// 参考图张数上限：与下单 references maxItems 同源（order-client.routes.ts / order-list.routes.ts 请求 schema）
const MAX_REFERENCE_COUNT = 5

// 白名单：只允许图片扩展名（防 .html/.svg XSS）
const ALLOWED_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.gif']
const RECOMMENDED_TYPES = ['image/webp', 'image/jpeg', 'image/png']

// MIME 类型白名单（双重校验，防扩展名伪造）
const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']

// 交付文件白名单（不含 .svg — SVG 可内嵌脚本，同源存储会导致 XSS）
const DELIVER_ALLOWED = [
  '.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp',
  '.psd', '.ai', '.tiff', '.pdf',
  '.zip', '.rar', '.7z',
  '.mp4', '.mov',
  '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.txt', '.md'
]

// 交付文件 MIME 黑名单（拒绝可执行/可渲染脚本的类型）
const DELIVER_BLOCKED_MIME = ['image/svg+xml', 'text/html', 'application/xhtml+xml']

// F0200：清理端点单次最多删除的路径条数（弹窗内 staged 上限远低于此，防批量滥用）
const CLEANUP_MAX_ITEMS = 10
// F0200：单条路径长度上限（images/{artistId}/{nanoid12}{ext} 实际 < 60 字符，200 已宽裕）
const CLEANUP_PATH_MAX_LEN = 200

/**
 * SEC-1：查这批路径里「仍被业务引用」的（images/ 前缀下的四列全部落点）。
 *
 * 为什么是这四列：`images/{artistId}/` 不只住孤儿图——作品集与交付公开副本落
 * `artworks.image_path`（`order-gallery.service.ts` 发布时把 deliverables/ 复制成
 * `images/{artistId}/{nanoid}{ext}` 再建 artworks 行），画风封面落 `art_styles.cover_image`，
 * 头像落 `artists.avatar`，尺寸示例图落 `style_sizes.image`（style.service.ts 写入前
 * 同款校验 `images/{artistId}/` 前缀）。删掉它们 = 客户端主页/查单页裂图且不可恢复。
 * 可排除的三列（已逐个查写入方）：price_tiers.example_image 零写入方；
 * orders.focus_image_path 指向 references/；order_notes.image_path 指向 notes/。
 *
 * 为什么一条 UNION + 参数按表重复绑定：单次 `IN (...)` 批量判定，避免「四张表四次
 * 往返」还漏表；表名/列名全是本文件常量字面量，值一律 `?` 占位（无拼接注入面）。
 */
function findReferencedImagePaths(paths: string[]): string[] {
  const marks = paths.map(() => '?').join(', ')
  const rows = db.prepare(`
    SELECT image_path AS path FROM artworks    WHERE image_path IN (${marks})
    UNION SELECT cover_image FROM art_styles   WHERE cover_image IN (${marks})
    UNION SELECT avatar      FROM artists      WHERE avatar      IN (${marks})
    UNION SELECT image       FROM style_sizes  WHERE image       IN (${marks})
  `).all(...paths, ...paths, ...paths, ...paths) as Array<{ path: string }>
  return rows.map(r => r.path).sort()
}

// ─── GHSA-6pf3-g4xq-854w（Wave1·高）参考图囤积守卫 ───
// 单文件 10MB × 10 次/10 分/IP 的次数限流拦不住囤积：未绑定订单的登记行此前全仓零 DELETE，
// 孤儿回收又把这些行当「DB 仍引用」→ 磁盘只进不出（实算 14.4GB/天/IP）。三道闸：
//   ① 写盘前磁盘水位（health.service getDiskHeadroom，见本文件 reference 路由）
//   ② 写盘前累计字节配额（本段，per-anon 与 per-IP 各算一份，绑定/TTL 清扫后额度自动释放）
//   ③ 未绑定行的 TTL 清理（app.ts gcDatabaseTtl，REFERENCE_UPLOAD_TTL_DAYS 默认 3 天）
// 配额阈值 env REFERENCE_UPLOAD_MAX_TOTAL_MB（MB，默认 50；0 = 显式关闭配额）。
const REFERENCE_UNBOUND_MAX_MB_DEFAULT = 50

/** 未绑定参考图的累计字节上限（每次请求现读 env，运维不改码即可调档） */
function referenceUnboundMaxBytes(): number {
  const raw = Number(process.env.REFERENCE_UPLOAD_MAX_TOTAL_MB)
  const mb = Number.isFinite(raw) && raw >= 0 ? raw : REFERENCE_UNBOUND_MAX_MB_DEFAULT
  return Math.floor(mb * 1024 * 1024)
}

/**
 * 某匿名凭证名下「未绑定」登记行的累计字节。
 * COALESCE(file_size, MAX_FILE_SIZE)：v77 之前的存量行没有尺寸记录，
 * 按单文件上限保守计入（宁可早拒，也不逐行 stat 磁盘——把文件系统扫描成本
 * 挂在公开无鉴权接口上等于换个姿势继续被耗尽）。
 */
function unboundBytesByAnon(anonId: number): number {
  const row = db.prepare(
    'SELECT COALESCE(SUM(COALESCE(file_size, ?)), 0) AS bytes FROM reference_uploads WHERE anon_id = ? AND order_id IS NULL'
  ).get(MAX_FILE_SIZE, anonId) as { bytes: number }
  return row.bytes
}

/** 某 IP 名下「未绑定」登记行的累计字节（ip 为 v77 新列，存量行 NULL 自然不计入；保守计入口径同上） */
function unboundBytesByIp(ip: string): number {
  const row = db.prepare(
    'SELECT COALESCE(SUM(COALESCE(file_size, ?)), 0) AS bytes FROM reference_uploads WHERE ip = ? AND order_id IS NULL'
  ).get(MAX_FILE_SIZE, ip) as { bytes: number }
  return row.bytes
}

/** 配额拒绝响应（429 + 明确码：未绑定囤积超限，等绑定或 TTL 清扫后可再试） */
function rejectQuota(reply: FastifyReply, usedBytes: number, maxBytes: number, subject: 'anon' | 'ip') {
  const toMb = (n: number) => Math.round(n / 1048576 * 10) / 10
  return reply.code(429).send({
    code: 'REFERENCE_QUOTA_EXCEEDED',
    error: '该来源尚未绑定订单的参考图已占满暂存额度，请先完成下单，或等旧参考图被暂存清理后再试',
    detail: { subject, usedMb: toMb(usedBytes), maxMb: toMb(maxBytes) }
  })
}

/** 磁盘水位拒绝响应（507 = 存储不足，非客户端可重试的频控） */
function rejectDisk(reply: FastifyReply, freeMb: number | null, minFreeMb: number) {
  return reply.code(507).send({
    code: 'DISK_WATERMARK_BLOCKED',
    error: '服务器存储空间紧张，暂时无法接收新的图片，请稍后再试，或直接把图片发给画师',
    detail: { freeMb, minFreeMb }
  })
}

// ─── A1：过程稿上传守卫（v82）───
// /api/upload/preview 此前只有次数限流 + 单文件 10MB：未挂单的过程稿在库里零行，
// 配额无从求和、也无行可做 TTL，72h 孤儿回收窗内可无上限堆积（单画师最坏 ≈86GB）。
// 三道闸与参考图同档：① 磁盘水位（复用 getDiskHeadroom/rejectDisk）
// ② per-artist 未绑定字节配额（env PREVIEW_UPLOAD_MAX_TOTAL_MB，默认 200；0 = 关闭）
// ③ 未绑定行 TTL（app.ts gcDatabaseTtl，PREVIEW_UPLOAD_TTL_DAYS 默认 3 天）
// 只做 per-artist：入口是登录态，配额主体是画师；ip 列仅作取证。
const PREVIEW_UNBOUND_MAX_MB_DEFAULT = 200

/** 未挂单过程稿的累计字节上限（每次请求现读 env，运维不改码即可调档） */
function previewUnboundMaxBytes(): number {
  const raw = Number(process.env.PREVIEW_UPLOAD_MAX_TOTAL_MB)
  const mb = Number.isFinite(raw) && raw >= 0 ? raw : PREVIEW_UNBOUND_MAX_MB_DEFAULT
  return Math.floor(mb * 1024 * 1024)
}

/**
 * 某画师名下「未绑定」过程稿台账的累计字节与条数。
 * 绑定事实以 order_previews.file_path 为准：挂单后 EXISTS 命中即出额度；
 * 删过程稿行后该台账行重新计入（磁盘文件仍在，宁严）。
 */
function unboundPreviewByArtist(artistId: number): { bytes: number; count: number } {
  const row = db.prepare(
    `SELECT COALESCE(SUM(u.file_size), 0) AS bytes, COUNT(*) AS count
     FROM preview_uploads u
     WHERE u.artist_id = ?
       AND NOT EXISTS (SELECT 1 FROM order_previews p WHERE p.file_path = u.file_path)`
  ).get(artistId) as { bytes: number; count: number }
  return row
}

/** 配额拒绝响应（429 + 明确码：未挂单过程稿占满暂存额度，等挂单或 TTL 清理后再试） */
function rejectPreviewQuota(reply: FastifyReply, usedBytes: number, maxBytes: number, unboundCount: number) {
  const toMb = (n: number) => Math.round(n / 1048576 * 10) / 10
  return reply.code(429).send({
    code: 'PREVIEW_QUOTA_EXCEEDED',
    error: `你还有 ${unboundCount} 张过程稿未加入订单，暂存额度已满；先挂到订单，或等旧图被暂存清理后再传`,
    detail: { usedMb: toMb(usedBytes), maxMb: toMb(maxBytes), unboundCount }
  })
}

/**
 * P0-B: 安全扩展名提取 — basename 剥路径成分 + 正则限字符集
 */
function safeExt(filename: string | undefined, allowList: string[]): string | null {
  const ext = extname(basename(String(filename || ''))).toLowerCase()
  if (!/^\.[a-z0-9]{1,8}$/.test(ext)) return null
  return allowList.includes(ext) ? ext : null
}

/**
 * 参考图路径归一：限定 references/ 前缀、拒绝穿越、resolve 后必须仍在 uploads 根内。
 * 与 order-route-utils.assertReferenceFileExists 同口径；差别是这里返回 null 而不是抛错——
 * 现签接口对「签不出来」的路径一律静默略过，不向匿名调用方区分「不存在 / 不归你 / 已提交」。
 */
function resolveReferencePath(uploadDir: string, filePath: string): string | null {
  if (!filePath.startsWith('references/') || filePath.includes('..')) return null
  const root = resolve(uploadDir)
  const abs = resolve(root, filePath)
  return abs.startsWith(root + sep) ? abs : null
}

function checkFileType(mimeType: string, fileName: string): { recommended: boolean; message: string | null } {
  const ext = extname(fileName).toLowerCase()
  const isRecommended = RECOMMENDED_TYPES.includes(mimeType) ||
    ['.webp', '.jpg', '.jpeg', '.png'].includes(ext)
  if (!isRecommended) {
    return {
      recommended: false,
      message: '建议转换为 JPG 或 WebP 格式以获得更好的预览体验，但当前格式也可以正常上传。'
    }
  }
  return { recommended: true, message: null }
}

/** multipart 文件数据（@fastify/multipart 返回） */
interface MultipartFile {
  filename: string
  mimetype: string
  file: NodeJS.ReadableStream & { truncated?: boolean }
}

/** 保存结果 */
interface SaveResult {
  filePath: string
  absPath: string
  size: number
}

/** 读取文件头部字节（避免把整文件读入内存） */
function readHead(absPath: string, length: number): Buffer {
  const fd = openSync(absPath, 'r')
  try {
    const buf = Buffer.alloc(length)
    const bytes = readSync(fd, buf, 0, length, 0)
    return buf.subarray(0, bytes)
  } finally {
    closeSync(fd)
  }
}

/** 图片魔数校验（d3 P2）：不信客户端 multipart 头，落库前核对真实文件头 */
function sniffImageMagic(absPath: string): boolean {
  const head = readHead(absPath, 12)
  if (head.length < 8) return false
  if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4E && head[3] === 0x47 &&
      head[4] === 0x0D && head[5] === 0x0A && head[6] === 0x1A && head[7] === 0x0A) return true
  if (head[0] === 0xFF && head[1] === 0xD8 && head[2] === 0xFF) return true
  const ascii = head.toString('latin1')
  if (ascii.startsWith('GIF87a') || ascii.startsWith('GIF89a')) return true
  return ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP'
}

/** 交付文件内容黑名单（d3 P2）：扩展名/MIME 之外的兜底，拦 HTML/SVG/XML 可脚本内容 */
function looksLikeScriptableHead(absPath: string): boolean {
  const head = readHead(absPath, 512).toString('utf8').replace(/^\uFEFF/, '').trimStart().toLowerCase()
  return head.startsWith('<!doctype html') || head.startsWith('<html') || head.startsWith('<svg') || head.startsWith('<?xml')
}

/**
 * 保存上传文件，截断时自动清理残留
 * P0-B: 路径穿越纵深防御 — 最终路径必须在 uploadDir 内
 */
async function saveUpload(data: MultipartFile, subDir: string, uploadDir: string): Promise<SaveResult | null> {
  const ext = safeExt(data.filename, ALLOWED_EXTENSIONS)
  if (!ext) throw new AppError(E.ILLEGAL_FILE_TYPE)
  const fileName = `${nanoid(12)}${ext}`
  const fullPath = join(uploadDir, subDir)

  if (!existsSync(fullPath)) mkdirSync(fullPath, { recursive: true })

  const filePath = join(subDir, fileName)
  const absPath = resolve(join(uploadDir, filePath))
  const resolvedRoot = resolve(uploadDir)

  // P0-B: 纵深防御 — 最终绝对路径必须在 uploadDir 子树内
  if (!absPath.startsWith(resolvedRoot + sep)) {
    throw new AppError(E.ILLEGAL_PATH)
  }

  try {
    await pipeline(data.file, createWriteStream(absPath))
  } catch (err) {
    // d3 P2: 写盘失败（ENOSPC/IO）清掉半文件，避免反复上传制造垃圾
    try { unlinkSync(absPath) } catch { /* 文件可能未创建 */ }
    throw err
  }

  if (data.file.truncated) {
    try { unlinkSync(absPath) } catch { /* ignore */ }
    return null
  }

  // d3 P2: MIME 头可由客户端伪造——真实内容魔数不符即拒绝并清理，HTML 不能以图片身份进公开目录
  if (!sniffImageMagic(absPath)) {
    try { unlinkSync(absPath) } catch { /* ignore */ }
    throw new AppError(E.ILLEGAL_FILE_TYPE)
  }

  const size = statSync(absPath).size
  // Windows 兼容：统一返回正斜杠路径（前端/校验均用 / 分隔）
  return { filePath: filePath.split(sep).join('/'), absPath, size }
}

/**
 * 交付文件专用保存（允许更多格式）
 */
async function saveDeliverable(data: MultipartFile, subDir: string, uploadDir: string): Promise<SaveResult | null> {
  const ext = safeExt(data.filename, DELIVER_ALLOWED)
  if (!ext) throw new AppError(E.UNSUPPORTED_FORMAT)
  const fileName = `${nanoid(12)}${ext}`
  const fullPath = join(uploadDir, subDir)

  if (!existsSync(fullPath)) mkdirSync(fullPath, { recursive: true })

  const filePath = join(subDir, fileName)
  const absPath = resolve(join(uploadDir, filePath))

  if (!absPath.startsWith(resolve(uploadDir) + sep)) {
    throw new AppError(E.ILLEGAL_PATH)
  }

  try {
    await pipeline(data.file, createWriteStream(absPath))
  } catch (err) {
    // d3 P2: 同 saveUpload——失败清理半文件
    try { unlinkSync(absPath) } catch { /* 文件可能未创建 */ }
    throw err
  }

  if (data.file.truncated) {
    try { unlinkSync(absPath) } catch { /* ignore */ }
    return null
  }

  // d3 P2: 交付文件内容黑名单——绕过 MIME 头伪造的 HTML/SVG 内容同样拒绝
  if (looksLikeScriptableHead(absPath)) {
    try { unlinkSync(absPath) } catch { /* ignore */ }
    throw new AppError(E.UNSUPPORTED_FORMAT, 400, '不支持此文件格式（SVG/HTML 不允许上传）')
  }

  const size = statSync(absPath).size
  // Windows 兼容：统一返回正斜杠路径（前端/校验均用 / 分隔）
  return { filePath: filePath.split(sep).join('/'), absPath, size }
}

export default async function uploadRoutes(fastify: FastifyInstance, opts: { uploadDir?: string }) {
  const UPLOAD_DIR = opts.uploadDir || resolve(process.env.UPLOAD_DIR || './uploads')

  await fastify.register(import('@fastify/multipart'), {
    limits: { fileSize: MAX_FILE_SIZE, files: 5 }
  })

  /**
   * POST /api/upload/image — 作品图/档位示例图（需登录）
   * P0-B: 加限流（50次/10分钟，画师批量传图场景放宽；2026-08-07 用户反馈调高）
   */
  fastify.post('/api/upload/image', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    if (!rateLimit(`upload-img:${request.ip}`, 50, 10 * 60_000)) {
      return reply.code(429).send({ error: '上传过于频繁，请稍后再试' })
    }

    const data = await request.file()
    if (!data) return reply.code(400).send({ error: '未收到文件' })

    if (safeExt(data.filename, ALLOWED_EXTENSIONS) === null || !ALLOWED_MIME_TYPES.includes(data.mimetype)) {
      return reply.code(400).send({ error: '仅支持 JPG / PNG / WebP / GIF 格式的图片' })
    }

    try {
      const result = await saveUpload(data, join('images', String(request.artist.id)), UPLOAD_DIR)
      if (!result) return reply.code(400).send({ error: '文件大小超过10MB限制' })

      // 合规整改（legal-audit-20261128 · 裁决书 §4.5）: 公开作品剥 EXIF/IPTC/XMP。
      // 为什么是这里：images/{artistId} 是 /uploads/ 静态路由中的公开前缀（无鉴权、inline），
      // 唯一能把「原图 + GPS」直接交给任何人的出口。写进该前缀只有两条路：本端点上传，
      // 与 order-gallery.publishArtwork 的「交付物复制为作品」——两处都调同一份剥离实现
      //（shared/image-metadata.ts）。
      // 为什么 references/ 不动（不是懒，是判断）：参考图走签名 URL 且按匿名凭证登记归属，
      //   是客户交给画师的**素材原件**；重编码会改变画师实际收到的保真度，且文件名/路径被
      //   reference_uploads 与订单绑定，替换内容属于改动客户提交物，不在本次授权内。
      // 为什么 deliverables/ 不动：成品交付物，重编码等于篡改客户实际下载到的东西。
      // previews/ 与 notes/ 不动：仅登录画师/持令牌客户可见，非公开目录。
      const publicExt = extname(result.absPath).toLowerCase()
      await stripPublicImageMetadata(result.absPath, publicExt, err => {
        request.log.warn({ err }, '公开作品元数据剥离失败，保留原图（不阻断上传）')
      })

      const typeCheck = checkFileType(data.mimetype, data.filename)

      return {
        filePath: result.filePath,
        url: `/uploads/${result.filePath}`,
        originalName: data.filename,
        mimeType: data.mimetype,
        // 重编码后体积会变，size 以落盘终态为准（前端配额/提示显示的是真实值）
        size: statSync(result.absPath).size,
        typeWarning: typeCheck.recommended ? null : typeCheck.message
      }
    } catch (err) {
      if (err instanceof AppError) return reply.code(err.statusCode).send({ code: err.code, error: err.message })
      throw err
    }
  })

  /**
   * POST /api/upload/reference — 参考图（客户下单用，公开）
   * P0-B: 加限流（10次/10分钟，公开接口需更严格）
   * F-10（P2-13 后端侧）: 要求 x-anon-token（复用匿名凭证机制）——有效则登记
   * (anon_id, file_path) 供下单归属校验；无 token/无效 → 拒绝上传（前端由批 G 接 token，两端同步上线）
   * GHSA-6pf3-g4xq-854w（Wave1·高）: 写盘前加两道闸——磁盘水位（507）+ 未绑定累计字节配额（429）。
   * 次数限流只压速率不压总量，磁盘耗尽的根因是「未绑定行永不删除」，故配额按未绑定字节累计。
   */
  fastify.post('/api/upload/reference', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!rateLimit(`upload-ref:${request.ip}`, 10, 10 * 60_000)) {
      return reply.code(429).send({ error: '上传过于频繁，请稍后再试' })
    }

    // F-10: 凭证先行——无效凭证不落盘不登记（限流不变，仍按 IP 计数）
    const anonToken = request.headers['x-anon-token']
    const anonId = typeof anonToken === 'string' ? trackingService.resolveAnonToken(anonToken) : null
    if (anonId == null) {
      return reply.code(400).send({ code: 'INVALID_ANON_TOKEN', error: '缺少有效匿名凭证（x-anon-token）' })
    }

    // 闸①：磁盘水位——可用空间低于阈值时拒绝公开上传（此前 checkDisk 只报表不阻断，恒 'ok'）。
    // statfs 探针自身异常时 getDiskHeadroom 返回 ok=true（开发机/非常规文件系统不吃 statfs），
    // 只记 warn 不阻断——水位未知不等于水位告急，误伤真实客户上传的代价由配额与 TTL 兜住。
    const headroom = await getDiskHeadroom(UPLOAD_DIR)
    if (headroom.probeError) {
      request.log.warn(`参考图上传前磁盘水位探针不可用（不阻断）: ${headroom.probeError}`)
    }
    if (!headroom.ok) {
      return rejectDisk(reply, headroom.freeMb, headroom.minFreeMb)
    }

    // 闸②：未绑定累计字节配额（per-anon 与 per-IP 各算一份，任一超限即拒）
    // 预留本请求的最坏用量（单文件上限 10MB）：写盘前拒，避免「先落盘再回滚」留下半文件与额外 IO
    const maxBytes = referenceUnboundMaxBytes()
    if (maxBytes > 0) {
      const usedByAnon = unboundBytesByAnon(anonId)
      if (usedByAnon + MAX_FILE_SIZE > maxBytes) {
        return rejectQuota(reply, usedByAnon, maxBytes, 'anon')
      }
      const usedByIp = unboundBytesByIp(request.ip)
      if (usedByIp + MAX_FILE_SIZE > maxBytes) {
        return rejectQuota(reply, usedByIp, maxBytes, 'ip')
      }
    }

    const data = await request.file()
    if (!data) return reply.code(400).send({ error: '未收到文件' })

    if (safeExt(data.filename, ALLOWED_EXTENSIONS) === null || !ALLOWED_MIME_TYPES.includes(data.mimetype)) {
      return reply.code(400).send({ error: '仅支持 JPG / PNG / WebP / GIF 格式的图片' })
    }

    try {
      const result = await saveUpload(data, 'references', UPLOAD_DIR)
      if (!result) return reply.code(400).send({ error: '文件大小超过10MB限制' })

      const typeCheck = checkFileType(data.mimetype, data.filename)

      // F-10: 登记归属（文件名为随机 nanoid，同路径重复登记实际不会发生；
      // file_path UNIQUE 兜底防手写路径投毒，冲突即 500 由全局兜底）
      // v77（GHSA-6pf3-g4xq-854w）：一并登记 request.ip 与落盘真实字节数，供配额 SUM 使用
      db.prepare('INSERT INTO reference_uploads (anon_id, file_path, ip, file_size) VALUES (?, ?, ?, ?)')
        .run(anonId, result.filePath, request.ip, result.size)
      // v86（事件流水幕布步 1）：参考图上传进流水。actor_kind='anon'——上传者靠匿名令牌识别、
      // 不是登录画师（D3=B 排除的是访客浏览，不排除匿名但有后果的上传动作）。
      // 只记字节数，不记文件名（原文件名可能含客户信息）。
      recordEvent({
        actorKind: 'anon',
        actorId: null,
        ip: request.ip,
        action: ACTIONS.referenceUpload,
        targetType: null,
        targetId: null,
        meta: { bytes: result.size, anonId },
        outcome: 'ok'
      })

      return {
        filePath: result.filePath,
        url: signedUrl(result.filePath),
        originalName: data.filename,
        mimeType: data.mimetype,
        size: result.size,
        typeWarning: typeCheck.recommended ? null : typeCheck.message
      }
    } catch (err) {
      if (err instanceof AppError) return reply.code(err.statusCode).send({ code: err.code, error: err.message })
      throw err
    }
  })

  /**
   * POST /api/upload/reference/sign — 草稿恢复时按 filePath 现签参考图预览 URL（公开，需 x-anon-token）
   *
   * 为什么要有：草稿只存 references/ 路径（签名 URL 5 分钟过期，存下来必是裂图），恢复后列表有
   * 文件名却没有缩略图。这里按路径重签，TTL 仍走 signedUrl 的 5 分钟。
   *
   * 安全口径（与上传登记/下单归属同源；任一条不满足只是「不返回」，不区分原因、不泄露存在性）：
   * ① 路径必须 references/ 前缀、不含 ..、resolve 后仍在 uploads 根内（同 assertReferenceFileExists 口径）；
   * ② 必须命中 reference_uploads 且 anon_id = 当前凭证——他人上传的文件签不出来；
   * ③ 只签 order_id IS NULL 的行：已随订单提交的参考图属于订单，不再走匿名通道重签。
   * 一次最多 5 条（与下单 references maxItems 同源），重复路径去重。
   * 限流 30 次/10 分钟：正常用户每次草稿恢复只调一次；被刷也签不出别人的图，且 5 分钟即过期。
   */
  fastify.post('/api/upload/reference/sign', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!rateLimit(`sign-ref:${request.ip}`, 30, 10 * 60_000)) {
      return reply.code(429).send({ error: '请求过于频繁，请稍后再试' })
    }

    const anonToken = request.headers['x-anon-token']
    const anonId = typeof anonToken === 'string' ? trackingService.resolveAnonToken(anonToken) : null
    if (anonId == null) {
      return reply.code(400).send({ code: 'INVALID_ANON_TOKEN', error: '缺少有效匿名凭证（x-anon-token）' })
    }

    const filePaths = (request.body as { filePaths?: unknown } | null)?.filePaths
    if (!Array.isArray(filePaths) || filePaths.length === 0 || filePaths.length > MAX_REFERENCE_COUNT) {
      return reply.code(400).send({
        code: 'INVALID_FILE_PATHS',
        error: `filePaths 需为 1~${MAX_REFERENCE_COUNT} 条的数组`
      })
    }

    // 只返回签得出来的条目：调用方按「缺席 = 已失效」处理（前端据此摘掉死条目，避免提交时才报错）
    const items: Array<{ filePath: string; url: string }> = []
    const seen = new Set<string>()
    for (const raw of filePaths) {
      if (typeof raw !== 'string' || seen.has(raw)) continue
      seen.add(raw)
      const absPath = resolveReferencePath(UPLOAD_DIR, raw)
      if (!absPath) continue
      const row = db.prepare('SELECT anon_id, order_id FROM reference_uploads WHERE file_path = ?')
        .get(raw) as { anon_id: number; order_id: number | null } | undefined
      if (!row || row.anon_id !== anonId || row.order_id !== null) continue
      if (!existsSync(absPath) || !statSync(absPath).isFile()) continue
      items.push({ filePath: raw, url: signedUrl(raw) })
    }
    return { items }
  })

  /**
   * POST /api/upload/deliverable — 交付文件（需登录，允许更多格式）
   * P0-B: 加限流（30次/10分钟；2026-08-07 用户反馈画师多文件交付场景放宽）
   */
  fastify.post('/api/upload/deliverable', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    if (!rateLimit(`upload-deliver:${request.ip}`, 30, 10 * 60_000)) {
      return reply.code(429).send({ error: '上传过于频繁，请稍后再试' })
    }

    // P2-A: 交付文件限额 50MB，覆盖全局 10MB
    const data = await request.file({ limits: { fileSize: DELIVER_MAX_SIZE } })
    if (!data) return reply.code(400).send({ error: '未收到文件' })

    // MIME 黑名单校验（拒绝 SVG/HTML 等可执行脚本类型）
    if (DELIVER_BLOCKED_MIME.includes(data.mimetype)) {
      return reply.code(400).send({ error: '不支持此文件格式（SVG/HTML 不允许上传）' })
    }

    try {
      const result = await saveDeliverable(data, join('deliverables', String(request.artist.id)), UPLOAD_DIR)
      if (!result) return reply.code(400).send({ error: '文件大小超过限制' })

      // 260830 审计 H-4：上传时 deliverables 账本行尚未创建（交付时才建），无法带载荷签发；
      // 交付目录裸签名在访问层会被 403，故不再下发误导性直链（前端消费的是 filePath，
      // 交付后预览/下载分别走预览载荷与 download-start 链路）。字段保留空串兼容响应形状。
      return {
        filePath: result.filePath,
        url: '',
        originalName: data.filename,
        mimeType: data.mimetype,
        size: result.size
      }
    } catch (err) {
      if (err instanceof AppError) return reply.code(err.statusCode).send({ code: err.code, error: err.message })
      throw err
    }
  })

  /**
   * POST /api/upload/preview — 过程稿（v81，需登录）
   * 照 note-image 的形状：图片白名单（JPG/PNG/WebP/GIF，10MB）+ 签名 URL；
   * 目录用 previews/{artistId}/——过程稿此时还没挂到订单（先传图再登记，同备注附图），
   * 故按画师分目录而非按订单。挂单走 POST /api/artist/orders/:id/previews。
   * A1（v82）：写盘前加磁盘水位（507）+ per-artist 未绑定字节配额（429），落盘后写台账；
   * 未绑定台账行的 TTL 清理在 app.ts gcDatabaseTtl。
   */
  fastify.post('/api/upload/preview', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    if (!rateLimit(`upload-preview:${request.ip}`, 20, 10 * 60_000)) {
      return reply.code(429).send({ error: '上传过于频繁，请稍后再试' })
    }

    // 闸①：磁盘水位（探针故障不阻断，同参考图口径）
    const headroom = await getDiskHeadroom(UPLOAD_DIR)
    if (headroom.probeError) {
      request.log.warn(`过程稿上传前磁盘水位探针不可用（不阻断）: ${headroom.probeError}`)
    }
    if (!headroom.ok) {
      return rejectDisk(reply, headroom.freeMb, headroom.minFreeMb)
    }

    // 闸②：未挂单累计字节配额（预留本请求最坏 10MB，写盘前拒，不产生半文件）
    const maxBytes = previewUnboundMaxBytes()
    if (maxBytes > 0) {
      const used = unboundPreviewByArtist(request.artist.id)
      if (used.bytes + MAX_FILE_SIZE > maxBytes) {
        return rejectPreviewQuota(reply, used.bytes, maxBytes, used.count)
      }
    }

    const data = await request.file()
    if (!data) return reply.code(400).send({ error: '未收到文件' })

    if (safeExt(data.filename, ALLOWED_EXTENSIONS) === null || !ALLOWED_MIME_TYPES.includes(data.mimetype)) {
      return reply.code(400).send({ error: '仅支持 JPG / PNG / WebP / GIF 格式的图片' })
    }

    try {
      const result = await saveUpload(data, join('previews', String(request.artist.id)), UPLOAD_DIR)
      if (!result) return reply.code(400).send({ error: '文件大小超过10MB限制' })

      // 落盘成功后登记真实字节数，供配额 SUM 与 TTL 使用（file_path 唯一，随机名不会撞）
      db.prepare('INSERT INTO preview_uploads (artist_id, file_path, file_size, ip) VALUES (?, ?, ?, ?)')
        .run(request.artist.id, result.filePath, result.size, request.ip)

      return {
        filePath: result.filePath,
        url: signedUrl(result.filePath),
        originalName: data.filename,
        mimeType: data.mimetype,
        size: result.size
      }
    } catch (err) {
      if (err instanceof AppError) return reply.code(err.statusCode).send({ code: err.code, error: err.message })
      throw err
    }
  })

  /**
   * POST /api/upload/note-image — 备注附图（R19，需登录）
   * 存入 notes/{artistId}/ 目录，签名 URL 返回
   * 白名单：图片格式（同 references，JPG/PNG/WebP/GIF，10MB）
   */
  fastify.post('/api/upload/note-image', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    if (!rateLimit(`upload-note:${request.ip}`, 20, 10 * 60_000)) {
      return reply.code(429).send({ error: '上传过于频繁，请稍后再试' })
    }

    const data = await request.file()
    if (!data) return reply.code(400).send({ error: '未收到文件' })

    if (safeExt(data.filename, ALLOWED_EXTENSIONS) === null || !ALLOWED_MIME_TYPES.includes(data.mimetype)) {
      return reply.code(400).send({ error: '仅支持 JPG / PNG / WebP / GIF 格式的图片' })
    }

    try {
      // R19: 用 artistId 分目录（上传时备注尚未创建，无 orderId 可用）
      const result = await saveUpload(data, join('notes', String(request.artist.id)), UPLOAD_DIR)
      if (!result) return reply.code(400).send({ error: '文件大小超过10MB限制' })

      return {
        filePath: result.filePath,
        url: signedUrl(result.filePath),
        originalName: data.filename,
        mimeType: data.mimetype,
        size: result.size
      }
    } catch (err) {
      if (err instanceof AppError) return reply.code(err.statusCode).send({ code: err.code, error: err.message })
      throw err
    }
  })

  /**
   * POST /api/upload/cleanup — 清理本弹窗未提交的上传图（F0200，需登录）
   *
   * 背景：SizeEditDialog 新建尺寸时 /api/upload/image 立即落盘，用户取消弹窗或 PUT 失败回滚后，
   * images/{artistId}/ 下的文件成为孤儿（此前全仓零删除端点）。前端只把「本弹窗 staged 未提交」
   * 的路径发来这里对账删除；服务端不主动扫盘（历史存量孤儿走运维脚本，不进本批）。
   *
   * 安全口径（路径校验复用 resolveReferencePath / refresh-signatures 同款纵深防御）：
   * ① 含 .. 一律 400 拒绝（fail-closed：删除是破坏性操作，坏路径不静默跳过、整单拒）；
   * ①' F1（尾巴批 cleanup 复核）：非字符串条目同样整单 400 INVALID_FILE_PATHS——
   *    不与坏路径区别对待（静默跳过会让调用方按 200 对账时误以为该条已被清理）；
   * ② 只允许 images/${request.artist.id}/ 前缀——与 /api/upload/image 的落盘目录严格对应，
   *    跨画师路径直接拒，其他目录（references/deliverables/notes/previews）不在清理范围；
   * ③ resolve 后必须仍在 uploads 根内（P0-B 同 saveUpload）。
   * ④ SEC-1：删前一次 `IN (...)` 批量查「是否仍被作品集/画风/头像/尺寸示例引用」
   *    （见 findReferencedImagePaths 的列表与排除项），命中即**整单 409 UPLOAD_IN_USE**——
   *    破坏性操作 fail-closed，与路径校验同哲学；detail 只回相对路径（沿用 UPLOAD_CLEANUP_FAILED
   *    「不回服务端绝对路径」的既有口径）。同批未被引用的文件也不删，磁盘状态在 409 时不变。
   *    查库键是 `relative(root, absPath)` 规范化后的相对路径（POSIX 分隔符），不是请求原串——
   *    `images/1//x.png` 与 `images/1/./x.png` resolve 到同一文件但字面不等，用原串查会漏判引用
   *    （MEDIUM-1）；规范化键同时用于去重。
   * 幂等：文件不存在按成功返回（前端重复清理/并发误判不再报错）；只 unlink 精确路径，不递归。
   *    XVB-3：ENOENT 单列 `missing`、不再混进 `deleted`——混在一起时调用方无法区分
   *    「真删了」与「本就不存在」。
   * 限流 30 次/10min per-artist（正常一次取消只调一次）。
   */
  fastify.post('/api/upload/cleanup', { preHandler: requireAuth }, async (request: FastifyRequest, reply: FastifyReply) => {
    if (!rateLimit(`upload-cleanup:${request.artist.id}`, 30, 10 * 60_000)) {
      return reply.code(429).send({ error: '清理请求过于频繁，请稍后再试' })
    }

    const filePaths = (request.body as { filePaths?: unknown } | null)?.filePaths
    if (!Array.isArray(filePaths) || filePaths.length === 0 || filePaths.length > CLEANUP_MAX_ITEMS) {
      return reply.code(400).send({
        code: 'INVALID_FILE_PATHS',
        error: `filePaths 需为 1~${CLEANUP_MAX_ITEMS} 条的数组`
      })
    }

    const allowedPrefix = `images/${request.artist.id}/`
    const root = resolve(UPLOAD_DIR)
    // 两段式：先全量校验、后执行。逐条边验边删会在撞上坏路径前已删掉同批合法文件，
    // 破坏性操作必须 fail-closed 整单拒绝，不做部分执行（CROSSEND-PLAN §3「拒 .. / 跨画师」语义）。
    const valid: Array<{ raw: string; rel: string; absPath: string }> = []
    const seen = new Set<string>()
    for (const raw of filePaths) {
      // F1（尾巴批 cleanup 复核）：非字符串条目改整单 400——与「坏路径 fail-closed 整单拒」同一哲学，
      // 静默跳过会让调用方按 200 对账时误以为该条已被清理
      if (typeof raw !== 'string') {
        return reply.code(400).send({ code: 'INVALID_FILE_PATHS', error: 'filePaths 数组内含非字符串条目' })
      }
      if (raw.length > CLEANUP_PATH_MAX_LEN) {
        return reply.code(400).send({ code: 'INVALID_FILE_PATHS', error: `路径超长（>${CLEANUP_PATH_MAX_LEN} 字符）` })
      }
      if (raw.includes('..') || !raw.startsWith(allowedPrefix)) {
        // F0200：破坏性操作 fail-closed——含穿越段或越出本人目录前缀，整单拒绝并给码
        return reply.code(400).send({
          code: 'ILLEGAL_CLEANUP_PATH',
          error: '路径不合法：仅允许清理你本人上传的未引用图片'
        })
      }
      // P0-B 同款纵深防御：resolve 后必须在 uploads 根子树内（前缀 + .. 双检后的第三道闸）
      const absPath = resolve(root, raw)
      if (!absPath.startsWith(root + sep)) {
        return reply.code(400).send({ code: 'ILLEGAL_CLEANUP_PATH', error: '路径不合法：仅允许清理你本人上传的未引用图片' })
      }
      // MEDIUM-1：查库键必须是**规范化相对路径**。`images/1//x.png` / `images/1/./x.png` 同样
      // 过得了前缀与 `..` 校验、resolve 到同一文件，但与 DB 里的规范写法（`images/1/x.png`）
      // 字面不等——用请求原串去 `IN (...)` 查会漏判引用，把在用作品图真删掉（评审实测：双斜杠
      // 路径 200）。统一转 POSIX 分隔符，既作查库键也作去重键（同一文件的多种写法只处理一次，
      // 否则第二次 unlink 必 ENOENT，把噪声混进 missing）。
      const rel = relative(root, absPath).split(sep).join('/')
      if (seen.has(rel)) continue
      seen.add(rel)
      valid.push({ raw, rel, absPath })
    }
    // SEC-1：删前一次性判引用。放在「路径全量校验通过之后、任何 unlink 之前」——
    // 命中时整单拒绝，同批里未被引用的文件也保持原样（调用方看到 409 即磁盘未变）。
    const referenced = findReferencedImagePaths(valid.map(v => v.rel))
    if (referenced.length > 0) {
      request.log.warn(`F0200 cleanup 拒绝：${referenced.length} 条仍被作品集/画风/头像/尺寸示例引用`)
      return reply.code(409).send({
        code: 'UPLOAD_IN_USE',
        error: '这些图片仍被作品集/画风/头像/尺寸示例引用，删除会造成裂图；请先解除引用',
        detail: { referenced }
      })
    }

    const deleted: string[] = []
    const missing: string[] = []
    const failed: Array<{ filePath: string; error: string }> = []
    for (const { raw, absPath } of valid) {
      try {
        unlinkSync(absPath)
        deleted.push(raw)
      } catch (err) {
        // XVB-3：ENOENT（重复清理/并发）单列 missing——幂等仍是 200，但不再伪装成已删
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          missing.push(raw)
        } else {
          failed.push({ filePath: raw, error: (err as NodeJS.ErrnoException).code || 'UNKNOWN' })
        }
      }
    }
    if (failed.length > 0) {
      // 部分删除已生效不可回滚：结构化返回已删/缺失/失败清单（只带相对路径与 errno，不带服务端绝对路径）
      request.log.warn(`F0200 cleanup 部分失败: deleted=${deleted.length} missing=${missing.length} failed=${failed.length}`)
      return reply.code(500).send({
        code: 'UPLOAD_CLEANUP_FAILED',
        error: '部分图片清理失败，可稍后重试',
        detail: { deleted, missing, failed }
      })
    }
    return { deleted, missing }
  })
}