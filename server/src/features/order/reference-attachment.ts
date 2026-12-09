import db from '../../db/connection.js'
import { AppError, E } from '../../shared/errors.js'

/** Must be called in the transaction that inserts the order reference. */
export function authorizeReferenceAttachment(
  orderId: number,
  filePath: string,
  anonId: number | null | undefined,
  reuseArtistId?: number
): void {
  if (reuseArtistId != null) {
    // The upload identifies the original order. A reference row alone may predate authorization.
    const owned = db.prepare(`
      SELECT 1 FROM reference_uploads u
      JOIN orders original ON original.id = u.order_id
      WHERE u.file_path = ? AND original.artist_id = ?
        AND EXISTS (
          SELECT 1 FROM order_references r JOIN orders o ON o.id = r.order_id
          WHERE r.file_path = u.file_path AND o.artist_id = original.artist_id
        )
    `).get(filePath, reuseArtistId)
    if (owned) return
  }

  if (anonId != null) {
    const bound = db.prepare(`
      UPDATE reference_uploads SET order_id = ?
      WHERE file_path = ? AND anon_id = ? AND order_id IS NULL
        AND EXISTS (
          SELECT 1 FROM anon_tokens a
          WHERE a.id = reference_uploads.anon_id AND a.created_at <= reference_uploads.created_at
        )
    `).run(orderId, filePath, anonId)
    if (bound.changes === 1) return
  }
  throw new AppError(E.ILLEGAL_PATH, 400)
}
