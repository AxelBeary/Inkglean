import db from '../../db/connection.js'
import * as artistService from '../artist/artist.service.js'
import { isArtistHomeHidden } from '../artist/artist-visibility.service.js'
import { AppError, E } from '../../shared/errors.js'
import type { Artist } from '../../types/entities.js'

// ============================================
// 门户展示位（编辑精选）——公开读 + 管理端编排
//
// 事实源：卡 t-mwzxgd9c-6w0kr6（制作人 2026-11-28 拍板）
//   · 展示位 = **编辑精选，不做付费**：本文件不出现钱包/账单/到期下架任何字样，也不许后加。
//   · 顺序由**管理员手工拖**决定 → artist_showcase.sort_order 独立排序位（v88）。
//   · `artists.status` 是画师自述态（open/full/break/hidden），**不是运营展示位**，不复用。
//
// 读路径的**三重过滤**（与 GET /api/artists 完全同口径，不另写一套）：
//   readyIds   —— 没备好作品/价格的空店不上首页（artistService.getReadyArtistIds）
//   !is_banned —— 封禁画师隐身（REQ-042）
//   !isArtistHomeHidden —— 画师自助隐身 ∪ 平台内容级下架（v76 统一可见性判定）
// 三者缺一都会造成「空店铺/被处置画师登上首页」的体验/合规事故，故即使已被勾进
// artist_showcase 也必须再过滤一遍——展示位表只是**候选**，不是发布许可。
//
// 为什么要按整行 artists 过滤而不是只信本表：本表只存 artist_id + sort_order，不冗余
// 任何状态位；冗余就会漂移（画师改状态、被封禁时没人回来同步展示位行）。
// ============================================

/** 展示位条数上限（运营口径：版面桌面 3 列 / 手机 2 列；改版面只需改这一处常量） */
export const SHOWCASE_MAX = 12

/** 公开端出站形状（GET /api/public/showcase 的 items 元素） */
export interface ShowcasePublicItem {
  id: number
  subdomain: string
  name: string
  avatar: string | null
  bio: string | null
  status: string
  customLinks: Array<Record<string, unknown>>
  /** 展示位次序（0 起；等于数组下标，前端可直接用作渲染键） */
  rank: number
  /**
   * 代表作：画师自己定的封面优先，其次按作品排序位取第一张；已被平台下架的作品不参与。
   * null = 取不到可公开作品。正常情况下不会出现：能过 readyIds 的画师至少有一张未下架作品；
   * 留着 null 是为「就绪判定与本次取图之间作品恰好被下架」这类窗口兜底 → 前端回落渐变占位。
   *
   * 为什么取「画师的封面」而不让管理员另挑一张：图是画师的，用哪张代表自己由画师说了算；
   * 管理员控制的是「谁上首页、排第几」（artist_showcase.sort_order），两种权力不混在一张表里。
   */
  cover: ShowcaseCover | null
}

/** 代表作出站形状（只透出渲染所需的列） */
export interface ShowcaseCover {
  id: number
  /** uploads 根下的相对路径（前端拼 /uploads/ 前缀） */
  imagePath: string
  title: string | null
  width: number | null
  height: number | null
}

/** 管理端编排行（GET /api/admin/showcase 的 selected / candidates 元素） */
export interface ShowcaseAdminItem {
  id: number
  name: string
  subdomain: string
  avatar: string | null
  status: string
  is_banned: boolean
  /** 主页对客户不可见（画师隐身 ∪ 平台下架）——后台据此提示「选了也上不了首页」 */
  hidden: boolean
  /** 开业就绪（作品 + 启用画风尺寸齐备）——同上，未就绪的画师勾了也不会出现在公开端 */
  ready: boolean
  /** 仅 selected 有：当前排序位（0 起）；candidates 恒为 null */
  rank: number | null
}

/** artist_showcase 行（唯一消费列集） */
interface ShowcaseRow {
  artist_id: number
  sort_order: number
}

/**
 * 当前展示位（按 sort_order 升序的 artist_id）。
 * 只读本表，不做任何可见性过滤——过滤只发生在公开读路径（见 listPublicShowcase）。
 */
export function getShowcaseArtistIds(): number[] {
  return (db.prepare(
    'SELECT artist_id, sort_order FROM artist_showcase ORDER BY sort_order ASC, artist_id ASC'
  ).all() as ShowcaseRow[]).map(r => r.artist_id)
}

/**
 * 公开展示位：三重过滤后按管理员编排的次序返回，最多 SHOWCASE_MAX 条。
 *
 * 过滤顺序刻意是「先按 ready/banned/hidden 剔人，再截断」：
 * 反过来先截 12 再过滤，会出现「管理员排了 12 位，其中 3 位空店被过滤掉 → 首页只剩 9 位」
 * 的空洞——后备位置明明排在后面却不补位。故先全集过滤再 slice。
 */
export function listPublicShowcase(): ShowcasePublicItem[] {
  const orderedIds = getShowcaseArtistIds()
  if (orderedIds.length === 0) return []

  const readyIds = artistService.getReadyArtistIds()
  // 一次取全量行再按 id 建索引：展示位最多 12 行，N+1 查询没有意义但也没必要按 id 逐条 SELECT
  const byId = new Map<number, Artist>()
  for (const a of artistService.getAllArtists()) byId.set(a.id, a)

  const items: ShowcasePublicItem[] = []
  for (const id of orderedIds) {
    const artist = byId.get(id)
    if (!artist) continue
    if (!readyIds.has(id)) continue
    if (artist.is_banned) continue
    if (isArtistHomeHidden(artist)) continue
    items.push({
      id: artist.id,
      subdomain: artist.subdomain,
      name: artist.name,
      avatar: artist.avatar,
      bio: artist.bio,
      status: artist.status,
      customLinks: artistService.getCustomLinks(artist),
      rank: items.length,
      cover: null
    })
    if (items.length >= SHOWCASE_MAX) break
  }

  const covers = getCoversByArtist(items.map(it => it.id))
  for (const it of items) it.cover = covers.get(it.id) ?? null
  return items
}

/** getCoversByArtist 读出的作品行（唯一消费列集） */
interface CoverRow {
  id: number
  artist_id: number
  image_path: string
  title: string | null
  width: number | null
  height: number | null
}

/**
 * 每位画师一张代表作，一条 SQL 取完（不按画师逐条查）。
 * 排序与公开作品列表 getArtworks 同口径（is_cover DESC, cover_order, sort_order），
 * 所以首页显示的就是客户进主页后看到的第一张，不会「首页一张、主页另一张」。
 * takedown_at IS NULL：平台下架的作品不得借首页露出。
 */
function getCoversByArtist(artistIds: number[]): Map<number, ShowcaseCover> {
  const out = new Map<number, ShowcaseCover>()
  if (artistIds.length === 0) return out
  const placeholders = artistIds.map(() => '?').join(',')
  const rows = db.prepare(`
    SELECT id, artist_id, image_path, title, width, height
    FROM artworks WHERE id IN (
      SELECT id FROM (
        SELECT id, ROW_NUMBER() OVER (
          PARTITION BY artist_id ORDER BY is_cover DESC, cover_order, sort_order, id
        ) AS position
        FROM artworks WHERE artist_id IN (${placeholders}) AND takedown_at IS NULL
      ) WHERE position = 1
    )
  `).all(...artistIds) as CoverRow[]
  for (const r of rows) {
    out.set(r.artist_id, { id: r.id, imagePath: r.image_path, title: r.title, width: r.width, height: r.height })
  }
  return out
}

/** 管理端编排视图：已选（按排序位）+ 候选（其余在册画师，按名字排序便于找人） */
export function getShowcaseForAdmin(): { selected: ShowcaseAdminItem[]; candidates: ShowcaseAdminItem[] } {
  const orderedIds = getShowcaseArtistIds()
  const rankOf = new Map<number, number>()
  orderedIds.forEach((id, idx) => rankOf.set(id, idx))

  const readyIds = artistService.getReadyArtistIds()
  const all = artistService.getAllArtists()
  const byId = new Map<number, Artist>()
  for (const a of all) byId.set(a.id, a)

  const toItem = (a: Artist, rank: number | null): ShowcaseAdminItem => ({
    id: a.id,
    name: a.name,
    subdomain: a.subdomain,
    avatar: a.avatar,
    status: a.status,
    is_banned: !!a.is_banned,
    hidden: isArtistHomeHidden(a),
    ready: readyIds.has(a.id),
    rank
  })

  const selected: ShowcaseAdminItem[] = []
  for (const id of orderedIds) {
    const artist = byId.get(id)
    // 行在表中但画师已不在册（软删/物理删残留）：不出现在 selected，避免后台展示幽灵项
    if (artist) selected.push(toItem(artist, rankOf.get(id) ?? null))
  }

  const candidates = all
    .filter(a => !rankOf.has(a.id))
    .map(a => toItem(a, null))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))

  return { selected, candidates }
}

/**
 * 整体覆盖写展示位（按数组下标写 sort_order = 0,1,2…）。
 *
 * 契约（卡面冻结）：
 *   - body 是**完整列表**，不是增量——数组里没有的画师即被取消展示；
 *   - 超过 SHOWCASE_MAX → 400（不静默截断：管理员以为排了 15 位、实际只生效 12 位，
 *     是「看到的 ≠ 存下的」这类最难排查的运营事故）；
 *   - 不存在的 artist_id / 重复 id → 400（脏数据进表会让公开端出现空洞或并列）。
 *
 * 事务纪律：DELETE + 逐行 INSERT 必须同成同败。writeAdminAction 由**调用方**
 * （路由层）在同一事务内写——本函数不自开事务也不写审计，理由见 compliance.service
 * writeAdminAction 的事务注释（双写与业务写共享同一回滚单元）。
 *
 * @returns 实际写入条数（= artistIds.length）
 */
export function replaceShowcase(artistIds: number[]): number {
  if (artistIds.length > SHOWCASE_MAX) {
    throw new AppError(E.SHOWCASE_LIMIT, 400, { limit: SHOWCASE_MAX, got: artistIds.length })
  }
  if (new Set(artistIds).size !== artistIds.length) {
    throw new AppError(E.SHOWCASE_DUPLICATE, 400)
  }
  // 逐 id 校验在册：不存在或已软删的 id 一律拒（软删画师由 getAllArtists 已剔除）
  const known = new Set(artistService.getAllArtists().map(a => a.id))
  const unknown = artistIds.filter(id => !known.has(id))
  if (unknown.length) {
    throw new AppError(E.SHOWCASE_ARTIST_NOT_FOUND, 400, { ids: unknown })
  }

  db.prepare('DELETE FROM artist_showcase').run()
  const ins = db.prepare('INSERT INTO artist_showcase (artist_id, sort_order) VALUES (?, ?)')
  artistIds.forEach((id, idx) => { ins.run(id, idx) })
  return artistIds.length
}
