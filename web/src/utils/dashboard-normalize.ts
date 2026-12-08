// ============================================
// 仪表盘纯逻辑函数（从 SFC 提取，可独立测试）
// v0.18 第三批技术债：前端测试基建
// ============================================

// ─── 合并待办列表（TodoList） ───

/** 后端中文标签 → i18n 键后缀映射 */
export const TAG_KEY_MAP: Record<string, string> = { '逾期': 'overdue', '截稿': 'dueToday', '新单': 'pending', '修改': 'revision', '待交付': 'done', '进行中': 'inProgress' }

/**
 * 前端有词条的标签键（TAG_KEY_MAP 的值域）。不在其中的标签（后端日后新增的中文标签等）
 * 渲染时按原文展示，不直出 dashboard.tag_xxx 裸键（PR146 审计 M-D）
 */
export const KNOWN_TAG_KEYS: ReadonlySet<string> = new Set(Object.values(TAG_KEY_MAP))

/**
 * 标签键映射：后端返回中文标签时映射为英文 i18n 键；英文键直接透传
 * @param {string} tag
 * @returns {string}
 */
export function tagKey(tag: string | null | undefined): string {
  return TAG_KEY_MAP[tag ?? ''] || tag || 'inProgress'
}

// ─── 最近活动流（ActivityFeed） ───

/** 活动流条目（后端字段口径多版本兼容） */
interface ActivityItem {
  id?: number | string
  orderId?: number | string | null
  order_id?: number | string | null
  orderNo?: string | null
  order_no?: string | null
  content?: string | null
  description?: string | null
  text?: string | null
  event?: string | null
  createdAt?: string | null
  created_at?: string | null
}

/**
 * 归一化后端活动流返回（已对齐三号 dashboard.service.js：content 字段）
 * @param {object} raw - API 原始返回
 * @returns {Array}
 */
export function normalizeActivity(raw: { items?: ActivityItem[] | null, activities?: ActivityItem[] | null } | ActivityItem[] | null | undefined) {
  const list = Array.isArray(raw) ? raw : (raw?.items || raw?.activities || [])
  return (Array.isArray(list) ? list : []).slice(0, 10).map(a => ({
    id: a.id,
    orderId: a.orderId ?? a.order_id ?? null,
    orderNo: a.orderNo ?? a.order_no ?? '',
    description: a.content ?? a.description ?? a.text ?? a.event ?? '',
    createdAt: a.createdAt ?? a.created_at ?? null
  }))
}

/**
 * 相对时间格式化（前端计算，验收 4.6）
 * @param {string} isoStr - ISO 时间字符串
 * @param {Function} t - i18n t 函数
 * @param {string} locale - 当前语言
 * @returns {string}
 */
export function relativeTime(isoStr: string, t: (key: string, params?: Record<string, number>) => string, locale: string): string {
  if (!isoStr) return ''
  // P2-#15 / a3: SQLite 空格格式补 T 并追加 Z（与 datetime.js 对齐），避免浏览器当本地时间解析（时区偏差 8h）
  // F0261: 若字符串自带时区后缀（Z 或 ±HH:MM），不能再追加 Z，否则拼出 '…+08:00Z' 变 Invalid Date
  const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(isoStr)
  const normalized = isoStr.includes('T') ? isoStr : isoStr.replace(' ', 'T') + (hasTimezone ? '' : 'Z')
  const diffMs = Date.now() - new Date(normalized).getTime()
  const mins = Math.floor(diffMs / 60000)
  if (mins < 1) return t('dashboard.timeJustNow')
  if (mins < 60) return t('dashboard.timeMinutesAgo', { n: mins })
  const hours = Math.floor(mins / 60)
  if (hours < 24) return t('dashboard.timeHoursAgo', { n: hours })
  const days = Math.floor(hours / 24)
  if (days < 30) return t('dashboard.timeDaysAgo', { n: days })
  // 超过 30 天显示日期
  return new Date(normalized).toLocaleDateString(locale === 'zh-CN' ? 'zh-CN' : 'en-US')
}
