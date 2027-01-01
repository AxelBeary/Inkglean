// ============================================
// 画师服务（对外统一入口）
// ============================================
// 五个子模块的统一入口，目录和精选在这里组装公开卡片。
//   1. artist-lookup.service.ts    查找/可见性/登录留痕/就绪判定/会话作废
//   2. artist-account.service.ts   建号、资料更新（白名单）、软删与恢复
//   3. artist-artwork.service.ts   作品 CRUD/分页、档位标注、封面、点赞
//   4. artist-settings.service.ts  约稿须知、外链、灵感标签、小公告
//   5. artist-quota.service.ts     SPEC-004 名额与缓冲、S5 月度额度池
// ============================================

import { getAllArtists, getReadyArtistIds } from './artist-lookup.service.js'
import { getFullArtistIds } from './artist-quota.service.js'
import { getAnnouncement, getCustomLinks } from './artist-settings.service.js'
import { isArtistHomeInvisible } from './artist-visibility.service.js'
import { getPublicArtistCardPreviews } from './artist-card-preview.service.js'
import { getSiteCapabilities } from '../portal/site-capabilities.service.js'

export * from './artist-lookup.service.js'
export * from './artist-account.service.js'
export * from './artist-artwork.service.js'
export * from './artist-settings.service.js'
export * from './artist-quota.service.js'
export * from './artist-card-preview.service.js'

/** 先筛出就绪、可见的画师，再按精选次序截取，批量读取名额、公开价目与须知摘要（零 N+1）。 */
export function listPublicArtistCards(selection?: { orderedIds?: number[]; limit?: number; includePreview?: boolean }) {
  // 目录与门户精选共用此入口，开关不参与主页直访和接稿资格判定。
  if (!getSiteCapabilities().directoryEnabled) return []

  const ready = getReadyArtistIds()
  let artists = getAllArtists().filter(a => ready.has(a.id) && !isArtistHomeInvisible(a))
  if (selection?.orderedIds && selection.limit != null) {
    const byId = new Map(artists.map(a => [a.id, a]))
    artists = selection.orderedIds.flatMap(id => byId.get(id) ?? []).slice(0, selection.limit)
  }

  const full = getFullArtistIds(artists)
  const includePreview = selection?.includePreview !== false
  const previews = includePreview ? getPublicArtistCardPreviews(artists) : null
  return artists.map(a => {
    const base = {
      id: a.id,
      name: a.name,
      subdomain: a.subdomain,
      avatar: a.avatar,
      bio: a.bio,
      status: full.has(a.id) ? 'full' : a.status,
      customLinks: getCustomLinks(a)
    }
    if (!previews) return base
    return {
      ...base,
      priceSummary: previews.prices.get(a.id) ?? null,
      noticeSummary: previews.notices.get(a.id) ?? null,
      announcement: getAnnouncement(a)?.text ?? null
    }
  })
}
