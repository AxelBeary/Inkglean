// setLocale('en') 在英文词条 chunk 加载失败时必须保持中文（不切 locale、不落盘）。
// 回归背景（2026-12-08 深调 m6）：ensureEn 失败返回 null，原实现照样 locale='en' + localStorage 持久化，
// 结果中文界面配 CN¥ 货币符号、html lang=en，刷新后仍是假英文。
import { describe, it, expect, vi } from 'vitest'

const fail = vi.hoisted(() => ({ shouldFail: true }))

vi.mock('../../locales/en', () => {
  if (fail.shouldFail) throw new Error('en chunk load failed')
  return { default: { common: { ok: 'OK' } } }
})

describe('setLocale 失败回落', () => {
  it('en 词条加载失败 → 保持 zh-CN，不写 localStorage', async () => {
    Object.defineProperty(navigator, 'language', { value: 'zh-CN', configurable: true })
    localStorage.clear()
    const { i18n, setLocale } = await import('../index')
    expect(i18n.global.locale.value).toBe('zh-CN')

    await setLocale('en')

    expect(i18n.global.locale.value).toBe('zh-CN')
    expect(localStorage.getItem('huiyue-locale')).toBeNull()
    expect(document.documentElement.lang).toBe('zh-CN')
  })
})
