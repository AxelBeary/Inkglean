import { test, expect } from '../fixtures/auth.js'

for (const viewport of [{ width: 667, height: 375 }, { width: 320, height: 568 }]) {
  test('门户切换语言后两侧入口仍可操作 ' + viewport.width + '×' + viewport.height, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.goto('/')
    const toggle = page.locator('.portal-preferences .fab-toggle')
    await expect(toggle).toBeInViewport({ ratio: 1 })
    await toggle.click()
    await page.locator('.portal-preferences .lang-btn').click()
    await page.keyboard.press('Escape')
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')

    const artist = page.getByRole('link', { name: 'Sign in / Sign up', exact: true })
    const browse = page.getByRole('link', { name: 'Browse artists', exact: true })
    await expect(artist).toBeInViewport({ ratio: 1 })
    await expect(browse).toBeInViewport({ ratio: 1 })
    await artist.click({ trial: true })
    await browse.click()
    await expect(page).toHaveURL(/\/artists$/)
    await expect(page.locator('.dir-nav-login')).toBeInViewport({ ratio: 1 })
    await page.locator('.dir-nav .fab-toggle').click()
    await expect(page.locator('.dir-nav .lang-btn')).toBeInViewport({ ratio: 1 })
  })
}
