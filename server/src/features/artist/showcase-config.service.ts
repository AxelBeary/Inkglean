import { createHash, randomBytes } from 'node:crypto'
import db from '../../db/connection.js'
import { AppError, E } from '../../shared/errors.js'
import { ALLOWED_ACCENT_COLORS } from './artist-account.service.js'
import type { Artist } from '../../types/entities.js'

// ============================================
// 画师门面草稿 / 发布双态隔离与历史快照服务（REQ-045 Wave 5/6，v91/v92）
//
// 隔离口径：
// - 草稿写入 artists.showcase_draft，绝不改动 showcase_published / template_id / palette_id / accent_color；
// - 公开端点 GET /api/artists/:subdomain 只读 showcase_published（永不回传 showcase_draft 或 showcase_history）；
// - 发布原子性归档旧发布快照至 showcase_history（上限 10 条），将新配置覆盖至 showcase_published 并同步主列、清空草稿；
// - 恢复历史快照仅写入 showcase_draft，绝不直接覆写已发布态（T18）。
// ============================================

export const SHOWCASE_CONFIG_VERSION = 1
export const SHOWCASE_SKELETONS = ['gallery', 'brand', 'shop'] as const
export const SHOWCASE_BLOCK_TYPES = ['intro', 'gallery', 'pricing', 'contact', 'guestbook'] as const
export const MAX_SHOWCASE_HISTORY = 10
const ALLOWED_TEMPLATES = new Set(['atelier', 'classic', 'gallery', 'folio'])
const ALLOWED_PALETTES = new Set(['paper', 'ink', 'dusk', 'moss'])
const ALLOWED_ACCENT_SET: ReadonlySet<string> = new Set(ALLOWED_ACCENT_COLORS)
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

export interface ShowcaseHistoryEntry {
  id: string
  publishedAt: string
  config: ShowcaseConfig
}

export interface ArtistShowcaseState {
  published: ShowcaseConfig | null
  draft: ShowcaseConfig | null
  hasDraft: boolean
  history: ShowcaseHistoryEntry[]
  revision: string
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
      let id = rawId
      let suffixIndex = 1
      while (seenIds.has(id)) {
        const suffix = `-${suffixIndex++}`
        id = `${rawId.slice(0, 64 - suffix.length)}${suffix}`
      }
      seenIds.add(id)
      cleaned.push({
        id,
        type: b.type as ShowcaseBlockType,
        span: b.span === 'half' ? 'half' : 'full',
        hidden: Boolean(b.hidden)
      })
    }
    // 显式传空数组 blocks: [] 允许清空；若传入非空数组但全部元素非法，则回落默认积木而非抹白主页
    if (obj.blocks.length === 0 || cleaned.length > 0) {
      blocks = cleaned
    }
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
  } else if (typeof obj.accentColor === 'string') {
    const normalizedAccent = obj.accentColor.trim().toLowerCase()
    if (ALLOWED_ACCENT_SET.has(normalizedAccent)) {
      out.accentColor = normalizedAccent
    }
  }
  if (typeof obj.updatedAt === 'string' && obj.updatedAt.length <= 40) {
    out.updatedAt = obj.updatedAt
  }
  return out
}

const LEGACY_TEMPLATE_MAP: Record<string, string> = {
  default: 'classic',
  'dark-gallery': 'gallery',
  'single-page': 'folio'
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

function parseStoredHistory(raw: string | null | undefined): ShowcaseHistoryEntry[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const out: ShowcaseHistoryEntry[] = []
    const seen = new Set<string>()
    for (let i = 0; i < parsed.length && out.length < MAX_SHOWCASE_HISTORY; i++) {
      const item = parsed[i]
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue
      const obj = item as Record<string, unknown>
      if (typeof obj.id !== 'string' || !obj.id.trim() || obj.id.length > 64) continue
      const id = obj.id.trim()
      if (seen.has(id)) continue
      if (!obj.config || typeof obj.config !== 'object' || Array.isArray(obj.config)) continue
      const publishedAt = typeof obj.publishedAt === 'string' && obj.publishedAt.length <= 40
        ? obj.publishedAt
        : ''
      seen.add(id)
      out.push({ id, publishedAt, config: normalizeShowcaseConfig(obj.config) })
    }
    return out
  } catch {
    return []
  }
}

/** 公开端点只读已发布配置，绝不接触 showcase_draft 与 showcase_history */
type ShowcaseRow = Pick<Artist, 'showcase_published' | 'showcase_draft' | 'showcase_history' | 'template_id' | 'palette_id' | 'accent_color'>

export function getPublishedShowcase(artist: Omit<ShowcaseRow, 'showcase_draft' | 'showcase_history'>): ShowcaseConfig | null {
  const published = parseStoredShowcase(artist.showcase_published)
  if (!published) return null
  // 原有资料编辑入口仍写主列，读取已发布态时以同一组主列为准；
  // 先映射全部历史模板 ID（default→classic / dark-gallery→gallery / single-page→folio）再做白名单校验
  const mappedTemplate = artist.template_id ? (LEGACY_TEMPLATE_MAP[artist.template_id] ?? artist.template_id) : 'classic'
  const resolvedTemplate = ALLOWED_TEMPLATES.has(mappedTemplate) ? mappedTemplate : 'classic'
  return {
    ...published,
    templateId: resolvedTemplate,
    paletteId: artist.palette_id || 'paper',
    accentColor: artist.accent_color ? artist.accent_color.trim().toLowerCase() : null
  }
}

export function getShowcaseState(artistId: number): ArtistShowcaseState {
  const row = db.prepare(
    'SELECT showcase_published, showcase_draft, showcase_history, template_id, palette_id, accent_color FROM artists WHERE id = ?'
  ).get(artistId) as ShowcaseRow | undefined
  if (!row) throw new AppError(E.ARTIST_NOT_FOUND, 404)
  const published = getPublishedShowcase(row)
  const draft = parseStoredShowcase(row.showcase_draft)
  const history = parseStoredHistory(row.showcase_history)
  const revision = createHash('sha256').update(JSON.stringify(row)).digest('hex')
  return { published, draft, hasDraft: draft !== null, history, revision }
}

/** 同步写事务内校验版本，避免多端编辑或旧资料页更新后被过期快照覆盖。 */
function mutateShowcase(
  artistId: number,
  expectedRevision: string | undefined,
  mutate: (state: ArtistShowcaseState) => void
): ArtistShowcaseState {
  return db.transaction(() => {
    const current = getShowcaseState(artistId)
    if (expectedRevision !== undefined && expectedRevision !== current.revision
      && expectedRevision !== `"${current.revision}"`) {
      throw new AppError('SHOWCASE_CONFLICT', 409)
    }
    mutate(current)
    return getShowcaseState(artistId)
  }).immediate()
}

/** 保存草稿只写私密列，不触碰线上外观和已发布配置。 */
export function saveShowcaseDraft(artistId: number, rawInput: unknown, expectedRevision?: string): ArtistShowcaseState {
  return mutateShowcase(artistId, expectedRevision, () => {
    const normalized = normalizeShowcaseConfig(rawInput)
    normalized.updatedAt = new Date().toISOString()
    db.prepare('UPDATE artists SET showcase_draft = ? WHERE id = ?')
      .run(JSON.stringify(normalized), artistId)
  })
}

/** 原子发布指定配置或已存草稿：先归档旧发布快照，再同步线上外观主列并清空草稿。 */
export function publishShowcaseDraft(artistId: number, inlineConfig?: unknown, expectedRevision?: string): ArtistShowcaseState {
  return mutateShowcase(artistId, expectedRevision, current => {
    const source = inlineConfig !== undefined
      ? normalizeShowcaseConfig(inlineConfig)
      : current.draft ?? current.published
    if (!source) {
      throw new AppError(E.VALIDATION, 400, { hint: '当前没有可发布的门面草稿' })
    }
    const nowIso = new Date().toISOString()
    const published: ShowcaseConfig = {
      ...source,
      updatedAt: nowIso
    }
    const sets: string[] = ['showcase_published = ?', 'showcase_draft = NULL']
    const values: unknown[] = [JSON.stringify(published)]
    if (current.published) {
      const archived: ShowcaseHistoryEntry = {
        id: `sh-${randomBytes(6).toString('hex')}`,
        publishedAt: current.published.updatedAt || nowIso,
        config: current.published
      }
      const nextHistory = [archived, ...current.history].slice(0, MAX_SHOWCASE_HISTORY)
      sets.push('showcase_history = ?')
      values.push(JSON.stringify(nextHistory))
    }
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
}

/** 放弃未发布草稿，保持线上已发布态不受影响。 */
export function discardShowcaseDraft(artistId: number, expectedRevision?: string): ArtistShowcaseState {
  return mutateShowcase(artistId, expectedRevision, () => {
    db.prepare('UPDATE artists SET showcase_draft = NULL WHERE id = ?').run(artistId)
  })
}

/** 将指定历史发布快照恢复为新草稿（绝不直接覆写线上已发布态，需画师审阅后主动发布）。 */
export function restoreShowcaseHistoryToDraft(
  artistId: number,
  historyId: string,
  expectedRevision?: string
): ArtistShowcaseState {
  return mutateShowcase(artistId, expectedRevision, current => {
    const entry = current.history.find(item => item.id === historyId)
    if (!entry) {
      throw new AppError('SHOWCASE_HISTORY_NOT_FOUND', 404, { hint: '未找到对应的历史版本' })
    }
    const draft: ShowcaseConfig = {
      ...normalizeShowcaseConfig(entry.config),
      updatedAt: new Date().toISOString()
    }
    db.prepare('UPDATE artists SET showcase_draft = ? WHERE id = ?')
      .run(JSON.stringify(draft), artistId)
  })
}
