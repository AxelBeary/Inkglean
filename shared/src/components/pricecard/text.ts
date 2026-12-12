/// <reference lib="es2022.intl" />

const graphemes = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null

/** 与输入框 maxlength 一致按 UTF-16 限长，边界落在组合表情中间时整段舍去。 */
export function truncateCardText(text: string, limit: number): string {
  if (text.length <= limit) return text
  if (graphemes) return text.slice(0, graphemes.segment(text).containing(limit)?.index ?? limit)
  // 旧浏览器没有分段器，至少不拆开代理对。
  return text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '')
}
