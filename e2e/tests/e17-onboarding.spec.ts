import { test, expect } from '../fixtures/auth.js'
import { seedShowcase, showcaseDatabase, type ShowcaseSeed } from '../fixtures/showcase.js'
import { E2E_BASE_URL, E2E_HOST } from '../../playwright.config.js'
import { apiLogin } from '../global-setup.js'

let seed: ShowcaseSeed
test.beforeAll(async () => { seed = await seedShowcase() })
test.afterAll(() => seed?.cleanup())

test('E17 新画师跳过、重进、恢复无偿单，继续录入正价单，离页不复活旧单', async ({ page }) => {
  test.setTimeout(60_000)
  const token = await apiLogin(E2E_BASE_URL, seed.newArtistQq)
  await page.context().addCookies([{ name: 'artist_token', value: token, domain: E2E_HOST, path: '/', httpOnly: true, sameSite: 'Lax' }])
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => {
    localStorage.setItem('artist_logged_in', '1')
    localStorage.setItem('huiyue-locale', 'zh-CN')
  })
  let posts = 0
  page.on('request', req => {
    if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/artist/orders/manual') posts++
  })
  const draft = () => page.evaluate(() => localStorage.getItem('huiyue_manual_order_draft_req045new'))
  await page.goto('/dashboard')
  await expect(page.locator('.onboarding-card h2')).toContainText('REQ045 新画师')
  await page.locator('.ob-skip').click()
  await expect(page.locator('.onboarding-card')).toHaveCount(0)
  await page.reload()
  await page.locator('.ob-record').click()
  await expect(page.locator('.tour-layer')).toHaveCount(0)
  const qq = page.locator('.mo-client-field input').first()
  const name = page.locator('.mo-client-field input').last()
  const desc = page.locator('.mo-grid textarea').first()
  await qq.fill('9550011')
  await name.fill('测试客户甲')
  await desc.fill('测试插图')
  const mobilePrice = page.locator('.mo-mobile-price')
  await mobilePrice.click()
  await page.locator('.mo-mobile-free .el-switch').click()
  await expect(page.locator('.mo-mobile-final .mo-free-state')).toBeVisible()
  await expect.poll(draft).toContain('"freeOrder":true')
  await page.reload()
  await page.getByRole('button', { name: '恢复', exact: true }).click()
  await expect(qq).toHaveValue('9550011')
  await expect(name).toHaveValue('测试客户甲')
  await expect(desc).toHaveValue('测试插图')
  await expect(page.locator('.mo-mobile-total')).toHaveText('本单无偿')
  await page.locator('.mo-mobile-submit').click()
  await page.getByRole('button', { name: '继续录入' }).click()
  await expect(qq).toHaveValue('')
  await expect(page.locator('.mo-free-state')).toHaveCount(0)
  expect(await draft()).toBeNull()
  expect(posts).toBe(1)
  await qq.fill('9550022')
  await name.fill('测试客户乙')
  await desc.fill('第二单')
  if (await mobilePrice.getAttribute('aria-expanded') === 'false') await mobilePrice.click()
  const price = page.locator('.mo-mobile-final input')
  await price.fill('120')
  await price.blur()
  await page.locator('.mo-mobile-submit').click()
  await page.getByRole('button', { name: '查看排期', exact: true }).click()
  await expect(page.locator('.queue-view-tabs')).toBeVisible()
  await page.locator('.workspace-link').click()
  await page.locator('.ob-record').click()
  await page.reload()
  await expect(qq).toHaveValue('')
  await expect(page.locator('.el-message-box')).toHaveCount(0)
  expect(await draft()).toBeNull()
  expect(posts).toBe(2)
  const { db } = showcaseDatabase()
  try {
    expect(db.prepare("SELECT client_qq, final_price_cents, artists.status FROM orders JOIN artists ON artists.id = orders.artist_id WHERE artists.subdomain='req045new' ORDER BY orders.id").all()).toEqual([
      { client_qq: '9550011', final_price_cents: null, status: 'hidden' },
      { client_qq: '9550022', final_price_cents: 12000, status: 'hidden' }
    ])
  } finally { db.close() }
})

test('E17 老用户首次进入按偏好跳转，主动返回工作台可重看帮助', async ({ artistPage: page }) => {
  const { db } = showcaseDatabase()
  const prior = db.prepare("SELECT dashboard_default_panel, onboarding_dismissed_at FROM artists WHERE subdomain='alice'").get() as {
    dashboard_default_panel: string | null
    onboarding_dismissed_at: string | null
  }
  try {
    db.prepare("UPDATE artists SET dashboard_default_panel='orders', onboarding_dismissed_at=datetime('now') WHERE subdomain='alice'").run()
    await page.goto('/dashboard')
    await expect(page.locator('.ol-search')).toBeVisible()
    await page.locator('.workspace-link').click()
    await expect(page.locator('.greeting-note')).toBeVisible()
    await expect(page.locator('.onboarding-card, .tour-layer')).toHaveCount(0)
    await page.locator('.tour-help').click()
    await expect(page.locator('.tour-bubble')).toBeVisible()
    await expect(page).toHaveURL(/\/dashboard$/)
    await page.locator('.tour-btn--ghost').first().click()
    await expect(page.locator('.tour-layer')).toHaveCount(0)
  } finally {
    db.prepare("UPDATE artists SET dashboard_default_panel=?, onboarding_dismissed_at=? WHERE subdomain='alice'").run(prior.dashboard_default_panel, prior.onboarding_dismissed_at)
    db.close()
  }
})
