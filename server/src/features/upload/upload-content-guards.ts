import { closeSync, openSync, readSync, unlinkSync } from 'fs'
import { AppError, E } from '../../shared/errors.js'
// A1（P0 像素炸弹）：入口按文件头声明尺寸过一遍像素预算，超限不落盘
import { assertImagePixelBudget } from '../../shared/sharp-safe.js'

// ============================================
// 上传文件内容守卫（从 upload.routes.ts 拆出，wave-20261205b）
//
// 为什么单独成文件：upload.routes.ts 已贴近 800 行门禁，而这里判的是「文件里到底是什么」——
// 与路由/落库无关，拆开后 saveUpload 只剩「写完 → 过闸 → 记账」三步。
// 两道闸的先后不能换：先按魔数认格式（几字节，零成本），再用 sharp 读文件头判像素预算
//（毫秒级），都不铺像素；顺序反过来会让一张 SVG/HTML 也进 libvips 试错。
// ============================================

/** 真实图片格式（由文件头判定，不信 multipart 的 filename/mimetype） */
export type SniffedImageFormat = 'png' | 'jpeg' | 'gif' | 'webp'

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

/**
 * 图片魔数校验（d3 P2）：不信客户端 multipart 头，落库前核对真实文件头。
 *
 * A2（wave-20261205b）：返回值由 boolean 改成**真实格式**。为什么必须区分格式：
 * boolean 只能回答「它像图」，回答不了「它和扩展名是不是同一族」——把 PNG 内容命名成 .jpg
 * 传上来照样过闸，落盘后 images/{id}/xxx.jpg 实际是 PNG：静态路由按 .jpg 发 image/jpeg，
 * 浏览器按 JPEG 解 PNG 数据（裂图/嗅探差异），而按扩展名选编码器的重编码（image-metadata.ts
 * 的 sharp 输出按输出路径扩展名选编码器）也会拿错编码器。扩展名与内容同源才谈得上「格式一致」。
 */
export function sniffImageMagic(absPath: string): SniffedImageFormat | null {
  const head = readHead(absPath, 12)
  if (head.length < 8) return null
  if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4E && head[3] === 0x47 &&
      head[4] === 0x0D && head[5] === 0x0A && head[6] === 0x1A && head[7] === 0x0A) return 'png'
  if (head[0] === 0xFF && head[1] === 0xD8 && head[2] === 0xFF) return 'jpeg'
  const ascii = head.toString('latin1')
  if (ascii.startsWith('GIF87a') || ascii.startsWith('GIF89a')) return 'gif'
  if (ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP') return 'webp'
  return null
}

/**
 * 扩展名 → 它应该装着的真实格式（.jpg/.jpeg 同族，都装 JPEG 码流）。
 * 为什么单独一张表而不在 saveUpload 里写 if 链：允许上传的扩展名表（ALLOWED_EXTENSIONS）
 * 与格式族是两件事，未来加格式只改这里 + 魔数判定，一致性校验不用跟着改。
 */
export const EXT_IMAGE_FORMAT: Record<string, SniffedImageFormat> = {
  '.jpg': 'jpeg',
  '.jpeg': 'jpeg',
  '.png': 'png',
  '.webp': 'webp',
  '.gif': 'gif'
}

/** 交付文件内容黑名单（d3 P2）：扩展名/MIME 之外的兜底，拦 HTML/SVG/XML 可脚本内容 */
export function looksLikeScriptableHead(absPath: string): boolean {
  const head = readHead(absPath, 512).toString('utf8').replace(/^\uFEFF/, '').trimStart().toLowerCase()
  return head.startsWith('<!doctype html') || head.startsWith('<html') || head.startsWith('<svg') || head.startsWith('<?xml')
}

/** 拒绝前清掉已落盘的半文件（沿用上传路由既有 unlinkSync 兜底风格：清理失败不掩盖主错误） */
function dropFile(absPath: string): void {
  try { unlinkSync(absPath) } catch { /* 文件可能未创建/已被清理 */ }
}

/**
 * 图片上传的统一内容闸：格式与扩展名同族 + 声明像素不超预算，任一不过即清盘并抛
 * ILLEGAL_FILE_TYPE。
 *
 * 为什么像素预算必须在入口拦：落盘后的每次 sharp 读取都按**文件头声明尺寸**判定/铺像素
 *（剥 EXIF、读作品宽高、以后的缩略图），任何一处漏 catch 就是 1GB 容器 OOM Kill；
 * 而且剥 EXIF 失败会**静默保留原图**，EXIF/GPS 照旧公开——拒绝比「收下但处理不了」更诚实。
 * 顺带把「文件头/内容坏到 libvips 读不出」的图一并拒掉（safeSharp 的 failOn:'error' 口径）。
 */
export async function assertImageContent(absPath: string, ext: string): Promise<void> {
  const actualFormat = sniffImageMagic(absPath)
  if (!actualFormat || actualFormat !== EXT_IMAGE_FORMAT[ext]) {
    dropFile(absPath)
    throw new AppError(E.ILLEGAL_FILE_TYPE)
  }
  try {
    await assertImagePixelBudget(absPath)
  } catch {
    dropFile(absPath)
    throw new AppError(E.ILLEGAL_FILE_TYPE, 400, '图片像素过大或文件已损坏，请缩小尺寸后重新上传')
  }
}
