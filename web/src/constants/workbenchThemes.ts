// REQ-045 §4/§5：后台 6 套主题预设与 3 套工作台布局预设单源登记表
// 主题通过双层机制生效：data-artist-theme 负责明暗极性（paper/ink，复用全站暗色基座），
// data-artist-preset 负责风格令牌覆写（客户端路由零属性、零泄漏）。
import type { DashboardPrefs } from '../api/types'

export type ArtistThemePolarity = 'paper' | 'ink'

export type ArtistThemePresetId =
  | 'paper-atelier'
  | 'modern-studio'
  | 'midnight-studio'
  | 'cream-journal'
  | 'neon-terminal'
  | 'minimal-office'

export interface WorkbenchThemeMeta {
  id: ArtistThemePresetId
  polarity: ArtistThemePolarity
  nameKey: string
  descKey: string
  /** 预览色块：[底色, 主色, 强调色] */
  swatches: readonly [string, string, string]
}

export const DEFAULT_LIGHT_PRESET: ArtistThemePresetId = 'paper-atelier'
export const DEFAULT_DARK_PRESET: ArtistThemePresetId = 'midnight-studio'

export const WORKBENCH_THEMES: readonly WorkbenchThemeMeta[] = [
  {
    id: 'paper-atelier',
    polarity: 'paper',
    nameKey: 'preferences.themePresets.paperAtelierName',
    descKey: 'preferences.themePresets.paperAtelierDesc',
    swatches: ['#F0E6CF', '#33526E', '#BC3A2B']
  },
  {
    id: 'modern-studio',
    polarity: 'paper',
    nameKey: 'preferences.themePresets.modernStudioName',
    descKey: 'preferences.themePresets.modernStudioDesc',
    swatches: ['#F4F6F9', '#2B5B84', '#D1493B']
  },
  {
    id: 'midnight-studio',
    polarity: 'ink',
    nameKey: 'preferences.themePresets.midnightStudioName',
    descKey: 'preferences.themePresets.midnightStudioDesc',
    swatches: ['#151820', '#7FA6CC', '#E07B6B']
  },
  {
    id: 'cream-journal',
    polarity: 'paper',
    nameKey: 'preferences.themePresets.creamJournalName',
    descKey: 'preferences.themePresets.creamJournalDesc',
    swatches: ['#FBF4E8', '#A64E3C', '#3E7A5B']
  },
  {
    id: 'neon-terminal',
    polarity: 'ink',
    nameKey: 'preferences.themePresets.neonTerminalName',
    descKey: 'preferences.themePresets.neonTerminalDesc',
    swatches: ['#0E141B', '#38BDF8', '#FB7185']
  },
  {
    id: 'minimal-office',
    polarity: 'paper',
    nameKey: 'preferences.themePresets.minimalOfficeName',
    descKey: 'preferences.themePresets.minimalOfficeDesc',
    swatches: ['#F7F7F7', '#2E3440', '#B83B3B']
  }
] as const

const THEME_MAP = new Map<string, WorkbenchThemeMeta>(WORKBENCH_THEMES.map(item => [item.id, item]))

export function isArtistThemePresetId(value: unknown): value is ArtistThemePresetId {
  return typeof value === 'string' && THEME_MAP.has(value)
}

export function getWorkbenchThemeMeta(id: ArtistThemePresetId): WorkbenchThemeMeta {
  return THEME_MAP.get(id) ?? WORKBENCH_THEMES[0]
}

// ─── REQ-045 §4：3 套工作台布局预设（日常接稿 / 商稿工作室 / 自由创作） ───

export type WorkbenchLayoutPresetId = 'daily-commission' | 'commercial-studio' | 'hobby-creator'

export interface WorkbenchLayoutPreset {
  id: WorkbenchLayoutPresetId
  nameKey: string
  descKey: string
  patch: Pick<DashboardPrefs, 'order' | 'hidden' | 'width' | 'scheduleStyle' | 'greetStyle'>
}

export const WORKBENCH_LAYOUT_PRESETS: readonly WorkbenchLayoutPreset[] = [
  {
    id: 'daily-commission',
    nameKey: 'preferences.layoutPresets.dailyName',
    descKey: 'preferences.layoutPresets.dailyDesc',
    patch: {
      order: ['greet', 'plaque', 'quick', 'todo', 'schedule', 'ddlSoon', 'stats', 'guestbook', 'activity', 'announcement', 'onboarding', 'incomeChart', 'incomeMonth'],
      hidden: ['incomeChart', 'incomeMonth'],
      width: { schedule: 'full', todo: 'half', ddlSoon: 'half' },
      scheduleStyle: 'bars',
      greetStyle: 'plain'
    }
  },
  {
    id: 'commercial-studio',
    nameKey: 'preferences.layoutPresets.commercialName',
    descKey: 'preferences.layoutPresets.commercialDesc',
    patch: {
      order: ['stats', 'incomeMonth', 'incomeChart', 'schedule', 'ddlSoon', 'todo', 'activity', 'quick', 'plaque', 'greet', 'guestbook', 'announcement', 'onboarding'],
      hidden: ['greet'],
      width: { schedule: 'full', incomeChart: 'full', stats: 'half', incomeMonth: 'half' },
      scheduleStyle: 'ledger',
      greetStyle: 'rule'
    }
  },
  {
    id: 'hobby-creator',
    nameKey: 'preferences.layoutPresets.hobbyName',
    descKey: 'preferences.layoutPresets.hobbyDesc',
    patch: {
      order: ['greet', 'plaque', 'schedule', 'todo', 'guestbook', 'quick', 'stats', 'activity', 'announcement', 'onboarding', 'incomeChart', 'incomeMonth', 'ddlSoon'],
      hidden: ['stats', 'activity', 'incomeChart', 'incomeMonth', 'ddlSoon'],
      width: { greet: 'full', schedule: 'full' },
      scheduleStyle: 'ptags',
      greetStyle: 'seal'
    }
  }
] as const
