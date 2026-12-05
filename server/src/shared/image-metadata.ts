import { renameSync, unlinkSync } from 'fs'
// A1（P0 像素炸弹）：sharp 调用统一走 safeSharp（限像素 + 损坏即报错），禁止本文件直连 sharp
import { safeSharp } from './sharp-safe.js'

// ============================================
// 公开图片元数据剥离（合规整改 legal-audit-20261128 · 裁决书 §4.5）
//
// 作用域契约：**只**用于写进 images/{artistId} 的公开副本——
//   · /api/upload/image（画师上传作品图/头像，落盘即公开前缀）；
//   · order-gallery.publishArtwork（交付物「发布为作品」时复制进公开区的那一份副本）。
// 不用于 references/（客户原图，签名私有 + 归属登记，重编码会改客户提交物）、
// 不用于 deliverables/（成品交付物，重编码等于篡改客户实际下载到的东西）、
// 不用于 previews//notes/（仅登录画师/持令牌客户可见，非公开目录）。
//
// 为什么必须剥：images/ 由 app.ts 静态路由当公开资源（无鉴权、inline、Cache-Control public），
// 是站内唯一「任何人可直取原图」的出口，手机照片的 GPS/设备序列号会随原图外泄。
//
// 做法：sharp 重编码。`.rotate()`（无参）= 按 EXIF Orientation 转正并去掉该标签，
// 否则剥掉 EXIF 后竖拍照片会横躺；`.keepIccProfile()` 只留色彩配置——默认会连 ICC 一起丢，
// 宽色域作品（Display P3）会掉色。JPEG/WebP 显式 q=92（默认 80 对作品集压缩痕迹太重）。
//
// 幂等与降级：
// - 仅当 metadata 里确有 exif/iptc/xmp 才重编码，干净图零改动（不做无谓的有损重压）；
// - **GIF 跳过**：sharp 重编码会毁动画帧（裁决书 §五 风险 6，已接受）；
// - **多帧 PNG/WebP 一并跳过**：同一技术原因（不传 animated:true 时 sharp 只取首帧），
//   静默把动图压成单帧比留元数据更糟；
// - 失败保留原图 + 由调用方记日志（宁可漏剥一张，不能丢画师的作品）；
// - 写入临时文件再 rename 原子替换，任何中途失败原图都还在。
// ============================================

/**
 * 剥离公开图片的 EXIF/IPTC/XMP（GIF 与多帧动图跳过）
 *
 * @param absPath 绝对路径（必须在 uploads 子树内，由调用方保证）
 * @param ext 小写扩展名（含点，如 '.jpg'）
 * @param onWarn 失败回调（调用方接自己的日志；不传则静默保留原图）
 * @returns 是否真的重编码过（false = 无元数据/跳过/失败保留原图）
 */
export async function stripPublicImageMetadata(
  absPath: string,
  ext: string,
  onWarn?: (err: unknown) => void
): Promise<boolean> {
  if (ext === '.gif') return false
  let tmpPath = ''
  try {
    // 先只读文件头：口径与重编码同源（safeSharp），声明尺寸超预算时这里就抛错，
    // 由下方 catch 保留原图——不做「按声明尺寸铺像素」的无谓尝试
    const meta = await safeSharp(absPath).metadata()
    if (!meta.exif && !meta.iptc && !meta.xmp) return false
    // pages > 1：动图（APNG / 动画 WebP）——同 GIF 理由跳过
    if (meta.pages != null && meta.pages > 1) return false
    // 输出文件必须保留扩展名：sharp 按输出路径扩展名选编码器
    tmpPath = absPath.replace(/(\.[^./\\]+)$/, '.strip$1')
    if (tmpPath === absPath) tmpPath = `${absPath}.strip${ext}`
    // 重编码同样走 safeSharp：metadata 与解码两次打开必须是同一个像素上限，
    // 否则头信息一关过、解码一关漏，炸弹照样能在 toFile 里铺像素
    const pipeline = safeSharp(absPath).rotate().keepIccProfile()
    if (ext === '.jpg' || ext === '.jpeg') pipeline.jpeg({ quality: 92 })
    else if (ext === '.webp') pipeline.webp({ quality: 92 })
    await pipeline.toFile(tmpPath)
    renameSync(tmpPath, absPath)
    return true
  } catch (err) {
    if (tmpPath) {
      try { unlinkSync(tmpPath) } catch { /* 临时文件可能未创建 */ }
    }
    if (onWarn) onWarn(err)
    return false
  }
}

/**
 * 「发布为作品」复制进公开目录后的剥离收口：日志内聚在此，调用方一行即可。
 * 失败保留原图（宁可漏剥一张，不能丢作品）。
 */
export async function stripPublishedCopy(absPath: string, ext: string, label: string): Promise<void> {
  await stripPublicImageMetadata(absPath, ext, err => {
    console.warn(`[publishArtwork] 公开作品元数据剥离失败，保留原图：${label}`, err)
  })
}
