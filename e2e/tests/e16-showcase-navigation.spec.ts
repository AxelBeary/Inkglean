import { test, expect } from '../fixtures/auth.js'
import type { Page, Request } from '@playwright/test'
import { seedShowcase, showcaseDatabase, type ShowcaseSeed } from '../fixtures/showcase.js'
import { readTokens } from '../token-store.js'
import { CONSENT_PAYLOAD } from '../fixtures/consent.js'
import { E2E_BASE_URL, E2E_HOST } from '../../playwright.config.js'
import { apiLogin } from '../global-setup.js'

let seed: ShowcaseSeed
test.beforeAll(async () => { seed = await seedShowcase() })
test.afterAll(() => seed?.cleanup())
// Independent journeys share one IP and the real sliding-window limits.
// Space journeys apart without changing rate limits or retrying failed requests.
test.beforeEach(async () => {
  test.setTimeout(45_000)
  await new Promise(resolve => setTimeout(resolve, 12_000))
})

async function visitAndReturn(page: Page) {
  await page.locator('.showcase-nav').getByRole('link', { name: '我的橱窗', exact: true }).click()
  await expect(page.locator('.owner-actions')).toBeVisible()
  await page.locator('.showcase-header').getByRole('link', { name: '工作台', exact: true }).click()
}

function observePrivateTraffic(page: Page) {
  const requests: { path: string; search: string | null; status: string | null }[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    // Verification and logout must stay available while ordinary private calls wait.
    if (url.pathname === '/api/auth/me' || url.pathname === '/api/auth/logout') return
    if (/^\/api\/(?:artist|admin|upload|auth)(?:\/|$)/.test(url.pathname)) {
      requests.push({ path: url.pathname, search: url.searchParams.get('q'), status: url.searchParams.get('status') })
    }
  })
  return requests
}

async function searchAliceOrders(page: Page) {
  // A pre-existing row cannot prove that the debounced search reached the server.
  const searched = page.waitForResponse(response => {
    const url = new URL(response.url())
    return url.pathname === '/api/artist/orders' && url.searchParams.get('q') === 'REQ045'
  })
  await page.locator('.ol-search input').fill('REQ045')
  const response = await searched
  expect(response.status()).toBe(200)
  expect(await response.finished()).toBeNull()
  await expect.poll(() => page.locator('.order-no-link').count()).toBeGreaterThan(0)
}

async function confirmNextOrderFilter(page: Page) {
  const filtered = page.waitForResponse(response => {
    const url = new URL(response.url())
    return url.pathname === '/api/artist/orders' && url.searchParams.get('status') === 'confirmed'
  })
  await page.locator('.filter-bar label').filter({ hasText: '已确认' }).click()
  const response = await filtered
  expect(response.status()).toBe(200)
  expect(await response.finished()).toBeNull()
  await expect(page.getByRole('radio', { name: '已确认', exact: true })).toBeChecked()
}

async function confirmLateResponse(request: Request | undefined, status: number) {
  if (!request) throw new Error('Expected a held request from the previous workbench')
  const response = await request.response()
  if (!response) throw new Error('The held request never received a response')
  expect(response.status()).toBe(status)
  expect(await response.finished()).toBeNull()
}

async function switchToAdmin(page: Page) {
  await page.context().addCookies([{
    name: 'artist_token', value: readTokens().admin, domain: E2E_HOST,
    path: '/', httpOnly: true, sameSite: 'Lax'
  }])
}

async function withPreferenceState(run: () => Promise<void>) {
  const { db } = showcaseDatabase()
  type PreferenceRow = { id: number; quick_actions: string | null; notify_enabled: number; dashboard_default_panel: string | null }
  const previous = db.prepare(`SELECT id, quick_actions, notify_enabled, dashboard_default_panel
    FROM artists WHERE subdomain IN ('alice', 'admin')`).all() as PreferenceRow[]
  try {
    expect(previous).toHaveLength(2)
    db.prepare("UPDATE artists SET quick_actions = NULL WHERE subdomain = 'alice'").run()
    // B already has its own preference, so any queue migration belongs to A's old page.
    db.prepare("UPDATE artists SET quick_actions = ? WHERE subdomain = 'admin'").run('["orders"]')
    await run()
  } finally {
    try {
      for (const row of previous) db.prepare(`UPDATE artists SET quick_actions = ?, notify_enabled = ?,
        dashboard_default_panel = ? WHERE id = ?`).run(row.quick_actions, row.notify_enabled, row.dashboard_default_panel, row.id)
    } finally { db.close() }
  }
}

async function navigateAfterCapability(page: Page, path: string, expected: boolean) {
  const capability = page.waitForResponse(response => new URL(response.url()).pathname === '/api/public/capabilities')
  await page.goto(path)
  const response = await capability
  expect(response.status()).toBe(200)
  expect(await response.json()).toEqual({ directoryEnabled: expected })
  await response.finished()
  await page.evaluate(() => new Promise<void>(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  }))
}

test('E16 订单搜索筛选排序分页及详情来源在互访后恢复', async ({ artistPage: page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(() => localStorage.setItem('inkglean_tour_seen_v1', '1'))
  await page.goto('/orders')
  const search = page.locator('.ol-search input')
  await search.fill('REQ045')
  await page.locator('.filter-bar label').filter({ hasText: '已确认' }).click()
  await expect(page.getByRole('radio', { name: '已确认', exact: true })).toBeChecked()
  const time = page.locator('.el-table__header-wrapper th').filter({ hasText: '下单时间' })
  await time.locator('.ascending').click()
  await expect(page.locator('.el-table__body-wrapper .order-no-link').first()).toBeVisible()
  await Promise.all([
    page.waitForResponse(response => response.url().includes('/api/artist/orders?')
      && new URL(response.url()).searchParams.get('page') === '2' && response.ok()),
    page.locator('.el-pagination .number').filter({ hasText: /^2$/ }).click()
  ])
  await expect(page.locator('.el-loading-mask')).toHaveCount(0)
  const first = await page.locator('.order-no-link').first().textContent()
  await page.evaluate(() => window.scrollTo({ top: 360, behavior: 'instant' }))
  const scroll = await page.evaluate(() => window.scrollY)
  expect(scroll).toBeGreaterThan(100)
  await visitAndReturn(page)
  await expect(page).toHaveURL(/\/orders$/)
  await expect(search).toHaveValue('REQ045')
  await expect(page.getByRole('radio', { name: '已确认', exact: true })).toBeChecked()
  await expect(page.locator('.el-pagination .is-active')).toHaveText('2')
  await expect(page.locator('.order-no-link').first()).toHaveText(first || '')
  await expect(time).toHaveClass(/ascending/)
  await expect.poll(async () => Math.abs(await page.evaluate(() => window.scrollY) - scroll)).toBeLessThanOrEqual(2)
  await page.locator('.order-no-link').first().click()
  await expect(page).toHaveURL(/\/orders\/\d+\?from=orders$/)
  await expect(page.locator('.order-detail')).toBeVisible()
  const detail = page.url()
  await page.evaluate(() => window.scrollTo({ top: 480, behavior: 'instant' }))
  const detailScroll = await page.evaluate(() => window.scrollY)
  expect(detailScroll).toBeGreaterThan(100)
  await visitAndReturn(page)
  await expect(page).toHaveURL(detail)
  await expect(page.locator('.el-page-header__title')).toHaveText('返回订单列表')
  await expect.poll(async () => Math.abs(await page.evaluate(() => window.scrollY) - detailScroll)).toBeLessThanOrEqual(2)
  await page.getByRole('button', { name: '返回订单列表 返回订单列表', exact: true }).click()
  await expect(search).toHaveValue('REQ045')
  await expect(page.locator('.el-pagination .is-active')).toHaveText('2')
})

test('E16 时间条范围筛选和水平位置在互访后恢复', async ({ artistPage: page }) => {
  await page.addInitScript(() => localStorage.setItem('inkglean_tour_seen_v1', '1'))
  await page.goto('/queue')
  await page.locator('.queue-view-tabs > .el-tabs__header').getByRole('tab', { name: '时间条', exact: true }).click()
  await page.locator('.tl:visible label').filter({ hasText: '两周' }).click()
  await page.locator('.tl:visible label').filter({ hasText: /^全部$/ }).click()
  const timeline = page.locator('.tl:visible .tl-scroll')
  await expect(page.locator('.tl:visible .tl-row')).not.toHaveCount(0)
  await timeline.evaluate(el => { el.scrollLeft = 240; el.dispatchEvent(new Event('scroll')) })
  const left = await timeline.evaluate(el => el.scrollLeft)
  expect(left).toBeGreaterThan(0)
  await visitAndReturn(page)
  await expect(page.locator('.tl:visible').getByRole('radio', { name: '两周', exact: true })).toBeChecked()
  await expect(page.locator('.tl:visible').getByRole('radio', { name: '全部', exact: true })).toBeChecked()
  await expect.poll(() => timeline.evaluate(el => el.scrollLeft)).toBeCloseTo(left, 0)
})

test('E16 冷启动身份返回后恢复本人订单枚举偏好', async ({ artistPage: page }) => {
  await page.addInitScript(() => localStorage.setItem('inkglean_tour_seen_v1', '1'))
  await page.goto('/orders')
  await expect(page.locator('.showcase-nav a[href="/artist/alice"]')).toBeVisible()
  await page.locator('.filter-bar label').filter({ hasText: '已确认' }).click()
  await expect(page.getByRole('radio', { name: '已确认', exact: true })).toBeChecked()
  const initialFilters: (string | null)[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.pathname === '/api/artist/orders') initialFilters.push(url.searchParams.get('status'))
  })
  await page.reload()
  await expect(page.locator('.showcase-nav a[href="/artist/alice"]')).toBeVisible()
  await expect(page.getByRole('radio', { name: '已确认', exact: true })).toBeChecked()
  await expect.poll(() => initialFilters.length).toBeGreaterThan(0)
  expect(initialFilters[0]).toBe('confirmed')
})

test('E16 冷启动资料未完成时逛逛仍能返回原订单来源', async ({ artistPage: page }) => {
  await page.addInitScript(() => localStorage.setItem('inkglean_tour_seen_v1', '1'))
  let release: () => void = () => {}
  let signalStarted: () => void = () => {}
  const allowed = new Promise<void>(resolve => { release = resolve })
  const started = new Promise<void>(resolve => { signalStarted = resolve })
  await page.route('**/api/artist/profile', async route => {
    const response = await route.fetch()
    signalStarted()
    await allowed
    await route.fulfill({ response })
  })
  try {
    await page.goto('/orders?status=confirmed')
    await started
    await page.locator('.showcase-nav').getByRole('link', { name: '逛逛', exact: true }).click()
    await expect(page).toHaveURL(/\/artists$/)
  } finally { release() }
  await page.locator('.dir-nav').getByRole('link', { name: '工作台', exact: true }).click()
  await expect(page).toHaveURL(/\/orders\?status=confirmed$/)
  await expect(page.getByRole('radio', { name: '已确认', exact: true })).toBeChecked()
})

test('E16 冷启动身份返回后恢复本人排期视图偏好', async ({ artistPage: page }) => {
  await page.addInitScript(() => localStorage.setItem('inkglean_tour_seen_v1', '1'))
  await page.goto('/queue')
  await expect(page.locator('.showcase-nav a[href="/artist/alice"]')).toBeVisible()
  const tabs = page.locator('.queue-view-tabs > .el-tabs__header')
  await tabs.getByRole('tab', { name: '月历', exact: true }).click()
  await expect(page.locator('.cal:visible')).toBeVisible()
  await page.reload()
  await expect(page.locator('.showcase-nav a[href="/artist/alice"]')).toBeVisible()
  await expect(tabs.getByRole('tab', { name: '月历', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.cal:visible')).toBeVisible()
})

test('E16 公开页期间真实 cookie 换号后先核验并清除旧工作上下文', async ({ artistPage: page }) => {
  await page.addInitScript(() => localStorage.setItem('inkglean_tour_seen_v1', '1'))
  await page.goto('/orders')
  await expect(page.locator('.showcase-nav a[href="/artist/alice"]')).toBeVisible()
  await searchAliceOrders(page)
  await page.locator('.showcase-nav').getByRole('link', { name: '我的橱窗', exact: true }).click()
  await expect(page.locator('.owner-actions')).toBeVisible()
  await page.context().addCookies([{
    name: 'artist_token', value: readTokens().admin, domain: E2E_HOST,
    path: '/', httpOnly: true, sameSite: 'Lax'
  }])
  const pendingTraffic = observePrivateTraffic(page)
  const oldSearchRequests: string[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.pathname === '/api/artist/orders' && url.searchParams.get('q') === 'REQ045') {
      oldSearchRequests.push(url.pathname)
    }
  })
  let release: () => void = () => {}
  let signalStarted: () => void = () => {}
  const allowed = new Promise<void>(resolve => { release = resolve })
  const started = new Promise<void>(resolve => { signalStarted = resolve })
  await page.route('**/api/auth/me', async route => {
    const response = await route.fetch()
    signalStarted()
    await allowed
    await route.fulfill({ response })
  })
  try {
    await page.locator('.showcase-header').getByRole('link', { name: '工作台', exact: true }).click()
    await started
    await expect(page.locator('.ol-search input')).toHaveCount(0)
    await expect(page.locator('.showcase-nav a[href="/artist/alice"]')).toHaveCount(0)
    expect(pendingTraffic).toEqual([])
  } finally { release() }
  await expect(page.locator('.showcase-nav a[href="/artist/admin"]')).toBeVisible()
  await expect(page.locator('.showcase-nav a[href="/artist/alice"]')).toHaveCount(0)
  if (await page.locator('.ol-search input').count()) {
    await expect(page.locator('.ol-search input')).not.toHaveValue('REQ045')
  } else {
    await expect(page).toHaveURL(/\/dashboard$/)
  }
  expect(oldSearchRequests).toEqual([])
})

test('E16 会话校验暂时失败时可用键盘重试且私有页面等待核验', async ({ artistPage: page }) => {
  let attempts = 0
  let release: () => void = () => {}
  let signalStarted: () => void = () => {}
  const allowed = new Promise<void>(resolve => { release = resolve })
  const started = new Promise<void>(resolve => { signalStarted = resolve })
  const privateRequests = observePrivateTraffic(page)
  await page.route('**/api/auth/me', async route => {
    attempts++
    if (attempts === 1) {
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ message: 'Isolated verification failure' }) })
      return
    }
    const response = await route.fetch()
    signalStarted()
    await allowed
    await route.fulfill({ response })
  })
  try {
    await page.goto('/orders')
    const retry = page.locator('.session-verification-retry')
    await expect(page.locator('.session-verification-error')).toBeVisible()
    await expect(retry).toBeEnabled()
    await expect(page.locator('.ol-search input')).toHaveCount(0)
    await expect(page.locator('.showcase-nav')).toHaveCount(0)
    expect(privateRequests).toEqual([])
    expect(attempts).toBe(1)
    await retry.focus()
    await page.keyboard.press('Enter')
    await started
    await expect(retry).toBeDisabled()
    await page.keyboard.press('Enter')
    expect(attempts).toBe(2)
    expect(privateRequests).toEqual([])
  } finally { release() }
  await expect(page.locator('.showcase-nav a[href="/artist/alice"]')).toBeVisible()
  await expect(page.locator('.ol-search input')).toBeVisible()
  await expect(page.locator('.session-verification-error')).toHaveCount(0)
  // Keep positive controls for the page, identity profile and both badge polls.
  await expect.poll(() => privateRequests.some(request => request.path === '/api/artist/orders')).toBe(true)
  await expect.poll(() => privateRequests.some(request => request.path === '/api/artist/profile')).toBe(true)
  await expect.poll(() => privateRequests.some(request => request.path === '/api/artist/stats')).toBe(true)
  await expect.poll(() => privateRequests.some(request => request.path === '/api/artist/messages')).toBe(true)
  expect(attempts).toBe(2)
})

test('E16 冷启动旧账号枚举偏好不会进入换号后的首个订单请求', async ({ artistPage: page }) => {
  const identity = await page.request.get('/api/auth/me')
  expect(identity.status()).toBe(200)
  const previous = await identity.json() as { id: number; subdomain: string }
  expect(previous.subdomain).toBe('alice')
  await page.addInitScript(id => {
    localStorage.setItem('inkglean_tour_seen_v1', '1')
    localStorage.setItem(`orderlist_filter_memory:${id}`, JSON.stringify({ filter: 'confirmed', composite: '' }))
  }, previous.id)
  let release: () => void = () => {}
  const allowed = new Promise<void>(resolve => { release = resolve })
  let generated = false
  await page.route('**/api/auth/me', async route => {
    const response = await route.fetch()
    expect((await response.json() as { subdomain: string }).subdomain).toBe('alice')
    generated = true
    await allowed
    await route.fulfill({ response })
  }, { times: 1 })
  const privateRequests = observePrivateTraffic(page)
  try {
    await page.goto('/orders')
    await expect.poll(() => generated).toBe(true)
    await expect(page.locator('.ol-search input')).toHaveCount(0)
    expect(privateRequests).toEqual([])
    await switchToAdmin(page)
  } finally { release() }
  await expect(page.locator('.showcase-nav a[href="/artist/admin"]')).toBeVisible()
  await expect(page.getByRole('radio', { name: '全部', exact: true })).toBeChecked()
  await expect.poll(() => privateRequests.some(request => request.path === '/api/artist/orders')).toBe(true)
  const orders = privateRequests.filter(request => request.path === '/api/artist/orders')
  expect(orders[0].status).toBeNull()
  expect(orders.every(request => request.status === null && request.search === null)).toBe(true)
})

test('E16 已生成旧身份响应后 cookie 换号不会发送旧搜索条件', async ({ artistPage: page }) => {
  await page.addInitScript(() => localStorage.setItem('inkglean_tour_seen_v1', '1'))
  await page.goto('/orders')
  await expect(page.locator('.showcase-nav a[href="/artist/alice"]')).toBeVisible()
  await searchAliceOrders(page)
  await page.locator('.showcase-nav').getByRole('link', { name: '我的橱窗', exact: true }).click()
  await expect(page.locator('.owner-actions')).toBeVisible()
  let release: () => void = () => {}
  const allowed = new Promise<void>(resolve => { release = resolve })
  let generated = false
  await page.route('**/api/auth/me', async route => {
    const response = await route.fetch()
    expect((await response.json() as { subdomain: string }).subdomain).toBe('alice')
    generated = true
    await allowed
    await route.fulfill({ response })
  }, { times: 1 })
  const privateRequests = observePrivateTraffic(page)
  try {
    await page.locator('.showcase-header').getByRole('link', { name: '工作台', exact: true }).click()
    await expect.poll(() => generated).toBe(true)
    await expect(page.locator('.ol-search input')).toHaveCount(0)
    expect(privateRequests).toEqual([])
    // The held response was produced with A's real cookie before B replaces it.
    await switchToAdmin(page)
  } finally { release() }
  await expect(page.locator('.showcase-nav a[href="/artist/admin"]')).toBeVisible()
  await expect(page.locator('.ol-search input')).toHaveValue('')
  await expect.poll(() => privateRequests.some(request => request.path === '/api/artist/orders')).toBe(true)
  await confirmNextOrderFilter(page)
  const orderSearches = privateRequests.filter(request => request.path === '/api/artist/orders').map(request => request.search)
  expect(orderSearches.length).toBeGreaterThanOrEqual(2)
  expect(orderSearches[0]).toBeNull()
  expect(orderSearches.every(search => search === null)).toBe(true)
})

for (const changed of [false, true]) {
  test(`E16 已核验工作台重新激活后${changed ? '换号清空' : '同号保留'}搜索`, async ({ artistPage: page }) => {
    await page.addInitScript(() => localStorage.setItem('inkglean_tour_seen_v1', '1'))
    await page.goto('/orders')
    await expect(page.locator('.showcase-nav a[href="/artist/alice"]')).toBeVisible()
    await searchAliceOrders(page)
    await visitAndReturn(page)
    await expect(page.locator('.ol-search input')).toHaveValue('REQ045')
    const privateRequests = observePrivateTraffic(page)
    let release: () => void = () => {}
    const allowed = new Promise<void>(resolve => { release = resolve })
    let generated = false
    await page.route('**/api/auth/me', async route => {
      const response = await route.fetch()
      generated = true
      await allowed
      await route.fulfill({ response })
    }, { times: 1 })
    try {
      if (changed) await switchToAdmin(page)
      // This is a dispatched lifecycle event. Native tab visibility is a separate manual check.
      expect(await page.evaluate(() => document.visibilityState)).toBe('visible')
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
      await expect.poll(() => generated).toBe(true)
      await expect(page.locator('.ol-search input')).toHaveCount(0)
      expect(privateRequests).toEqual([])
    } finally { release() }
    await expect(page.locator(`.showcase-nav a[href="/artist/${changed ? 'admin' : 'alice'}"]`)).toBeVisible()
    await expect(page.locator('.ol-search input')).toHaveValue(changed ? '' : 'REQ045')
    await expect.poll(() => privateRequests.some(request => request.path === '/api/artist/orders')).toBe(true)
    await confirmNextOrderFilter(page)
    const orderSearches = privateRequests.filter(request => request.path === '/api/artist/orders').map(request => request.search)
    expect(orderSearches.length).toBeGreaterThanOrEqual(2)
    expect(orderSearches.every(search => search === (changed ? null : 'REQ045'))).toBe(true)
  })
}

for (const lateStatus of [200, 401]) {
  test(`E16 新身份核验完成后旧资料迟到 ${lateStatus} 保持新会话`, async ({ artistPage: page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.addInitScript(() => localStorage.setItem('inkglean_tour_seen_v1', '1'))
    const initialProfile = page.waitForResponse(response => new URL(response.url()).pathname === '/api/artist/profile' && response.ok())
    await page.goto('/orders')
    await initialProfile
    await expect(page.locator('.showcase-nav a[href="/artist/alice"]')).toBeVisible()
    let release: () => void = () => {}
    const allowed = new Promise<void>(resolve => { release = resolve })
    let generated = false
    let heldRequest: Request | undefined
    await page.route('**/api/artist/profile', async route => {
      heldRequest = route.request()
      const response = await route.fetch()
      expect((await response.json() as { subdomain: string }).subdomain).toBe('alice')
      generated = true
      await allowed
      if (lateStatus === 200) await route.fulfill({ response })
      else await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'SESSION_EXPIRED', error: 'Isolated old-session response' }) })
    }, { times: 1 })
    try {
      // QueueBoard refreshes the profile through the actual store and HTTP path.
      await page.locator('.sidebar a[href="/queue"]').click()
      await expect.poll(() => generated).toBe(true)
      await page.locator('.showcase-nav').getByRole('link', { name: '我的橱窗', exact: true }).click()
      await expect(page.locator('.owner-actions')).toBeVisible()
      await switchToAdmin(page)
      const newProfile = page.waitForResponse(response => new URL(response.url()).pathname === '/api/artist/profile' && response.ok())
      await page.locator('.showcase-header').getByRole('link', { name: '工作台', exact: true }).click()
      const response = await newProfile
      expect((await response.json() as { subdomain: string }).subdomain).toBe('admin')
      await response.finished()
      await expect(page.locator('.showcase-nav a[href="/artist/admin"]')).toBeVisible()
      await expect(page.locator('.queue-view-tabs')).toBeVisible()
    } finally { release() }
    await confirmLateResponse(heldRequest, lateStatus)
    await page.waitForLoadState('networkidle')
    await expect(page.locator('.showcase-nav a[href="/artist/admin"]')).toBeVisible()
    await expect(page).toHaveURL(/\/queue$/)
    expect(await page.evaluate(() => localStorage.getItem('artist_logged_in'))).toBe('1')
    await expect(page.locator('.showcase-nav a[href="/artist/alice"]')).toHaveCount(0)
  })
}

for (const lateStatus of [200, 401]) {
  test(`E16 新身份核验完成后旧统计迟到 ${lateStatus} 保持新会话`, async ({ artistPage: page }) => {
    await page.addInitScript(() => localStorage.setItem('inkglean_tour_seen_v1', '1'))
    let release: () => void = () => {}
    const allowed = new Promise<void>(resolve => { release = resolve })
    let generated = false
    let heldRequest: Request | undefined
    await page.route('**/api/artist/stats', async route => {
      heldRequest = route.request()
      const response = await route.fetch()
      expect(response.status()).toBe(200)
      generated = true
      await allowed
      if (lateStatus === 200) await route.fulfill({ response })
      else await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'SESSION_EXPIRED', error: 'Isolated old-session response' }) })
    }, { times: 1 })
    try {
      // The layout starts this private request after A's actual session verification.
      await page.goto('/orders')
      await expect(page.locator('.showcase-nav a[href="/artist/alice"]')).toBeVisible()
      await expect.poll(() => generated).toBe(true)
      await page.locator('.showcase-nav').getByRole('link', { name: '我的橱窗', exact: true }).click()
      await expect(page.locator('.owner-actions')).toBeVisible()
      await switchToAdmin(page)
      const newProfile = page.waitForResponse(response => new URL(response.url()).pathname === '/api/artist/profile' && response.ok())
      await page.locator('.showcase-header').getByRole('link', { name: '工作台', exact: true }).click()
      const response = await newProfile
      expect((await response.json() as { subdomain: string }).subdomain).toBe('admin')
      await response.finished()
      await expect(page.locator('.showcase-nav a[href="/artist/admin"]')).toBeVisible()
      await expect(page.locator('.ol-search input')).toBeVisible()
    } finally { release() }
    await confirmLateResponse(heldRequest, lateStatus)
    await page.waitForLoadState('networkidle')
    await expect(page.locator('.showcase-nav a[href="/artist/admin"]')).toBeVisible()
    await expect(page).toHaveURL(/\/orders$/)
    expect(await page.evaluate(() => localStorage.getItem('artist_logged_in'))).toBe('1')
    await expect(page.locator('.showcase-nav a[href="/artist/alice"]')).toHaveCount(0)
  })
}

test('E16 当前会话统计返回真实鉴权失败仍退出登录', async ({ artistPage: page }) => {
  await page.addInitScript(() => localStorage.setItem('inkglean_tour_seen_v1', '1'))
  let statsRequests = 0
  await page.route('**/api/artist/stats', async route => {
    statsRequests++
    await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'SESSION_EXPIRED', error: 'Isolated current-session response' }) })
  })
  await page.goto('/orders')
  await expect(page).toHaveURL(/\/login$/)
  expect(statsRequests).toBeGreaterThan(0)
  expect(await page.evaluate(() => localStorage.getItem('artist_logged_in'))).toBeNull()
  await expect(page.locator('.showcase-nav')).toHaveCount(0)
})

for (const scenario of ['normal', 'same', 'changed'] as const) {
  test(`E16 偏好页真实自动保存${{ normal: '正控', same: '等待同号核验', changed: '换号丢弃旧载荷' }[scenario]}`, async ({ artistPage: page }) => {
    await withPreferenceState(async () => {
      await page.addInitScript(() => {
        localStorage.setItem('inkglean_tour_seen_v1', '1')
        localStorage.setItem('huiyue_quick_actions', '["queue"]')
      })
      const writes: { path: string; payload: unknown }[] = []
      page.on('request', request => {
        const path = new URL(request.url()).pathname
        if (path === '/api/artist/profile' && request.method() === 'PUT') {
          writes.push({ path, payload: request.postDataJSON() })
        }
      })
      let releaseInitial: () => void = () => {}
      let releaseIdentity: () => void = () => {}
      const initialAllowed = new Promise<void>(resolve => { releaseInitial = resolve })
      const identityAllowed = new Promise<void>(resolve => { releaseIdentity = resolve })
      let initial = true
      let profilesGenerated = 0
      let identityGenerated = false
      await page.route('**/api/artist/profile', async route => {
        if (route.request().method() !== 'GET' || !initial) return route.continue()
        const response = await route.fetch()
        expect(response.status()).toBe(200)
        expect((await response.json() as { subdomain: string }).subdomain).toBe('alice')
        profilesGenerated++
        await initialAllowed
        await route.fulfill({ response })
      })
      try {
        await page.goto('/preferences')
        await expect(page.locator('.showcase-nav a[href="/artist/alice"]')).toBeVisible()
        await expect(page.locator('.pref-page')).toBeVisible()
        await expect.poll(() => profilesGenerated).toBeGreaterThanOrEqual(2)
        await expect(page.locator('.pref-page .el-loading-mask')).toHaveCount(1)
        const originalPage = await page.locator('.pref-page').elementHandle()
        expect(originalPage).not.toBeNull()
        initial = false
        if (scenario !== 'normal') {
          await page.route('**/api/auth/me', async route => {
            const response = await route.fetch()
            expect((await response.json() as { subdomain: string }).subdomain).toBe('alice')
            identityGenerated = true
            await identityAllowed
            await route.fulfill({ response })
          }, { times: 1 })
          const pendingTraffic = observePrivateTraffic(page)
          await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
          await expect.poll(() => identityGenerated).toBe(true)
          await expect(page.locator('.pref-page')).toHaveCount(0)
          if (scenario === 'changed') await switchToAdmin(page)
          const originalResponses = page.waitForResponse(response =>
            new URL(response.url()).pathname === '/api/artist/profile' && response.request().method() === 'GET')
          releaseInitial()
          await (await originalResponses).finished()
          // The detached page's loading mask disappears only after its real load callback finishes.
          await expect.poll(() => originalPage?.evaluate(node => node.querySelectorAll('.el-loading-mask').length)).toBe(0)
          expect(writes).toEqual([])
          expect(pendingTraffic).toEqual([])
          releaseIdentity()
        } else { releaseInitial() }
        const owner = scenario === 'changed' ? 'admin' : 'alice'
        await expect(page.locator(`.showcase-nav a[href="/artist/${owner}"]`)).toBeVisible()
        await expect(page.locator('.pref-page')).toBeVisible()
        await page.waitForLoadState('networkidle')
        if (scenario === 'changed') expect(writes).toEqual([])
        else {
          await expect.poll(() => writes.length).toBe(1)
          expect(writes[0].payload).toEqual({ quickActions: ['queue'] })
          const profile = await page.request.get('/api/artist/profile')
          expect(profile.status()).toBe(200)
          expect(JSON.parse((await profile.json() as { quick_actions: string }).quick_actions)).toEqual(['queue'])
        }
      } finally {
        releaseInitial()
        releaseIdentity()
      }
    })
  })
}

test('E16 同号核验保留偏好页未提交输入且恢复后可保存', async ({ artistPage: page }) => {
  await withPreferenceState(async () => {
    await page.addInitScript(() => localStorage.setItem('inkglean_tour_seen_v1', '1'))
    await page.goto('/preferences')
    await expect(page.locator('.showcase-nav a[href="/artist/alice"]')).toBeVisible()
    await expect(page.locator('.pref-page .el-loading-mask')).toHaveCount(0)
    const toggle = page.locator('.pref-page .el-switch').first()
    await toggle.click()
    const edited = await toggle.locator('input').isChecked()
    const originalPage = await page.locator('.pref-page').elementHandle()
    expect(originalPage).not.toBeNull()
    let release: () => void = () => {}
    const allowed = new Promise<void>(resolve => { release = resolve })
    let generated = false
    await page.route('**/api/auth/me', async route => {
      const response = await route.fetch()
      generated = true
      await allowed
      await route.fulfill({ response })
    }, { times: 1 })
    const pendingTraffic = observePrivateTraffic(page)
    try {
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
      await expect.poll(() => generated).toBe(true)
      await expect(page.locator('.pref-page')).toHaveCount(0)
      expect(pendingTraffic).toEqual([])
    } finally { release() }
    await expect(page.locator('.showcase-nav a[href="/artist/alice"]')).toBeVisible()
    await expect(page.locator('.pref-page')).toBeVisible()
    expect(await originalPage?.evaluate(node => node === document.querySelector('.pref-page'))).toBe(true)
    expect(await toggle.locator('input').isChecked()).toBe(edited)
    const saved = page.waitForResponse(response => new URL(response.url()).pathname === '/api/artist/profile'
      && response.request().method() === 'PUT')
    await page.locator('.pref-save-bar button').click()
    const response = await saved
    expect(response.status()).toBe(200)
    expect(response.request().postDataJSON()).toMatchObject({ notifyEnabled: edited })
  })
})

test('E16 管理员页面真实 cookie 换为普通画师后提示并返回本人工作台', async ({ adminPage: page }) => {
  await page.goto('/admin/site-info')
  await expect(page.locator('.directory-settings .el-switch')).toBeVisible()
  await expect(page.getByRole('switch', { name: '画师目录', exact: true })).toBeEnabled()
  await page.context().addCookies([{
    name: 'artist_token', value: readTokens().artist, domain: E2E_HOST,
    path: '/', httpOnly: true, sameSite: 'Lax'
  }])
  await Promise.all([
    page.reload(),
    expect(page).toHaveURL(/\/dashboard$/),
    expect(page.locator('.el-message--warning')).toContainText('权限')
  ])
  await expect(page.locator('.showcase-nav a[href="/artist/alice"]')).toBeVisible()
  await expect(page.getByRole('switch', { name: '画师目录', exact: true })).toHaveCount(0)
})

test('E16 目录滚动在显式返回后恢复', async ({ artistPage: page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/artists')
  const lastCard = page.locator('.dir-grid--list .card').last()
  await lastCard.scrollIntoViewIfNeeded()
  const top = await page.evaluate(() => window.scrollY)
  expect(top).toBeGreaterThan(100)
  await lastCard.getByRole('button', { name: '前往主页', exact: true }).click()
  await expect(page.locator('.showcase-header .back-fab')).toBeVisible()
  await page.locator('.showcase-header .back-fab').click()
  await expect.poll(async () => Math.abs(await page.evaluate(() => window.scrollY) - top)).toBeLessThanOrEqual(5)
})

test('E16 减少动态效果时长目录末端作品快速往返与关闭预览保留位置', async ({ artistPage: page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/artists?q=REQ045')
  const lastCard = page.locator('.dir-grid--list .card').last()
  await lastCard.scrollIntoViewIfNeeded()
  const top = await page.evaluate(() => window.scrollY)
  expect(top).toBeGreaterThan(1000)
  await lastCard.getByRole('button', { name: '预览', exact: true }).click()
  await expect(page.locator('.peek-panel')).toBeVisible()
  await expect(page.locator('.peek-open-work').nth(1)).toBeVisible()
  const listUrl = page.url()
  await page.locator('.peek-open-work').nth(1).click()
  await expect(page.locator('.tpl-gallery-lightbox .tpl-lb-title')).toContainText('第二幅')
  await page.keyboard.press('Escape')
  await expect(page.locator('.tpl-gallery-lightbox')).toHaveCount(0)
  await page.locator('.showcase-header .back-fab').click()
  await expect(page).toHaveURL(listUrl)
  await expect(page.locator('.peek-close')).toBeFocused()
  await expect.poll(async () => Math.abs(await page.evaluate(() => window.scrollY) - top)).toBeLessThanOrEqual(5)
  await page.locator('.peek-close').click()
  await expect(page.locator('.peek-panel')).toHaveCount(0)
  await expect(page).toHaveURL(/\/artists\?q=REQ045$/)
  expect(Math.abs(await page.evaluate(() => window.scrollY) - top)).toBeLessThanOrEqual(5)
})

for (const width of [1440, 390]) {
  test(`E16 工作台橱窗互访及筛选作品返回 ${width}`, async ({ artistPage: page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.addInitScript(() => localStorage.setItem('inkglean_tour_seen_v1', '1'))
    await page.goto('/queue')
    const tabs = page.locator('.queue-view-tabs > .el-tabs__header')
    await tabs.getByRole('tab', { name: '月历', exact: true }).click()
    const calendar = page.locator('.cal:visible')
    await calendar.locator('.cal-head > button').nth(1).click()
    const month = await calendar.locator('.cal-head-title').textContent()
    const monthField = calendar.locator('.cal-head input')
    await expect(calendar.locator('.cal-today-btn')).toBeVisible()
    await expect(monthField).toHaveValue(/^\d{4}-\d{2}$/)
    await page.evaluate(() => document.fonts.ready)
    const clipped = await monthField.evaluate(el => el.scrollWidth - el.clientWidth)
    expect.soft(clipped, '翻月后月份输入框应能显示完整年月').toBeLessThanOrEqual(1)
    const destinations = page.locator('.showcase-nav')
    for (const label of ['工作台', '我的橱窗', '逛逛']) {
      await expect(destinations.getByRole('link', { name: label, exact: true })).toBeInViewport()
    }
    await destinations.getByRole('link', { name: '我的橱窗', exact: true }).click()
    await expect(page).toHaveURL(/\/artist\/alice$/)
    await expect(page.locator('.owner-actions')).toBeVisible()
    await page.locator('.showcase-header').getByRole('link', { name: '逛逛', exact: true }).click()
    await expect(page.locator('.dir-grid--list .card')).not.toHaveCount(0)
    await page.locator('.tb-input').fill('Bob')
    await page.locator('.tb-input').press('Enter')
    const full = page.locator('.tb-chips').getByRole('button', { name: /排满/ })
    await full.click()
    await expect(full).toHaveAttribute('aria-pressed', 'true')
    await full.hover()
    const colors = await full.evaluate(async el => {
      // The wide toolbar paints the active background on a separate sliding element.
      const slider = el.parentElement?.querySelector('.tb-chip-slider')
      const fill = slider?.getClientRects().length ? slider : el
      await Promise.allSettled(el.getAnimations().map(animation => animation.finished))
      return { hover: el.matches(':hover'), text: getComputedStyle(el).color, fill: getComputedStyle(fill).backgroundColor }
    })
    expect(colors.hover).toBe(true)
    expect(colors.text, '悬停在已选筛选项时文字与背景不能同色').not.toBe(colors.fill)
    const bob = page.locator('.card').filter({ has: page.locator('.card-name-text', { hasText: 'Bob' }) })
    await bob.getByRole('button', { name: '预览', exact: true }).click()
    await expect(page.locator('.peek-panel')).toBeVisible()
    const listUrl = page.url()
    await page.locator('.peek-open-work').nth(1).click()
    await expect(page).toHaveURL(new RegExp(`/artist/bob\\?work=${seed.bobWorks[1]}$`))
    await expect(page.locator('.tpl-gallery-lightbox .tpl-lb-title')).toHaveText('REQ045 测试作品 1')
    await expect(page.locator('.owner-actions')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.locator('.showcase-header .back-fab').click()
    await expect(page).toHaveURL(listUrl)
    await expect(page.locator('.tb-input')).toHaveValue('Bob')
    await expect(page.locator('.peek-name')).toHaveText('Bob')
    await page.locator('.peek-close').click()
    await page.locator('.dir-nav').getByRole('link', { name: '工作台', exact: true }).click()
    await expect(page).toHaveURL(/\/queue$/)
    await expect(page.locator('.cal:visible .cal-head-title')).toHaveText(month || '')
  })
}

test('E16 公开深链按真实 cookie 识别本人，匿名与管理员不能装修他人', async ({ browser }) => {
  const context = await browser.newContext()
  await context.addCookies([{ name: 'artist_token', value: readTokens().artist, domain: E2E_HOST, path: '/', httpOnly: true, sameSite: 'Lax' }])
  const page = await context.newPage()
  await page.addInitScript(() => localStorage.setItem('huiyue-locale', 'zh-CN'))
  await page.goto('/artist/alice?work=999999')
  await expect(page.locator('.owner-actions')).toBeVisible()
  await expect(page.locator('.showcase-header [role="status"]')).toBeVisible()
  await page.locator('.showcase-header').getByRole('link', { name: '工作台', exact: true }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
  await context.clearCookies()
  await page.goto('/artist/alice')
  await expect(page.locator('.classic-cta')).toBeVisible()
  await expect(page.locator('.owner-actions')).toHaveCount(0)
  await expect(page).toHaveURL(/\/artist\/alice$/)
  await context.addCookies([{ name: 'artist_token', value: readTokens().admin, domain: E2E_HOST, path: '/', httpOnly: true, sameSite: 'Lax' }])
  await page.reload()
  await expect(page.locator('.showcase-header').getByRole('link', { name: '我的橱窗', exact: true })).toHaveAttribute('href', '/artist/admin')
  await expect(page.locator('.owner-actions')).toHaveCount(0)
  await context.close()
})

test('E16 本人可复制干净公开链接并用键盘切换买家视角', async ({ artistPage: page }) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/artist/alice?_tpl=gallery&work=999999&tracking=private-test')
  await expect(page.locator('.owner-actions')).toBeVisible()
  const copy = page.getByRole('button', { name: '复制公开链接', exact: true })
  await copy.focus()
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(`${E2E_BASE_URL}/artist/alice`)
  const buyer = page.getByRole('button', { name: '像买家一样看', exact: true })
  await buyer.focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(`${E2E_BASE_URL}/artist/alice`)
  await expect(page.locator('.owner-actions')).toHaveCount(0)
  await expect(page.locator('.showcase-header').getByRole('link', { name: '工作台', exact: true })).toHaveCount(0)
  const exit = page.getByRole('button', { name: '退出访客视角', exact: true })
  await exit.focus()
  await page.keyboard.press('Space')
  await expect(page.locator('.owner-actions')).toBeVisible()
})

test('E16 管理员从真实设置页确认关闭及恢复目录', async ({ adminPage: page }) => {
  await page.goto('/admin/site-info')
  const toggle = page.getByRole('switch', { name: '画师目录', exact: true })
  await expect(toggle).toBeChecked()
  const switchSurface = page.locator('.directory-settings .el-switch')
  await switchSurface.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('确认关闭画师目录？')
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(toggle).toBeChecked()
  try {
    await switchSurface.click()
    await dialog.getByRole('button', { name: '确定', exact: true }).click()
    await expect(toggle).not.toBeChecked()
    expect(await page.request.get('/api/public/capabilities').then(r => r.json())).toEqual({ directoryEnabled: false })
    await switchSurface.click()
    await expect(dialog).toContainText('确认开启画师目录？')
    await dialog.getByRole('button', { name: '确定', exact: true }).click()
    await expect(toggle).toBeChecked()
    expect(await page.request.get('/api/public/capabilities').then(r => r.json())).toEqual({ directoryEnabled: true })
  } finally {
    expect((await page.request.put('/api/admin/site-capabilities', { data: { directoryEnabled: true } })).status()).toBe(200)
  }
})

test('E16 四模板作品深链均按 ID 打开含封面作品', async ({ page }) => {
  for (const template of ['classic', 'gallery', 'folio', 'atelier']) {
    await page.goto(`/artist/bob?_tpl=${template}&work=${seed.bobWorks[0]}`)
    await expect(page.locator('.tpl-gallery-lightbox .tpl-lb-title')).toHaveText('REQ045 测试作品 0')
    await expect(page.locator('.owner-actions')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(page.locator('.showcase-header .back-fab')).toBeVisible()
  }
})

test('E16 手机直接进入他人作品后从页面返回目录及本人橱窗', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  await context.addCookies([{
    name: 'artist_token', value: readTokens().artist, domain: E2E_HOST,
    path: '/', httpOnly: true, sameSite: 'Lax'
  }])
  await context.addInitScript(() => {
    localStorage.setItem('huiyue-locale', 'zh-CN')
    localStorage.setItem('inkglean_tour_seen_v1', '1')
  })
  const page = await context.newPage()
  try {
    await page.goto(`/artist/bob?work=${seed.bobWorks[1]}`)
    await expect(page.locator('.tpl-gallery-lightbox .tpl-lb-title')).toHaveText('REQ045 测试作品 1')
    await expect(page.locator('.owner-actions')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.locator('.showcase-header .back-fab').click()
    await expect(page).toHaveURL(/\/artists$/)
    await expect(page.locator('.dir-grid--list .card')).not.toHaveCount(0)
    await page.locator('.dir-nav').getByRole('link', { name: '我的橱窗', exact: true }).click()
    await expect(page).toHaveURL(/\/artist\/alice$/)
    await expect(page.locator('.owner-actions')).toBeVisible()
    await page.locator('.showcase-header').getByRole('link', { name: '工作台', exact: true }).click()
    await expect(page).toHaveURL(/\/dashboard$/)
  } finally { await context.close() }
})

test('E16 新画师隐藏橱窗可装修和互访，不冒充公开草稿', async ({ browser }) => {
  const token = await apiLogin(E2E_BASE_URL, seed.newArtistQq)
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  await context.addCookies([{ name: 'artist_token', value: token, domain: E2E_HOST, path: '/', httpOnly: true, sameSite: 'Lax' }])
  await context.addInitScript(() => {
    localStorage.setItem('huiyue-locale', 'zh-CN')
    localStorage.setItem('inkglean_tour_seen_v1', '1')
  })
  const page = await context.newPage()
  await page.goto('/artist/req045new')
  await expect(page.locator('.hidden-state')).toBeVisible()
  await expect(page.locator('.owner-actions')).toContainText('隐藏')
  const edit = page.locator('.owner-actions a')
  await expect(edit).toHaveAttribute('href', '/settings?tab=showcase')
  await edit.click()
  await expect(page).toHaveURL(/\/settings\?tab=showcase$/)
  await page.locator('.showcase-nav').getByRole('link', { name: '我的橱窗', exact: true }).click()
  await expect(page.locator('.owner-actions')).toBeVisible()
  await page.locator('.showcase-header .back-fab').click()
  const bob = page.locator('.card').filter({ has: page.locator('.card-name-text', { hasText: 'Bob' }) })
  await bob.getByRole('button', { name: '前往主页', exact: true }).click()
  await expect(page).toHaveURL(/\/artist\/bob$/)
  await expect(page.locator('.owner-actions')).toHaveCount(0)
  await page.locator('.showcase-header').getByRole('link', { name: '工作台', exact: true }).click()
  await expect(page).toHaveURL(/\/settings\?tab=showcase$/)
  await context.close()
})

test('E16 目录关闭后入口一致消失，直链有出口且橱窗可看', async ({ adminPage: admin, artistPage: page }) => {
  await navigateAfterCapability(page, '/req045-missing-page', true)
  await expect(page.locator('.not-found-artist-card').first()).toBeVisible()
  await navigateAfterCapability(page, '/', true)
  await expect(page.locator('#showcase')).toBeVisible()
  await expect(page.locator('a[href="#showcase"]').first()).toHaveCount(1)
  await page.goto('/dashboard')
  await expect(page.locator('.showcase-nav').getByRole('link', { name: '逛逛', exact: true })).toBeVisible()
  const response = await admin.request.put(`${E2E_BASE_URL}/api/admin/site-capabilities`, { data: { directoryEnabled: false } })
  expect(response.status()).toBe(200)
  try {
    const disabled = page.waitForResponse(response => new URL(response.url()).pathname === '/api/public/capabilities')
    await page.locator('.showcase-nav').getByRole('link', { name: '我的橱窗', exact: true }).click()
    expect(await (await disabled).json()).toEqual({ directoryEnabled: false })
    await expect(page.locator('.owner-actions')).toBeVisible()
    await expect(page.locator('.showcase-header .back-fab')).toHaveCount(0)
    await navigateAfterCapability(page, '/artists', false)
    await expect(page.locator('.dir-title')).toContainText('未启用')
    await expect(page.locator('.dir-grid--list')).toHaveCount(0)
    await expect(page.locator('.dir-nav').getByRole('link', { name: '工作台', exact: true })).toBeVisible()
    expect(await page.request.get('/api/artists').then(r => r.json())).toEqual([])
    expect(await page.request.get('/api/public/showcase').then(r => r.json())).toEqual({ items: [] })
    for (const path of ['/', '/for-artists', '/req045-missing-page']) {
      await navigateAfterCapability(page, path, false)
      await expect(page.locator('a[href="/artists"]')).toHaveCount(0)
      await expect(page.locator('#showcase')).toHaveCount(0)
      await expect(page.locator('a[href="#showcase"]')).toHaveCount(0)
      await expect(page.locator('.not-found-artist-card')).toHaveCount(0)
    }
    await navigateAfterCapability(page, '/artist/bob', false)
    await expect(page.locator('.artist-home')).toContainText('Bob')
    await expect(page.locator('.showcase-header .back-fab')).toHaveCount(0)
  } finally {
    expect((await admin.request.put('/api/admin/site-capabilities', { data: { directoryEnabled: true } })).status()).toBe(200)
  }
})

test('E16 隐藏、下架与失败页面仍有公开出口', async ({ page }) => {
  try {
    for (const fields of [{ status: 'hidden' as const }, { status: 'open' as const, takedown: true }]) {
      seed.setBob(fields)
      await page.goto('/artist/bob')
      await expect(page.locator('.hidden-state')).toBeVisible()
      await expect(page.locator('.tpl-gallery-wrap')).toHaveCount(0)
      await expect(page.locator('.showcase-header .back-fab')).toBeVisible()
      await expect(page.locator('.owner-actions')).toHaveCount(0)
    }
    await page.goto('/artist/req045missing')
    await expect(page.locator('.artist-home .empty-state')).toBeVisible()
    await page.locator('.showcase-header .back-fab').click()
    await expect(page).toHaveURL(/\/artists/)
  } finally { seed.setBob({ status: 'full', takedown: false }) }
})

test('E16 休息和满额不接新单，关闭目录后已有单仍可免注册查询', async ({ adminPage: admin, page }) => {
  const payload = {
    ...CONSENT_PAYLOAD,
    subdomain: 'bob', clientQq: '9450001', clientName: 'REQ045 既有订单',
    description: 'REQ045 isolated continuity test', agreeRules: true
  }
  try {
    seed.setBob({ status: 'open' })
    const created = await page.request.post('/api/orders', { data: payload })
    expect(created.status()).toBe(200)
    const { orderNo, customerToken } = await created.json() as { orderNo: string; customerToken: string }
    const { db } = showcaseDatabase()
    try {
      const row = db.prepare('SELECT id FROM orders WHERE order_no = ?').get(orderNo) as { id: number }
      seed.orderIds.push(row.id)
    } finally { db.close() }
    // Keep the private token in browser storage and request headers, outside the visible URL and evidence.
    await page.goto('/artist/bob/track')
    await page.evaluate(({ orderNo, customerToken }) => {
      const now = Date.now()
      localStorage.setItem('huiyue_track_links', JSON.stringify([
        { orderNo, token: customerToken, savedAt: now, lastUsedAt: now, invalid: false }
      ]))
    }, { orderNo, customerToken })
    for (const status of ['break', 'full'] as const) {
      seed.setBob({ status })
      expect((await admin.request.put('/api/admin/site-capabilities', { data: { directoryEnabled: false } })).status()).toBe(200)
      await navigateAfterCapability(page, '/artist/bob', false)
      await expect(page.locator('.tpl-status.' + status).first()).toBeVisible()
      await expect(page.locator('.classic-cta')).toBeDisabled()
      await expect(page.locator('.showcase-header .back-fab')).toHaveCount(0)
      const blocked = await page.request.post('/api/orders', { data: payload })
      expect(blocked.status()).toBe(400)
      expect((await blocked.json() as { code: string }).code).toBe('ARTIST_NOT_OPEN')
      const tracked = await page.request.get('/api/orders/track/' + encodeURIComponent(orderNo), {
        headers: { 'x-order-token': customerToken }
      })
      expect(tracked.status()).toBe(200)
      expect((await tracked.json() as { orderNo: string }).orderNo).toBe(orderNo)
      await page.goto('/artist/bob/track')
      await page.locator('.my-order-item').filter({ hasText: orderNo }).click()
      await expect(page.locator('.result-order-number')).toContainText(orderNo)
      await expect(page.locator('.timeline-block')).toBeVisible()
      await expect(page).toHaveURL(/\/artist\/bob\/track$/)
    }
  } finally {
    seed.setBob({ status: 'full', takedown: false })
    expect((await admin.request.put('/api/admin/site-capabilities', { data: { directoryEnabled: true } })).status()).toBe(200)
  }
})
