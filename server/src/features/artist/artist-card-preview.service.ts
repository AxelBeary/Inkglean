import db from '../../db/connection.js'
import type { Artist } from '../../types/entities.js'

// ============================================
// 画师目录 / 门户预览卡聚合数据（REQ-046 W3-2）
// 硬约束：按画师 ID 集合用 json_each(?) 批量查询，严禁逐画师 N+1。
// 可见性口径与 getPublicStyles 严格对齐：
//   - 仅统计 is_active = 1 的画风；
//   - multi_style_enabled = 0 时仅统计排序最前的默认启用画风（rn = 1）；
//   - 仅统计 display_status != 'closed' 的公开尺寸；
//   - 须知富文本剥离 HTML 标签为纯文本摘要（防 XSS，且截断控长）。
// ============================================

export interface ArtistPeekPriceSummary {
  minPrice: number
  maxPrice: number
  styleNames: string[]
  sizeCount: number
}

export interface ArtistCardPreviewMap {
  prices: Map<number, ArtistPeekPriceSummary>
  notices: Map<number, string>
}

interface StyleSizePreviewRow {
  artist_id: number
  style_name: string
  rn: number
  base_price: number
}

interface RuleRow {
  artist_id: number
  content: string
}

const MAX_STYLE_NAMES = 4
const MAX_NOTICE_CHARS = 140

/** 将富文本须知安全剥离为纯文本摘要（单行折叠、截断至 maxLen） */
export function stripHtmlToSummary(html: string | null | undefined, maxLen = MAX_NOTICE_CHARS): string | null {
  if (!html) return null
  const plain = html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim()
  if (!plain) return null
  if (plain.length <= maxLen) return plain
  return `${plain.slice(0, maxLen).trimEnd()}…`
}

/**
 * 批量读取公开画师列表的价格概览与约稿须知摘要（恒定 2 条 SQL，与画师数无关）。
 * 调用方须已过滤掉 hidden / 下架 / 封禁 / 软删 / 未就绪画师。
 */
export function getPublicArtistCardPreviews(artists: readonly Artist[]): ArtistCardPreviewMap {
  const prices = new Map<number, ArtistPeekPriceSummary>()
  const notices = new Map<number, string>()
  if (artists.length === 0) return { prices, notices }

  const idsJson = JSON.stringify(artists.map(a => a.id))
  const multiStyleMap = new Map<number, boolean>(artists.map(a => [a.id, !!a.multi_style_enabled]))

  // 1) 单条 SQL 批量读取活跃画风（按 sort_order/id 编号）及其非闭档尺寸价格
  const styleSizeRows = db.prepare(`
    WITH active_styles AS (
      SELECT id, artist_id, name, sort_order,
             ROW_NUMBER() OVER (PARTITION BY artist_id ORDER BY sort_order ASC, id ASC) AS rn
      FROM art_styles
      WHERE artist_id IN (SELECT value FROM json_each(?))
        AND is_active = 1
    )
    SELECT s.artist_id, s.name AS style_name, s.rn, z.base_price
    FROM active_styles s
    JOIN style_sizes z ON z.art_style_id = s.id
    WHERE z.display_status != 'closed'
    ORDER BY s.artist_id ASC, s.rn ASC, z.sort_order ASC, z.id ASC
  `).all(idsJson) as StyleSizePreviewRow[]

  for (const row of styleSizeRows) {
    // multi_style_enabled=0 时严格只纳入默认画风（rn === 1），与 getPublicStyles 同口径
    if (!multiStyleMap.get(row.artist_id) && row.rn > 1) continue
    if (typeof row.base_price !== 'number' || !Number.isFinite(row.base_price)) continue

    const cur = prices.get(row.artist_id)
    if (!cur) {
      prices.set(row.artist_id, {
        minPrice: row.base_price,
        maxPrice: row.base_price,
        styleNames: row.style_name ? [row.style_name] : [],
        sizeCount: 1
      })
    } else {
      if (row.base_price < cur.minPrice) cur.minPrice = row.base_price
      if (row.base_price > cur.maxPrice) cur.maxPrice = row.base_price
      cur.sizeCount += 1
      if (row.style_name && cur.styleNames.length < MAX_STYLE_NAMES && !cur.styleNames.includes(row.style_name)) {
        cur.styleNames.push(row.style_name)
      }
    }
  }

  // 2) 单条 SQL 批量读取约稿须知并剥离 HTML 为纯文本摘要
  const ruleRows = db.prepare(`
    SELECT artist_id, content
    FROM commission_rules
    WHERE artist_id IN (SELECT value FROM json_each(?))
      AND content IS NOT NULL AND TRIM(content) != ''
  `).all(idsJson) as RuleRow[]

  for (const row of ruleRows) {
    const summary = stripHtmlToSummary(row.content)
    if (summary) notices.set(row.artist_id, summary)
  }

  return { prices, notices }
}
