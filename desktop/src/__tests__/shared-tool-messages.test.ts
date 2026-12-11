import { expect, it, vi } from 'vitest'
import { makeT, zhT } from '../tools/i18n-zh'

vi.mock('@inkglean/shared/locales/zh-CN', async importOriginal => {
  const { default: original } = await importOriginal<typeof import('@inkglean/shared/locales/zh-CN')>()
  return { default: { ...original, priceCard: { ...original.priceCard, contactLine: '共享联系：{contact}' } } }
})

it('共享文案改动可插值，桌面宿主仍可覆盖署名并保留本端用语', () => {
  const key = 'priceCard.contactLine'
  expect(zhT(key, { contact: '星野' })).toBe('共享联系：星野')
  expect(makeT({ [key]: '{contact}画室' })(key, { contact: '星野' })).toBe('星野画室')
  expect(zhT('common.confirm')).toBe('确定')
  expect(zhT('common.save')).toBe('common.save')
})
