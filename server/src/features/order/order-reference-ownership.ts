import db from '../../db/connection.js'
import { AppError, E } from '../../shared/errors.js'

/** Claim a fresh upload inside the same transaction that attaches it. */
export function bindReferenceUpload(filePath: string, orderId: number, anonId: number | null): void {
  if (anonId == null || db.prepare(`
    UPDATE reference_uploads SET order_id = ?
    WHERE file_path = ? AND anon_id = ? AND order_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM order_references WHERE file_path = ?)
  `).run(orderId, filePath, anonId, filePath).changes !== 1) {
    throw new AppError(E.ILLEGAL_PATH)
  }
}

/** Reuse a reference from the artist's own order, or claim a fresh upload. */
export function authorizeArtistReference(filePath: string, orderId: number, artistId: number, anonId: number | null): void {
  // The original binding can veto reuse across accounts, even if its order
  // no longer has a reference row. Only an actual reference grants reuse.
  const owners = db.prepare(`
    SELECT o.artist_id FROM order_references r JOIN orders o ON o.id = r.order_id
    WHERE r.file_path = ?
    UNION
    SELECT o.artist_id FROM reference_uploads u JOIN orders o ON o.id = u.order_id
    WHERE u.file_path = ? AND o.artist_id <> ?
  `).all(filePath, filePath, artistId) as Array<{ artist_id: number }>
  if (owners.some(owner => owner.artist_id !== artistId)) throw new AppError(E.ILLEGAL_PATH)
  if (owners.length === 0) bindReferenceUpload(filePath, orderId, anonId)
}
