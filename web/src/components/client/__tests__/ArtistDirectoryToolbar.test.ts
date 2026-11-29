// B5 工具栏：300ms 防抖 + 输入法 composition（中文输入法下不能被 URL 写入打断）
// 锁五条：
//  ① 连续输入只在停下 300ms 后发一次 apply；
//  ② composition 期间**一次都不发**，compositionend 立刻发一次（用末值）；
//  ③ 回车立即 apply（绕过防抖），不产生重复的迟到 apply；
//  ④ 「/」聚焦搜索，焦点已在输入框/文本域时不再抢；
//  ⑤ 「×」清空并 focus 回输入框。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import zhCN from '../../../locales/zh-CN'
import en from '../../../locales/en'
import ArtistDirectoryToolbar from '../ArtistDirectoryToolbar.vue'
import type { StatusChip } from '../artist-directory.types'

function realI18n(locale: 'zh-CN' | 'en' = 'zh-CN') {
  return createI18n({ legacy: false, locale, fallbackLocale: 'zh-CN', messages: { 'zh-CN': zhCN, en } })
}

const CHIPS: StatusChip[] = [
  { id: 'all', label: '全部', n: 3, active: true },
  { id: 'open', label: '可约稿', n: 2, active: false },
  { id: 'full', label: '已排满', n: 1, active: false },
  { id: 'break', label: '休息中', n: 0, active: false }
]

function mountToolbar(modelValue = '') {
  return mount(ArtistDirectoryToolbar, {
    props: { modelValue, chips: CHIPS },
    global: { plugins: [realI18n()] }
  })
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('300ms 防抖', () => {
  it('连打三次只发一次 apply，且是最后的值', async () => {
    const w = mountToolbar()
    const input = w.find('input')
    await input.setValue('墨')
    await input.setValue('墨白')
    await input.setValue('墨白画')
    expect(w.emitted('update:modelValue')).toBeTruthy()
    expect(w.emitted('apply')).toBeUndefined()

    vi.advanceTimersByTime(299)
    expect(w.emitted('apply')).toBeUndefined()
    vi.advanceTimersByTime(1)
    const applied = w.emitted('apply') as unknown[][]
    expect(applied).toHaveLength(1)
    expect(applied[0][0]).toBe('墨白画')
  })

  it('输入停 300ms 前清空计时器：后续不再补发', async () => {
    const w = mountToolbar()
    const input = w.find('input')
    await input.setValue('a')
    vi.advanceTimersByTime(100)
    await input.setValue('ab')
    vi.advanceTimersByTime(300)
    expect(w.emitted('apply')).toHaveLength(1)
  })
})

describe('输入法 composition（中文打字不能被打断）', () => {
  it('拼写期间一次 apply 都不发', async () => {
    const w = mountToolbar()
    const input = w.find('input')
    await input.trigger('compositionstart')
    await input.setValue('mo')
    vi.advanceTimersByTime(1000)
    expect(w.emitted('apply')).toBeUndefined()
  })

  it('compositionend 立即发一次，值是 candidate 上屏后的末值', async () => {
    const w = mountToolbar()
    const input = w.find('input')
    await input.trigger('compositionstart')
    const el = input.element as HTMLInputElement
    el.value = '墨白'
    await input.trigger('compositionend')
    // 不等 300ms：compositionend 当场发
    const applied = w.emitted('apply') as unknown[][]
    expect(applied).toHaveLength(1)
    expect(applied[0][0]).toBe('墨白')
    // 且不会在 300ms 后再补发一次（重复写 URL）
    vi.advanceTimersByTime(500)
    expect(w.emitted('apply')).toHaveLength(1)
  })

  it('composition 期间敲的回车不会提前发（还在拼写）', async () => {
    const w = mountToolbar()
    const input = w.find('input')
    await input.trigger('compositionstart')
    await input.setValue('mo')
    vi.advanceTimersByTime(1000)
    expect(w.emitted('apply')).toBeUndefined()
  })
})

describe('回车立即搜索', () => {
  it('submit 触发 apply，绕过防抖', async () => {
    const w = mountToolbar('墨白')
    await w.find('form').trigger('submit')
    const applied = w.emitted('apply') as unknown[][]
    expect(applied).toHaveLength(1)
    expect(applied[0][0]).toBe('墨白')
    // 之前排的防抖被清掉，不会再来一次
    vi.advanceTimersByTime(500)
    expect(w.emitted('apply')).toHaveLength(1)
  })
})

describe('「/」聚焦搜索', () => {
  it('页面上按 / 聚焦输入框，并阻止默认行为', async () => {
    const w = mountToolbar()
    const input = w.find('input').element as HTMLInputElement
    const focusSpy = vi.spyOn(input, 'focus')
    const ev = new KeyboardEvent('keydown', { key: '/', cancelable: true })
    document.dispatchEvent(ev)
    expect(focusSpy).toHaveBeenCalled()
    expect(ev.defaultPrevented).toBe(true)
  })

  it('焦点已在输入框里时按 / 不抢（要能正常打出斜杠）', async () => {
    const w = mountToolbar()
    const input = w.find('input').element as HTMLInputElement
    input.focus()
    const focusSpy = vi.spyOn(input, 'focus')
    const ev = new KeyboardEvent('keydown', { key: '/', cancelable: true, bubbles: true })
    input.dispatchEvent(ev)
    expect(focusSpy).not.toHaveBeenCalled()
    expect(ev.defaultPrevented).toBe(false)
  })

  it('带 Ctrl/⌘ 的组合键不抢', async () => {
    const w = mountToolbar()
    const input = w.find('input').element as HTMLInputElement
    const focusSpy = vi.spyOn(input, 'focus')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '/', ctrlKey: true, cancelable: true }))
    expect(focusSpy).not.toHaveBeenCalled()
  })
})

describe('清除与 chip', () => {
  it('有内容时显示「×」，点击后清空 modelValue + 发 clear，并 focus 回输入框', async () => {
    const w = mountToolbar('墨白')
    const clear = w.find('.tb-clear')
    expect(clear.exists()).toBe(true)
    const input = w.find('input').element as HTMLInputElement
    const focusSpy = vi.spyOn(input, 'focus')
    await clear.trigger('click')
    const updates = w.emitted('update:modelValue') as unknown[][]
    expect(updates.at(-1)?.[0]).toBe('')
    expect(w.emitted('clear')).toHaveLength(1)
    expect(focusSpy).toHaveBeenCalled()
  })

  it('空内容时不显示「×」（避免一个永远无用的按钮）', () => {
    const w = mountToolbar('')
    expect(w.find('.tb-clear').exists()).toBe(false)
    expect(w.find('.tb-kbd').exists()).toBe(true)
  })

  it('点 chip 发 selectStatus，且当前项 aria-pressed=true', async () => {
    const w = mountToolbar()
    const chips = w.findAll('.tb-chip')
    expect(chips).toHaveLength(4)
    expect(chips[0].attributes('aria-pressed')).toBe('true')
    expect(chips[1].attributes('aria-pressed')).toBe('false')
    await chips[1].trigger('click')
    expect(w.emitted('selectStatus')?.[0]).toEqual(['open'])
  })

  it('chip 上带各状态计数', () => {
    const w = mountToolbar()
    const nums = w.findAll('.tb-chip-n').map(n => n.text())
    expect(nums).toEqual(['3', '2', '1', '0'])
  })
})

describe('搜索框属性（手机端回退相关）', () => {
  it('enterKeyHint=search、autocomplete=off、type=search', () => {
    const w = mountToolbar()
    const input = w.find('input')
    expect(input.attributes('enterkeyhint')).toBe('search')
    expect(input.attributes('autocomplete')).toBe('off')
    expect(input.attributes('type')).toBe('search')
  })

  it('en 下占位符取英文词条', () => {
    const w = mount(ArtistDirectoryToolbar, {
      props: { modelValue: '', chips: CHIPS },
      global: { plugins: [realI18n('en')] }
    })
    expect(w.find('input').attributes('placeholder')).toBe(en.artists.searchPlaceholder)
  })
})
