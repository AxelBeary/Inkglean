import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import { env, stdout } from 'node:process'
import { chromium } from '@playwright/test'

const dist = resolve(env.ADMIN_ACTIONS_DIST || '')
if (!existsSync(join(dist, 'index.html'))) throw new Error('Set ADMIN_ACTIONS_DIST to an isolated built web dist')
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon' }
const server = createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url || '/', 'http://localhost').pathname)
  const candidate = resolve(dist, `.${pathname}`)
  const file = candidate.startsWith(dist + sep) && existsSync(candidate) && statSync(candidate).isFile() ? candidate : join(dist, 'index.html')
  res.setHeader('Content-Type', mime[extname(file)] || 'application/octet-stream')
  createReadStream(file).pipe(res)
})
await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen))
const address = server.address()
if (!address || typeof address === 'string') throw new Error('Could not start isolated static server')
const origin = `http://127.0.0.1:${address.port}`
const browser = await chromium.launch({ headless: true })
const report = []
// The sidebar expands above 900px, taking space back from the filters.
const widths = [1440, 768, 390, 360, 899, 900, 901, 960, 1024, 1100, 1152, 1200]
const options = {
  'zh-CN': ['设置站点能力', '站点', '最近 500 条'],
  en: ['Update site capabilities', 'Site', 'Latest 500']
}
try {
  for (const [locale, width] of Object.keys(options).flatMap(lang => widths.map(w => [lang, w]))) {
    const height = ({ 768: 1024, 390: 844, 360: 780 })[width] ?? 900
    const page = await browser.newPage({ viewport: { width, height } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/api/**', route => {
      const url = new URL(route.request().url())
      if (url.pathname.endsWith('/auth/me')) return route.fulfill({ json: { id: 1, name: 'Admin', subdomain: 'admin', isAdmin: true } })
      if (url.pathname.endsWith('/admin-actions')) return route.fulfill({ json: { rows: [{ id: 1, admin_id: 1, action: 'site_capabilities_set', target_type: 'site', target_id: 0, reason: 'fixture', admin_ip: null, created_at: '2026-12-16T01:00:00Z' }], total: 1 } })
      return route.fulfill({ json: { initialized: true, tokenRequired: false } })
    })
    await page.addInitScript(lang => {
      localStorage.setItem('setup_initialized', '1')
      localStorage.setItem('artist_logged_in', '1')
      localStorage.setItem('artist_is_admin', '1')
      localStorage.setItem('huiyue-locale', lang)
    }, locale)
    await page.goto(`${origin}/admin/admin-actions`)
    await page.locator('.admin-actions .filter-controls').waitFor()
    await page.locator('.admin-actions .actions-total').waitFor()
    await page.locator('.admin-actions .el-loading-mask').waitFor({ state: 'detached' })
    // Direct admin entry does not mount ArtistLayout. Exercise its large-font CSS state explicitly.
    if (locale === 'en') await page.evaluate(() => { document.documentElement.dataset.fontSize = '20' })
    await page.evaluate(() => document.fonts.ready)
    const actual = await page.evaluate(() => {
      const text = document.querySelector('.admin-actions .filter-text')
      const controls = document.querySelector('.admin-actions .filter-controls')
      const row = document.querySelector('.admin-actions .row')
      const sidebar = document.querySelector('.sidebar')
      const rect = el => {
        const { x, y, width, height } = el.getBoundingClientRect()
        return { x, y, width, height, visible: el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) }
      }
      return {
        viewport: innerWidth, scrollWidth: document.documentElement.scrollWidth,
        sidebar: rect(sidebar), collapsed: sidebar.classList.contains('sidebar--collapsed'),
        text: rect(text), description: rect(text.querySelector('.desc')), controls: rect(controls),
        controlItems: [...controls.querySelectorAll('.el-select, button')].map(rect),
        row: rect(row), rowOverflow: row.scrollWidth - row.clientWidth,
        controlsText: controls.innerText, buttonFont: getComputedStyle(controls.querySelector('button')).fontSize
      }
    })
    stdout.write(`ADMIN_ACTIONS_LAYOUT ${JSON.stringify({ locale, ...actual })}\n`)
    if (locale === 'en') assert.equal(actual.buttonFont, '20px')
    assert.equal(actual.sidebar.visible, width > 600)
    if (width > 600) {
      assert.equal(actual.collapsed, width <= 900)
      assert(width <= 900 ? actual.sidebar.width < 100 : actual.sidebar.width >= 200)
    }
    assert(actual.text.width >= 200, `${width}px regression: filter explanation width ${actual.text.width}px is under 200px`)
    assert(actual.controls.width >= 240, `${width}px controls width ${actual.controls.width}px is too narrow`)
    assert(actual.scrollWidth <= width, `${width}px page overflows to ${actual.scrollWidth}px`)
    assert(actual.description.visible && actual.description.width >= 200 && actual.description.height > 0)
    assert(actual.rowOverflow <= 0 && actual.row.x >= actual.sidebar.width && actual.row.x + actual.row.width <= width)
    assert(actual.controlItems.length === 4 && actual.controlItems.every(item =>
      item.visible && item.width > 0 && item.height > 0 && item.x >= 0 && item.x + item.width <= width &&
      item.y >= 0 && item.y + item.height <= height
    ), `${width}px one or more controls are outside the viewport`)
    if (width <= 390) assert(actual.controls.height > 32, `${width}px controls should wrap onto multiple lines`)
    assert.equal(await page.locator('.filter-controls .el-select').count(), 3, `${width}px should retain all three filters`)
    assert(await page.locator('.filter-controls button').isVisible(), `${width}px CSV export must remain visible`)
    for (const [index, name] of options[locale].entries()) {
      await page.locator('.filter-controls .el-select').nth(index).click()
      await page.getByRole('option', { name, exact: true }).waitFor()
      await page.keyboard.press('Escape')
    }
    assert.deepEqual(errors, [])
    report.push(actual)
    await page.close()
  }
} finally {
  await browser.close()
  await new Promise((resolveClose, reject) => server.close(error => error ? reject(error) : resolveClose()))
}
stdout.write(`ADMIN_ACTIONS_LAYOUT_PASS ${report.length}\n`)
