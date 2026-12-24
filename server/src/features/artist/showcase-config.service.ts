import db from '../../db/connection.js'
import { AppError, E } from '../../shared/errors.js'
import type { Artist } from '../../types/entities.js'

// ============================================
// 画师门面草稿 / 发布双态隔离服务（REQ-045 Wave 5，v91）
//
// 隔离口径：
// - 草稿写入 artists.showcase_draft，绝不改动 showcase_published / template_id / palette_id / accent_color；
// - 公开端点 GET /api/artists/:subdomain 只读 showcase_published（永不回传 showcase_draft）；
// - 发布原子性将草稿覆盖至 showcase_published，并按草稿中合法的 templateId/paletteId/accentColor 同步主列，随后清空草稿。
// ============================================

export const SHOWCASE_CONFIG_VERSION = 1
export const SHOWCASE_SKELETONS = ['gallery', 'brand', 'shop'] as const
export const SHOWCASE_BLOCK_TYPES = ['intro', 'gallery', 'pricing', 'contact', 'guestbook'] as const
const ALLOWED_TEMPLATES = new Set(['atelier', 'classic', 'gallery', 'folio'])
const ALLOWED_PALETTES = new Set(['paper', 'ink', 'dusk', 'moss'])
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/
const MAX_BLOCKS = 24

export type ShowcaseSkeletonId = (typeof SHOWCASE_SKELETONS)[number]
export type ShowcaseBlockType = (typeof SHOWCASE_BLOCK_TYPES)[number]

export interface ShowcaseBlockConfig {
  id: string
  type: ShowcaseBlockType
  span: 'half' | 'full'
  hidden: boolean
}

export interface ShowcaseConfig {
  v: number
  skeleton: ShowcaseSkeletonId
  blocks: ShowcaseBlockConfig[]
  templateId?: string
  paletteId?: string
  accentColor?: string | null
  updatedAt?: string
}

export interface ArtistShowcaseState {
  published: ShowcaseConfig | null
  draft: ShowcaseConfig | null
  hasDraft: boolean
}

const SKELETON_SET: ReadonlySet<string> = new Set(SHOWCASE_SKELETONS)
const BLOCK_TYPE_SET: ReadonlySet<string> = new Set(SHOWCASE_BLOCK_TYPES)

export function defaultShowcaseBlocks(): ShowcaseBlockConfig[] {
  return SHOWCASE_BLOCK_TYPES.map((type, idx) => ({
    id: `be-block-default-${idx + 1}`,
    type,
    span: idx === 0 ? 'full' : 'half',
    hidden: false
  }))
}

export function normalizeShowcaseConfig(raw: unknown): ShowcaseConfig {
  const fallback: ShowcaseConfig = {
    v: SHOWCASE_CONFIG_VERSION,
    skeleton: 'gallery',
    blocks: defaultShowcaseBlocks()
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback
  const obj = raw as Record<string, unknown>

  const skeleton: ShowcaseSkeletonId =
    typeof obj.skeleton === 'string' && SKELETON_SET.has(obj.skeleton)
      ? (obj.skeleton as ShowcaseSkeletonId)
      : 'gallery'

  let blocks = fallback.blocks
  if (Array.isArray(obj.blocks)) {
    const cleaned: ShowcaseBlockConfig[] = []
    const seenIds = new Set<string>()
    for (let i = 0; i < obj.blocks.length && cleaned.length < MAX_BLOCKS; i++) {
      const item = obj.blocks[i]
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const b = item as Record<string, unknown>
      if (typeof b.type !== 'string' || !BLOCK_TYPE_SET.has(b.type)) continue
      const rawId = typeof b.id === 'string' && b.id.trim().length > 0 && b.id.length <= 64
        ? b.id.trim()
        : `block-${i + 1}`
      const id = seenIds.has(rawId) ? `${rawId}-${i + 1}` : rawId
      seenIds.add(id)
      cleaned.push({
        id,
        type: b.type as ShowcaseBlockType,
        span: b.span === 'half' ? 'half' : 'full',
        hidden: Boolean(b.hidden)
      })
    }
    blocks = cleaned
  }

  const out: ShowcaseConfig = { v: SHOWCASE_CONFIG_VERSION, skeleton, blocks }
  if (typeof obj.templateId === 'string' && ALLOWED_TEMPLATES.has(obj.templateId)) {
    out.templateId = obj.templateId
  }
  if (typeof obj.paletteId === 'string' && ALLOWED_PALETTES.has(obj.paletteId)) {
    out.paletteId = obj.paletteId
  }
  if (obj.accentColor === null) {
    out.accentColor = null
  } else if (typeof obj.accentColor === 'string' && HEX_COLOR_RE.test(obj.accentColor)) {
    out.accentColor = obj.accentColor
  }
  if (typeof obj.updatedAt === 'string' && obj.updatedAt.length <= 40) {
    out.updatedAt = obj.updatedAt
  }
  return out
}

function parseStoredShowcase(raw: string | null | undefined): ShowcaseConfig | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    return normalizeShowcaseConfig(parsed)
  } catch {
    return null
  }
}

/** 公开端点只读已发布配置，绝不接触 showcase_draft */
export function getPublishedShowcase(artist: Pick<Artist, 'showcase_published'>): ShowcaseConfig | null {
  return parseStoredShowcase(artist.showcase_published)
}

export function getShowcaseState(artistId: number): ArtistShowcaseState {
  const row = db.prepare(
    'SELECT showcase_published, showcase_draft FROM artists WHERE id = ?'
  ).get(artistId) as { showcase_published: string | null; showcase_draft: string | null } | undefined
  if (!row) throw new AppError(E.ARTIST_NOT_FOUND, 404)
  const published = parseStoredShowcase(row.showcase_published)
  const draft = parseStoredShowcase(row.showcase_draft)
  return { published, draft, hasDraft: draft !== null }
}

/** 保存草稿：只写 showcase_draft，不触碰线上发布列与 template/palette/accent */
export function saveShowcaseDraft(artistId: number, rawInput: unknown): ArtistShowcaseState {
  const normalized = normalizeShowcaseConfig(rawInput)
  normalized.updatedAt = new Date().toISOString()
  db.prepare('UPDATE artists SET showcase_draft = ? WHERE id = ?')
    .run(JSON.stringify(normalized), artistId)
  return getShowcaseState(artistId)
}

/**
 * 发布草稿到线上（原子事务）：
 * - 若入参提供 config，则先归一化并以该份作为发布源；否则消费当前已存草稿。
 * - 将发布源写入 showcase_published、清空 showcase_draft，并把其中合法的 templateId/paletteId/accentColor 同步回主列。
 */
export function publishShowcaseDraft(artistId: number, inlineConfig?: unknown): ArtistShowcaseState {
  const tx = db.transaction(() => {
    const current = getShowcaseState(artistId)
    const source = inlineConfig !== undefined
      ? normalizeShowcaseConfig(inlineConfig)
      : current.draft ?? current.published
    if (!source) {
      throw new AppError(E.VALIDATION, 400, { hint: '当前没有可发布的门面草稿' })
    }
    const published: ShowcaseConfig = {
      ...source,
      updatedAt: new Date().toISOString()
    }
    const sets: string[] = ['showcase_published = ?', 'showcase_draft = NULL']
    const values: unknown[] = [JSON.stringify(published)]
    if (published.templateId && ALLOWED_TEMPLATES.has(published.templateId)) {
      sets.push('template_id = ?')
      values.push(published.templateId)
    }
    if (published.paletteId && ALLOWED_PALETTES.has(published.paletteId)) {
      sets.push('palette_id = ?')
      values.push(published.paletteId)
    }
    if (published.accentColor !== undefined) {
      sets.push('accent_color = ?')
      values.push(published.accentColor)
    }
    values.push(artistId)
    db.prepare(`UPDATE artists SET ${sets.join(', ')} WHERE id = ?`).run(...values)
  })
  tx()
  return getShowcaseState(artistId)
}

/** 放弃未发布草稿，保持线上已发布态不受影响 */
export function discardShowcaseDraft(artistId: number): ArtistShowcaseState {
  db.prepare('UPDATE artists SET showcase_draft = NULL WHERE id = ?').run(artistId)
  return getShowcaseState(artistId)
}
