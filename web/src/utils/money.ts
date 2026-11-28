// shared-824：事实源已迁 @inkglean/shared，本文件仅保旧导入路径兼容
//
// 04b-3（裁决书 §4 批次 2）：英文语境 ¥ 通常被读作日元 → 英文价格一律 `CN¥`，中文保持 `¥`。
// 数值口径（分/元换算、科学计数法消毒、整数裁剪）仍由 shared 单一实现；本文件只在最外层
// 把货币符号按当前界面语言换掉，禁止在这里重写任何数字格式化逻辑。
export * from '@inkglean/shared'

import {
  formatAddonPrice as formatAddonPriceShared,
  formatYuan as formatYuanShared,
  formatYuanTrimmed as formatYuanTrimmedShared,
  formatYuanValue as formatYuanValueShared
} from '@inkglean/shared'

/**
 * 当前界面的货币符号：
 * - 中文（zh-CN，默认）→ `¥`
 * - 英文（en）→ `CN¥`
 *
 * 判定源是 `<html lang>`：i18n 初始化与 setLocale 都会同步写它（见 src/i18n/index.ts），
 * 不 import i18n 单例，避免测试里 mock i18n 时把纯工具拖进 mock 形状问题。
 */
export function currencySymbol(): '¥' | 'CN¥' {
  const lang = typeof document === 'undefined' ? '' : document.documentElement.lang
  return lang.toLowerCase().startsWith('en') ? 'CN¥' : '¥'
}

/** 把 shared 输出里的 `¥` 前缀换成当前语言符号（`+20%` 这类无货币符号的形态原样返回） */
function localizeCurrency(text: string): string {
  if (currencySymbol() === '¥') return text
  return text.replace(/¥/g, 'CN¥')
}

/** 金额分 → 「¥元 / CN¥元」字符串（¥ 前缀 + 两位小数，负数形态 ¥-12.00 不变） */
export function formatYuan(cents: number | string | null | undefined): string {
  return localizeCurrency(formatYuanShared(cents))
}

/** 元源金额 → 符号 + 整数裁剪（整数不带小数，非整数两位小数） */
export function formatYuanValue(yuan: number | string | null | undefined): string {
  return localizeCurrency(formatYuanValueShared(yuan))
}

/** 金额分 → 符号 + 整数裁剪（¥80 / ¥80.50；英文 CN¥80 / CN¥80.50） */
export function formatYuanTrimmed(cents: number | string | null | undefined): string {
  return localizeCurrency(formatYuanTrimmedShared(cents))
}

/** 增项价格展示文本（¥N / ¥N/单位 / +N%；英文语境只换货币符号） */
export function formatAddonPrice(
  price: number | string | null | undefined,
  priceMode: string | null | undefined,
  options: { controlType?: string | null, unitLabel?: string } = {}
): string {
  return localizeCurrency(formatAddonPriceShared(price, priceMode, options))
}
