import { expect, it, vi } from 'vitest'
import zh from '../zh-CN'
import en from '../en'

vi.mock('@inkglean/shared/locales/zh-CN', async importOriginal => {
  const { default: original } = await importOriginal<typeof import('@inkglean/shared/locales/zh-CN')>()
  return { default: { ...original, receipt: { ...original.receipt, title: '共享小票标题' } } }
})

it('共用小票改词会进入 Web 中文，英文和本端确认按钮各自取词', () => {
  expect(zh.receipt.title).toBe('共享小票标题')
  expect(en.receipt.title).toBe('Receipt Printer')
  expect(zh.common.confirm).toBe('确认')
})
