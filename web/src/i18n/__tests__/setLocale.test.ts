// setLocale('en') 在英文词条 chunk 加载失败时必须保持中文（不切 locale、不落盘）。
// 回归背景（2026-12-08 深调 m6）：ensureEn 失败返回 null，原实现照样 locale='en' + localStorage 持久化，
// 结果中文界面配 CN¥ 货币符号、html lang=en，刷新后仍是假英文。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { flushPromises } from '@vue/test-utils'

vi.mock('../../locales/en', () => {
  throw new Error('en chunk load failed')
})

beforeEach(() => {
  // i18n/index 有模块级副作用（detectLocale / 首访预载），每条用例重新求值
  vi.resetModules()
  localStorage.clear()
  document.documentElement.lang = ''
})

describe('setLocale 失败回落', () => {
  it('en 词条加载失败 → 保持 zh-CN，不写 localStorage', async () => {
    Object.defineProperty(navigator, 'language', { value: 'zh-CN', configurable: true })
    const { i18n, setLocale } = await import('../index')
    expect(i18n.global.locale.value).toBe('zh-CN')

    await setLocale('en')

    expect(i18n.global.locale.value).toBe('zh-CN')
    expect(localStorage.getItem('huiyue-locale')).toBeNull()
    expect(document.documentElement.lang).toBe('zh-CN')
  })

  it('首访预载 en 失败（存储里是 en）→ 运行态回落 zh-CN、html lang=zh-CN，存储保留以便下次重试（审计 M-C）', async () => {
    Object.defineProperty(navigator, 'language', { value: 'en-US', configurable: true })
    localStorage.setItem('huiyue-locale', 'en')
    const { i18n } = await import('../index')
    await flushPromises()

    expect(i18n.global.locale.value).toBe('zh-CN')
    expect(document.documentElement.lang).toBe('zh-CN')
    expect(localStorage.getItem('huiyue-locale')).toBe('en')
  })
})
