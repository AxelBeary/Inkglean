// ============================================
// REQ-045 I14+I22 核心安全层：布局模板白名单导出 / 导入校验器（T20/T21）
//
// 定位：纯 TypeScript 引擎，无任何持久化副作用——导出端只产出可分享的「布局模板包」；
// 导入端只产出草稿预览对象（真正写入 prefs/资料仍走既有 useDashboardPrefs / Settings
// 保存链路，由用户在界面上确认后发生，本层永不直连服务端）。
//
// 安全模型（白名单提取，非黑名单过滤）：
// - 导出：无论输入形状多脏，只按白名单逐字段重建新对象——客户名/QQ/订单/作品图片 URL/
//   查单 token/联系人/公告正文/任意脚本或未知键物理上不可能进入产物；被剥离的字段名
//   记入脱敏报告，不含任何原始敏感值。
// - 导入：长度封顶 → JSON 解析 → 非对象/版本不匹配拒绝 → 原型污染键全树扫描拒绝；
//   之后同样只走白名单重建：未知顶层字段剔除记入 droppedKeys，未知板块 id 记入
//   unknownPanelIds 且绝不进入渲染序列。
//
// 事实源（S05/S06/S10 侦察实证）：
// - DashboardPrefs：web/src/api/types/dashboard.ts（v1 schema，GET 永远归一化）
// - 板块 id 白名单：web/src/utils/dashboard-layout.ts（DASHBOARD_PANEL_IDS，13 块）
// - 模板/配色白名单：classic|gallery|folio|atelier / paper|ink|dusk|moss（Settings.vue）
// - 五色 hex：theme.css --accent-1..5 亮色值（DB 存 hex，故白名单按 hex 值收口）
// - 款式/对齐/密度/宽度档位：镜像 dashboard-prefs.ts（与服务端归一化同口径）。
//   不直接 import 是因为 dashboard-prefs 顶层引用 vue/element-plus/vue-i18n，
//   会把 UI 框架拖进本纯函数层（单测与未来复用都要求零 UI 依赖）。
// ============================================

import type { DashboardPrefs } from '../api/types'
import { isDashboardPanelId } from './dashboard-layout'

/** 分享包格式标识（导入端版本不匹配即整包拒绝） */
export const TEMPLATE_SHARE_FORMAT = 'inkglean-layout-template-v1'

/** 导入文本长度封顶（>64KB 直接拒绝，防超大/病态 payload 拖垮解析） */
export const MAX_TEMPLATE_PACKAGE_CHARS = 64 * 1024

/** 原型污染键（解析产物全树扫描，命中即整包拒绝——这是拒绝，不是剔除） */
const PROTO_POLLUTION_KEYS: readonly string[] = ['__proto__', 'constructor', 'prototype']

/** 导出输入的顶层白名单：其余一律剥离并记入脱敏报告 */
const EXPORT_TOP_KEYS: readonly string[] = ['dashboard', 'showcase']

/** 分享包顶层白名单：解析时其余记入 droppedKeys */
const PACKAGE_TOP_KEYS: readonly string[] = ['format', 'exportedAt', 'dashboard', 'showcase']

/** dashboard 允许携带的字段（Partial<DashboardPrefs> 的收口子集；v 是内部 schema 版本，不外发） */
const DASHBOARD_FIELD_KEYS: readonly string[] = ['order', 'hidden', 'width', 'density', 'scheduleStyle', 'greetStyle', 'pageAlign', 'pageMax']

// ─── 档位常量（镜像 dashboard-prefs.ts 与服务端归一化口径，见文件头注释） ───

/** 排期块四款（SCHEDULE_STYLE_OPTIONS 同口径） */
const SCHEDULE_STYLE_IDS: readonly string[] = ['bars', 'ledger', 'ptags', 'waybill']
/** 问候卡四款（GREET_STYLE_OPTIONS 同口径） */
const GREET_STYLE_IDS: readonly string[] = ['plain', 'seal', 'ribbon', 'rule']
/** 页面位置三档 */
const PAGE_ALIGN_IDS: readonly string[] = ['left', 'center', 'full']
/** 板块宽度两档 */
const WIDTH_IDS: readonly string[] = ['half', 'full']
/** 密度档位（0=全部；DENSITY_CHOICES 同口径） */
const DENSITY_VALUES: readonly number[] = [0, 3, 5]
/** 页面最大宽度范围与 20px 吸附档（clampPageMax 同口径） */
const PAGE_MAX_MIN = 1000
const PAGE_MAX_MAX = 1680
const PAGE_MAX_STEP = 20

/** 公开主页模板白名单（与 ArtistHome 模板注册表同口径） */
export const SHOWCASE_TEMPLATE_IDS: readonly string[] = ['classic', 'gallery', 'folio', 'atelier']
export type ShowcaseTemplateId = 'classic' | 'gallery' | 'folio' | 'atelier'

/** 公开主页配色白名单（usePalette VALID_PALETTES 同口径） */
export const SHOWCASE_PALETTE_IDS: readonly string[] = ['paper', 'ink', 'dusk', 'moss']
export type ShowcasePaletteId = 'paper' | 'ink' | 'dusk' | 'moss'

/** 五色强调色 hex 白名单（theme.css --accent-1..5 亮色值；比较不区分大小写，产物收口到登记写法） */
export const SHOWCASE_ACCENT_HEXES: readonly string[] = ['#356B69', '#3F5E80', '#5E5494', '#346edb', '#3445db']

/** 旧版模板 id → 现行 id（Settings.vue LEGACY 同口径；用 Map 阻断原型链查找如 constructor/toString/__proto__） */
const LEGACY_TEMPLATE_IDS: ReadonlyMap<string, ShowcaseTemplateId> = new Map([
  ['default', 'classic'],
  ['dark-gallery', 'gallery'],
  ['single-page', 'folio']
])

/** 原型扫描深度封顶：白名单提取最多下潜 3 层，更深的节点永远不会被消费，超顶即停扫 */
const PROTO_SCAN_MAX_DEPTH = 16

type UnknownRecord = Record<string, unknown>

function isPlainRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 未知板块 id 记名（只记字符串——非字符串 id 无法被任何渲染层当板块用，直接静默剔除） */
function noteUnknownPanel(unknownPanelIds: Set<string>, id: unknown): void {
  if (typeof id === 'string' && id.length > 0 && !isDashboardPanelId(id)) unknownPanelIds.add(id)
}

/** 页面最大宽度钳制 + 20px 档吸附（dashboard-prefs clampPageMax 同口径；本层只收有限数） */
function clampPageMax(value: number): number {
  const snapped = Math.round((value - PAGE_MAX_MIN) / PAGE_MAX_STEP) * PAGE_MAX_STEP + PAGE_MAX_MIN
  return Math.min(PAGE_MAX_MAX, Math.max(PAGE_MAX_MIN, snapped))
}

/** 解析产物全树扫描原型污染键（__proto__ 自有键 / constructor / prototype） */
function containsProtoKey(value: unknown, depth: number): boolean {
  if (depth > PROTO_SCAN_MAX_DEPTH) return false
  if (Array.isArray(value)) return value.some(item => containsProtoKey(item, depth + 1))
  if (!isPlainRecord(value)) return false
  for (const key of Object.keys(value)) {
    if (PROTO_POLLUTION_KEYS.includes(key)) return true
    if (containsProtoKey(value[key], depth + 1)) return true
  }
  return false
}

// ─── 类型 ───

/** 分享包允许携带的 dashboard 子集（白名单字段的净化结果） */
export type SanitizedDashboardPrefs = Partial<
  Pick<DashboardPrefs, 'order' | 'hidden' | 'width' | 'density' | 'scheduleStyle' | 'greetStyle' | 'pageAlign' | 'pageMax'>
>

/** 公开主页骨架与积木类型白名单（与后端 showcase-config.service 同口径） */
export const SHOWCASE_SKELETON_IDS: readonly string[] = ['gallery', 'brand', 'shop']
export type TemplateShowcaseSkeletonId = 'gallery' | 'brand' | 'shop'
export const SHOWCASE_BLOCK_TYPE_IDS: readonly string[] = ['intro', 'gallery', 'pricing', 'contact', 'guestbook']
export type TemplateShowcaseBlockType = 'intro' | 'gallery' | 'pricing' | 'contact' | 'guestbook'
const MAX_SHOWCASE_BLOCKS = 24

export interface TemplateShowcaseBlock {
  id: string
  type: TemplateShowcaseBlockType
  span: 'half' | 'full'
  hidden: boolean
}

/** 分享包中的 showcase 子集（模板/配色/五色 hex/骨架/积木全部白名单化） */
export interface TemplateShowcasePrefs {
  templateId?: ShowcaseTemplateId
  paletteId?: ShowcasePaletteId
  accentColor?: string
  skeleton?: TemplateShowcaseSkeletonId
  blocks?: TemplateShowcaseBlock[]
}

/** 布局模板分享包 v1（导出产物与导入解析后的草稿预览对象同形） */
export interface TemplateSharePackageV1 {
  format: typeof TEMPLATE_SHARE_FORMAT
  /** 导出时间（ISO UTC） */
  exportedAt: string
  dashboard?: SanitizedDashboardPrefs
  showcase?: TemplateShowcasePrefs
}

/**
 * 导出输入：宽松形状——dashboard/showcase 之外的一切顶层键（客户名/QQ/作品 URL/
 * 查单 token/公告正文/脚本等）都会被剥离并只把字段名记入脱敏报告。
 */
export interface TemplateExportInput {
  dashboard?: Partial<DashboardPrefs> | UnknownRecord | null
  showcase?: UnknownRecord | null
  [extra: string]: unknown
}

export interface TemplateExportResult {
  pkg: TemplateSharePackageV1
  /** 脱敏报告：被剥离的字段名清单（不含任何原始敏感值） */
  strippedFields: string[]
  /** 被剔除的未知板块 id（导出输入通常来自本地归一化 prefs，此项为防御兜底） */
  unknownPanelIds: string[]
}

export type TemplatePackageErrorCode =
  | 'too-large'
  | 'invalid-json'
  | 'not-object'
  | 'format-mismatch'
  | 'proto-pollution'

export type ParseTemplatePackageResult =
  | { ok: true; pkg: TemplateSharePackageV1; droppedKeys: string[]; unknownPanelIds: string[] }
  | { ok: false; errorCode: TemplatePackageErrorCode }

// ─── dashboard 净化（导出/导入共用同一把尺子：只重建白名单字段，非法值剔除、超界数值钳制） ───

interface DashboardSanitizeOutcome {
  cleaned?: SanitizedDashboardPrefs
  strippedFields: string[]
  unknownPanelIds: string[]
}

function sanitizeDashboardPrefs(raw: unknown): DashboardSanitizeOutcome {
  const strippedFields: string[] = []
  const unknownSet = new Set<string>()

  // 缺席 / null：视作未携带，不记名；非对象非 null（字符串/数组/数字）：整字段剥离
  if (raw === undefined || raw === null) return { strippedFields, unknownPanelIds: [] }
  if (!isPlainRecord(raw)) return { strippedFields: ['dashboard'], unknownPanelIds: [] }

  const cleaned: SanitizedDashboardPrefs = {}

  // 白名单外的 dashboard 键（含内部 schema 版本 v、夹带的公告/联系人等）只记名不记值
  for (const key of Object.keys(raw)) {
    if (!DASHBOARD_FIELD_KEYS.includes(key)) strippedFields.push(`dashboard.${key}`)
  }

  if (Object.hasOwn(raw, 'order')) {
    if (Array.isArray(raw.order)) {
      const seen = new Set<string>()
      const ids: string[] = []
      let dropped = false
      for (const item of raw.order) {
        if (typeof item === 'string' && isDashboardPanelId(item)) {
          if (seen.has(item)) dropped = true // 重复 id 剔除（resolveDashboardLayout 同口径）
          else {
            seen.add(item)
            ids.push(item)
          }
        } else {
          dropped = true
          noteUnknownPanel(unknownSet, item)
        }
      }
      if (dropped) strippedFields.push('dashboard.order')
      cleaned.order = ids // 全非法时为空数组——导入端 resolve 会按基础板块补齐，语义安全
    } else {
      strippedFields.push('dashboard.order')
    }
  }

  if (Object.hasOwn(raw, 'hidden')) {
    if (Array.isArray(raw.hidden)) {
      const seen = new Set<string>()
      const ids: string[] = []
      let dropped = false
      for (const item of raw.hidden) {
        if (typeof item === 'string' && isDashboardPanelId(item)) {
          if (seen.has(item)) dropped = true
          else {
            seen.add(item)
            ids.push(item)
          }
        } else {
          dropped = true
          noteUnknownPanel(unknownSet, item)
        }
      }
      if (dropped) strippedFields.push('dashboard.hidden')
      cleaned.hidden = ids
    } else {
      strippedFields.push('dashboard.hidden')
    }
  }

  if (Object.hasOwn(raw, 'width')) {
    if (isPlainRecord(raw.width)) {
      const width: Record<string, 'half' | 'full'> = {}
      let dropped = false
      for (const [id, value] of Object.entries(raw.width)) {
        if (isDashboardPanelId(id) && typeof value === 'string' && WIDTH_IDS.includes(value)) {
          width[id] = value as 'half' | 'full'
        } else {
          dropped = true
          noteUnknownPanel(unknownSet, id)
        }
      }
      if (dropped) strippedFields.push('dashboard.width')
      if (Object.keys(width).length > 0) cleaned.width = width
    } else {
      strippedFields.push('dashboard.width')
    }
  }

  if (Object.hasOwn(raw, 'density')) {
    if (isPlainRecord(raw.density)) {
      const density: Record<string, number> = {}
      let dropped = false
      for (const [id, value] of Object.entries(raw.density)) {
        if (isDashboardPanelId(id) && typeof value === 'number' && DENSITY_VALUES.includes(value)) density[id] = value
        else {
          dropped = true
          noteUnknownPanel(unknownSet, id)
        }
      }
      if (dropped) strippedFields.push('dashboard.density')
      if (Object.keys(density).length > 0) cleaned.density = density
    } else {
      strippedFields.push('dashboard.density')
    }
  }

  if (Object.hasOwn(raw, 'scheduleStyle')) {
    if (typeof raw.scheduleStyle === 'string' && SCHEDULE_STYLE_IDS.includes(raw.scheduleStyle)) {
      cleaned.scheduleStyle = raw.scheduleStyle as DashboardPrefs['scheduleStyle']
    } else {
      strippedFields.push('dashboard.scheduleStyle')
    }
  }

  if (Object.hasOwn(raw, 'greetStyle')) {
    if (typeof raw.greetStyle === 'string' && GREET_STYLE_IDS.includes(raw.greetStyle)) {
      cleaned.greetStyle = raw.greetStyle as DashboardPrefs['greetStyle']
    } else {
      strippedFields.push('dashboard.greetStyle')
    }
  }

  if (Object.hasOwn(raw, 'pageAlign')) {
    if (typeof raw.pageAlign === 'string' && PAGE_ALIGN_IDS.includes(raw.pageAlign)) {
      cleaned.pageAlign = raw.pageAlign as DashboardPrefs['pageAlign']
    } else {
      strippedFields.push('dashboard.pageAlign')
    }
  }

  if (Object.hasOwn(raw, 'pageMax')) {
    // 数值唯一走「钳制」而非剔除：有限数一律吸附到 1000–1680 / 20px 档（与服务端归一化同口径）
    if (typeof raw.pageMax === 'number' && Number.isFinite(raw.pageMax)) {
      cleaned.pageMax = clampPageMax(raw.pageMax)
    } else {
      strippedFields.push('dashboard.pageMax')
    }
  }

  if (Object.keys(cleaned).length === 0) return { strippedFields, unknownPanelIds: [...unknownSet] }
  return { cleaned, strippedFields, unknownPanelIds: [...unknownSet] }
}

// ─── showcase 净化（模板/配色枚举 + 五色 hex 白名单；旧模板 id 顺路归一到现行名） ───

interface ShowcaseSanitizeOutcome {
  cleaned?: TemplateShowcasePrefs
  strippedFields: string[]
}

const SHOWCASE_ALLOWED_KEYS: readonly string[] = ['templateId', 'paletteId', 'accentColor', 'skeleton', 'blocks']

function sanitizeShowcasePrefs(raw: unknown): ShowcaseSanitizeOutcome {
  const strippedFields: string[] = []
  if (raw === undefined || raw === null) return { strippedFields }
  if (!isPlainRecord(raw)) return { strippedFields: ['showcase'] }

  const cleaned: TemplateShowcasePrefs = {}

  for (const key of Object.keys(raw)) {
    if (!SHOWCASE_ALLOWED_KEYS.includes(key)) strippedFields.push(`showcase.${key}`)
  }

  if (Object.hasOwn(raw, 'templateId')) {
    const id = raw.templateId
    if (typeof id === 'string') {
      const legacy = LEGACY_TEMPLATE_IDS.get(id)
      if (legacy) cleaned.templateId = legacy
      else if (SHOWCASE_TEMPLATE_IDS.includes(id)) cleaned.templateId = id as ShowcaseTemplateId
      else strippedFields.push('showcase.templateId')
    } else {
      strippedFields.push('showcase.templateId')
    }
  }

  if (Object.hasOwn(raw, 'paletteId')) {
    const id = raw.paletteId
    if (typeof id === 'string' && SHOWCASE_PALETTE_IDS.includes(id)) {
      cleaned.paletteId = id as ShowcasePaletteId
    } else {
      strippedFields.push('showcase.paletteId')
    }
  }

  if (Object.hasOwn(raw, 'accentColor')) {
    const color = raw.accentColor
    if (typeof color === 'string') {
      const canonical = SHOWCASE_ACCENT_HEXES.find(hex => hex.toLowerCase() === color.toLowerCase())
      if (canonical) cleaned.accentColor = canonical
      else strippedFields.push('showcase.accentColor')
    }
    // null/undefined = 合法「未设强调色」，静默省略（Settings 清空按钮同语义），不记剥离
  }

  if (Object.hasOwn(raw, 'skeleton')) {
    if (typeof raw.skeleton === 'string' && SHOWCASE_SKELETON_IDS.includes(raw.skeleton)) {
      cleaned.skeleton = raw.skeleton as TemplateShowcaseSkeletonId
    } else {
      strippedFields.push('showcase.skeleton')
    }
  }

  if (Object.hasOwn(raw, 'blocks')) {
    if (Array.isArray(raw.blocks)) {
      const blocks: TemplateShowcaseBlock[] = []
      const seenIds = new Set<string>()
      let dropped = raw.blocks.length > MAX_SHOWCASE_BLOCKS
      for (let i = 0; i < raw.blocks.length && blocks.length < MAX_SHOWCASE_BLOCKS; i++) {
        const item = raw.blocks[i]
        if (!isPlainRecord(item)) {
          dropped = true
          continue
        }
        if (typeof item.type !== 'string' || !SHOWCASE_BLOCK_TYPE_IDS.includes(item.type)) {
          dropped = true
          continue
        }
        for (const k of Object.keys(item)) {
          if (k !== 'id' && k !== 'type' && k !== 'span' && k !== 'hidden') dropped = true
        }
        const rawId = typeof item.id === 'string' && item.id.trim().length > 0 && item.id.length <= 64
          ? item.id.trim()
          : `block-${i + 1}`
        let id = rawId
        let suffix = 1
        while (seenIds.has(id)) {
          const tail = `-${suffix++}`
          id = `${rawId.slice(0, 64 - tail.length)}${tail}`
        }
        seenIds.add(id)
        blocks.push({
          id,
          type: item.type as TemplateShowcaseBlockType,
          span: item.span === 'half' ? 'half' : 'full',
          hidden: Boolean(item.hidden)
        })
      }
      if (dropped) strippedFields.push('showcase.blocks')
      cleaned.blocks = blocks
    } else {
      strippedFields.push('showcase.blocks')
    }
  }

  if (Object.keys(cleaned).length === 0) return { strippedFields }
  return { cleaned, strippedFields }
}

// ─── 导出：严格白名单提取 + 脱敏报告 ───

/**
 * 把（可能夹带大量业务敏感字段的）画师本地数据提炼成纯净布局模板包：
 * - 只提取 dashboard 的 8 个白名单字段与 showcase 的 3 个字段，全部按合法枚举/范围钳制；
 * - 其余一切顶层键、嵌套未知键、非法枚举、未知板块 id 物理剔除，字段名记入 strippedFields；
 * - 永不抛错、永不回读输入引用（产物为全新对象）。
 */
export function exportTemplatePackage(input: TemplateExportInput): TemplateExportResult {
  const strippedFields: string[] = []
  const unknownPanelIds: string[] = []
  const pkg: TemplateSharePackageV1 = {
    format: TEMPLATE_SHARE_FORMAT,
    exportedAt: new Date().toISOString()
  }

  if (isPlainRecord(input)) {
    // 顶层白名单外的键（客户名/QQ/订单/作品 URL/查单 token/公告正文/脚本等）只记名不记值
    for (const key of Object.keys(input)) {
      if (!EXPORT_TOP_KEYS.includes(key)) strippedFields.push(key)
    }

    const dash = sanitizeDashboardPrefs(input.dashboard)
    strippedFields.push(...dash.strippedFields)
    unknownPanelIds.push(...dash.unknownPanelIds)
    if (dash.cleaned) pkg.dashboard = dash.cleaned

    const show = sanitizeShowcasePrefs(input.showcase)
    strippedFields.push(...show.strippedFields)
    if (show.cleaned) pkg.showcase = show.cleaned
  }

  return { pkg, strippedFields, unknownPanelIds }
}

// ─── 导入：安全解析（草稿预览对象，无任何持久化副作用） ───

/**
 * 解析分享文本为草稿预览包：
 * 1. 长度 >64KB 拒绝；非法 JSON 拒绝；非对象拒绝；format 不匹配拒绝；
 * 2. 解析产物全树扫描 __proto__/constructor/prototype，命中整包拒绝（不给污染留任何通道）；
 * 3. 未知顶层字段剔除记入 droppedKeys；未知板块 id 记入 unknownPanelIds，不污染合法渲染列表；
 * 4. 白名单字段同 export 口径净化（枚举非法剔除、pageMax 钳制、旧模板 id 归一）；
 * 5. 返回的 pkg 仅是草稿预览对象——写入与否由上层 UI 走既有保存链路决定。
 */
export function parseTemplatePackage(rawJson: string): ParseTemplatePackageResult {
  if (typeof rawJson !== 'string') return { ok: false, errorCode: 'invalid-json' }
  if (rawJson.length > MAX_TEMPLATE_PACKAGE_CHARS) return { ok: false, errorCode: 'too-large' }

  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson)
  } catch {
    return { ok: false, errorCode: 'invalid-json' }
  }
  if (!isPlainRecord(parsed)) return { ok: false, errorCode: 'not-object' }
  if (parsed.format !== TEMPLATE_SHARE_FORMAT) return { ok: false, errorCode: 'format-mismatch' }
  if (containsProtoKey(parsed, 0)) return { ok: false, errorCode: 'proto-pollution' }

  const droppedKeys: string[] = []
  const unknownPanelIds: string[] = []

  for (const key of Object.keys(parsed)) {
    if (!PACKAGE_TOP_KEYS.includes(key)) droppedKeys.push(key)
  }

  // exportedAt 只收字符串；缺失/非法时保持空串占位（草稿预览不消费时间戳，类型保持必有字段）
  let exportedAt = ''
  if (typeof parsed.exportedAt === 'string') exportedAt = parsed.exportedAt
  else if (Object.hasOwn(parsed, 'exportedAt')) droppedKeys.push('exportedAt')

  const pkg: TemplateSharePackageV1 = { format: TEMPLATE_SHARE_FORMAT, exportedAt }

  const dash = sanitizeDashboardPrefs(parsed.dashboard)
  droppedKeys.push(...dash.strippedFields)
  unknownPanelIds.push(...dash.unknownPanelIds)
  if (dash.cleaned) pkg.dashboard = dash.cleaned

  const show = sanitizeShowcasePrefs(parsed.showcase)
  droppedKeys.push(...show.strippedFields)
  if (show.cleaned) pkg.showcase = show.cleaned

  return { ok: true, pkg, droppedKeys, unknownPanelIds }
}
