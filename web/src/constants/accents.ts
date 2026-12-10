/**
 * 主色五档单源（2026-12-10 debug 批）：此前 ThemePicker 与 /for-artists 换装工坊各抄一份
 * 「id → 色名」，演示端还把 5 个亮色 + 5 个暗色 hex 全部写死，暗色值与 theme.css 实际值漂移。
 * 色值唯一事实源仍是 theme.css 的 --accent-1..5（本文件只登记 id 与色名，不登记色值）。
 */
export const THEME_ACCENTS = [
  { id: '1', nameKey: 'pref.accentNames.teal' },
  { id: '2', nameKey: 'pref.accentNames.turquoise' },
  { id: '3', nameKey: 'pref.accentNames.blue' },
  { id: '4', nameKey: 'pref.accentNames.indigo' },
  { id: '5', nameKey: 'pref.accentNames.violet' }
] as const

export type ThemeAccentId = (typeof THEME_ACCENTS)[number]['id']
