import { test, expect } from '../fixtures/auth.js'

test('从后台直达后断网，旧 Cookie 仍在也能安全返回登录表单', async ({ artistPage: page }) => {
  await page.goto('/account')
  await expect(page.getByRole('heading', { name: '账号与安全' })).toBeVisible()
  const context = page.context()
  await context.setOffline(true)
  try {
    await page.getByRole('button', { name: '退出登录' }).click()
    const actions = page.getByRole('main').getByRole('button')
    await expect(actions).toHaveCount(2)
    const centers = await actions.evaluateAll(buttons => buttons.map(button => {
      const bounds = button.getBoundingClientRect()
      return bounds.x + bounds.width / 2
    }))
    expect(centers[1]).toBe(centers[0])
    await page.getByRole('button', { name: '我已了解，返回登录' }).click()
    await expect(page.locator('#login-qq')).toBeVisible()
    await expect(page).toHaveURL(/\/login$/)
    expect((await context.cookies()).some(cookie => cookie.name === 'artist_token')).toBe(true)
    expect(await page.evaluate(() => localStorage.getItem('artist_logged_in'))).toBeNull()
  } finally {
    await context.setOffline(false)
  }

  // 重新直访后台，相当于刷新旧书签；夹具还会写回旧的本地登录标记。
  const probes: string[] = []
  page.on('request', req => { if (req.url().endsWith('/api/auth/me')) probes.push(req.url()) })
  await page.goto('/account')
  await expect(page.getByRole('button', { name: '重试退出' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '账号与安全' })).toHaveCount(0)
  await page.getByRole('button', { name: '我已了解，返回登录' }).click()
  await expect(page.locator('#login-qq')).toBeVisible()
  expect(probes).toHaveLength(0)
})
