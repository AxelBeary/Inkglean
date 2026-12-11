import { copyFileSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'fs'
import { basename, extname, join } from 'path'
import { resolveUploadPath } from '../../shared/upload-path.js'
import { nanoid } from 'nanoid'
import { AppError, E } from '../../shared/errors.js'
import { ImagePixelLimitError, sanitizePublishedCopy } from '../../shared/image-metadata.js'

/**
 * 把交付图复制到私有暂存、剥离元数据，再原子移入 images/{artistId}/。
 * 失败时抛 AppError（像素超限/格式不支持/路径非法），由调用方统一回滚。
 */
export async function stagePublishedCopy(
  uploadDir: string,
  artistId: number,
  filePath: string,
  deliverableId: number
): Promise<{ destRel: string, destAbs: string }> {
  const srcAbs = resolveUploadPath(uploadDir, filePath)
  if (!srcAbs) throw new AppError(E.ILLEGAL_PATH)
  if (!existsSync(srcAbs)) throw new AppError(E.MISSING_FILE)
  const ext = extname(basename(filePath)).toLowerCase()
  const destRel = `images/${artistId}/${nanoid(12)}${ext}`
  const destAbs = resolveUploadPath(uploadDir, destRel)
  if (!destAbs) throw new AppError(E.ILLEGAL_PATH)

  // 暂存与公开目录位于同一上传卷；任何未处理的副本都不能进入 images/。
  const stagingDir = mkdtempSync(join(uploadDir, '.publish-'))
  try {
    const stagedAbs = join(stagingDir, `image${ext}`)
    copyFileSync(srcAbs, stagedAbs)
    try {
      await sanitizePublishedCopy(stagedAbs, ext)
    } catch (err) {
      console.warn(`[publishArtwork] 交付图元数据处理失败：deliverableId=${deliverableId}`, err)
      if (err instanceof ImagePixelLimitError) {
        throw new AppError(E.IMAGE_TOO_LARGE, 400, { deliverableId })
      }
      throw new AppError(E.ILLEGAL_FILE_TYPE, 400, { deliverableId })
    }
    // GC 会清理空目录；创建目录与移入文件之间不能让出事件循环。
    mkdirSync(join(uploadDir, 'images', String(artistId)), { recursive: true })
    renameSync(stagedAbs, destAbs)
    return { destRel, destAbs }
  } finally {
    try { rmSync(stagingDir, { recursive: true, force: true }) } catch (err) {
      console.warn('[publishArtwork] 无法清理私有暂存目录', err)
    }
  }
}
