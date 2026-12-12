import { expect, it } from 'vitest'
import zh from '../../locales/zh-CN'
import en from '../../locales/en'

it('动态列表加载提示在两种语言下均有译文', () => {
  expect(zh.common).toHaveProperty('loading', expect.stringContaining('加载'))
  expect(en.common).toHaveProperty('loading', expect.stringContaining('Loading'))
})
