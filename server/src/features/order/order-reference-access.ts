import db from '../../db/connection.js'
import { AppError, E } from '../../shared/errors.js'

/** 在目标订单的写事务内、插入关联之前校验来源；未绑定上传校验通过后立即绑定。 */
export function authorizeOrderReference(
  filePath: string,
  orderId: number,
  anonId: number | null | undefined,
  artistId: number,
  mode: 'self' | 'manual' | 'attachment'
): void {
  if (mode !== 'self') {
    // 复刻订单只复用客户参考图，避免把画师内部图库带入客户追踪页。
    const owned = db.prepare(`
      SELECT 1 FROM order_references r JOIN orders o ON o.id = r.order_id
      WHERE r.file_path = ? AND o.artist_id = ? AND (? = 'attachment' OR r.source = 'client')
      LIMIT 1
    `).get(filePath, artistId, mode)
    if (owned) return
  }

  if (anonId != null) {
    const bound = db.prepare(`
      UPDATE reference_uploads SET order_id = ?
      WHERE file_path = ? AND anon_id = ? AND order_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM order_references WHERE file_path = reference_uploads.file_path)
    `).run(orderId, filePath, anonId)
    if (bound.changes === 1) return
  }

  // 磁盘存在不代表归属；没有登记且没有可复用的订单关联时拒绝。
  throw new AppError(E.ILLEGAL_PATH, 400)
}
