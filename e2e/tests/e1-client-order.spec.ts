import { test, expect } from '../fixtures/auth.js'
import { readFile } from 'node:fs/promises'

// E1: 客户下单 — 下单页 → 选尺寸 → 选增项 → 填表 → 提交 → 成功提示
// SPEC-PRICE-2：画风模型唯一（单画风退化为 4 步：选尺寸→选增项→写需求→联系方式）
test('E1 客户下单完整流程', async ({ page, browser }) => {
  let submissions = 0
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/orders') submissions++
  })
  await page.goto('/artist/alice/order')
  await expect(page.locator('.step-indicator')).toBeVisible()

  // ── 步骤一：选尺寸 ──
  await page.locator('.size-pick').first().click()
  await expect(page.locator('.size-pick--on')).toHaveCount(1)
  // 合规整改（v85）A：18+ 与《服务条款》《隐私政策》同意前移到第 1 步底部（唯一必勾之一）
  // 点视觉方框而非标签文本（标签内含 router-link，点击链接会跳页）
  await page.locator('.consent-adult-check .el-checkbox__inner').click()
  await page.getByRole('button', { name: '下一步' }).click()

  // ── 步骤二：选增项（可不选直接下一步） ──
  await expect(page.getByText('增项与加急')).toBeVisible() // addonStepTitle
  await page.getByRole('button', { name: '下一步' }).click()

  // ── 步骤三：写需求 ──
  await expect(page.getByText('描述你的需求')).toBeVisible() // locator-ok: step2Title 唯一（step-indicator 用短文本「写需求」不同文案）
  await page.locator('textarea').fill('E2E 测试约稿：一只猫')
  // 合规整改（v85）B：出境单独同意在参考图上传控件上方（第 2 个必勾；未勾上传/粘贴禁用）
  await page.locator('.ref-consent-check .el-checkbox__inner').click()
  await page.getByRole('button', { name: '下一步' }).click()

  // ── 步骤四：联系方式 ──
  await expect(page.getByText('留下联系方式')).toBeVisible() // locator-ok: step3Title 唯一（step-indicator 用「联系方式」不同文案）
  await page.getByPlaceholder('画师会通过QQ联系你').fill('99999')
  // 勾选须知（Alice 有须知内容）
  await page.getByText('我已阅读并同意以上约稿须知').click() // locator-ok: agreeLabel 唯一（校验错误提示是「请勾选…」不同文案）
  // 合规整改（v85）：最后一步不再有第三个勾（条款同意已前移至第 1 步），只留 13 字夹注 + 条款链接
  await expect(page.locator('.inline-notice')).toBeVisible()
  await page.locator('.step-nav').getByRole('button', { name: /提交约稿/ }).click()

  // ── 小票确认（CSS 类选择器，语言无关） ──
  await expect(page.locator('.receipt')).toBeVisible()
  await page.locator('.receipt-btn--primary').click()

  // ── 成功 ──
  await expect(page.getByRole('heading', { name: '约稿提交成功！' })).toBeVisible({ timeout: 10_000 })
  // F1 围剿：成功票据展示私密追踪链接提示（凭链接查进度）
  await expect(page.locator('.receipt-track-hint')).toBeVisible()

  // REQ-045 T09：匿名买家可保存私密查单卡，关闭下单页后从新会话恢复同一订单。
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const cardDownloadPromise = page.waitForEvent('download')
  await page.getByTestId('save-track-card').click()
  const cardDownload = await cardDownloadPromise
  expect(cardDownload.suggestedFilename()).toMatch(/^Inkglean-track-card-.+\.png$/)
  await expect(cardDownload.failure()).resolves.toBeNull()
  const cardBytes = await readFile(await cardDownload.path())
  expect(cardBytes.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  await page.locator('.receipt-track-private button').filter({ hasText: '复制查单链接' }).click()
  const savedTrackUrl = await page.evaluate(() => navigator.clipboard.readText())
  const privateTrackUrl = new URL(savedTrackUrl)
  const orderNoFromLink = privateTrackUrl.searchParams.get('no')
  const privateToken = privateTrackUrl.searchParams.get('token')
  expect(orderNoFromLink).toBeTruthy()
  expect(privateToken).toBeTruthy()
  expect(await page.locator('.receipt--success').innerText()).not.toContain(privateToken!)

  // 浏览器后退必须回到同一张回执，前进再后退也不能丢失或重提。
  const ticket = page.locator('.receipt--success')
  const rows = ticket.locator('.receipt-row strong')
  const [orderNo, styleSize, total] = await rows.allTextContents()
  expect(orderNo).toBeTruthy()
  expect(styleSize).toContain('头像')
  expect(total).toContain('50.00')
  await ticket.locator('.receipt-track-private .receipt-btn:not(.receipt-btn--primary)').click()
  for (let i = 0; i < 2; i++) {
    if (i > 0) await page.goForward()
    await expect(page.locator('.result-order-number')).toContainText(orderNo)
    await page.goBack()
    await expect(ticket).toBeVisible()
    await expect(rows.first()).toHaveText(orderNo)
    await expect(rows.nth(1)).toHaveText(styleSize)
    await expect(ticket.locator('.receipt-success-total strong')).toHaveText(total)
    await expect(ticket.locator('.receipt-track-private [aria-controls="success-track-qr"]')).toHaveAttribute('aria-expanded', 'false')
  }

  // 从画师主页主动开新单，应拿到全新的表单。
  await page.goForward()
  await expect(page.locator('.result-order-number')).toContainText(orderNo)
  await page.locator('.track-page .el-page-header__back').click()
  await page.locator('.artist-home .classic-cta').click()
  await expect(page.locator('.size-pick').first()).toBeVisible()
  await expect(ticket).toBeHidden()
  await expect(page.locator('.consent-adult-check input')).not.toBeChecked()
  expect(submissions).toBe(1)

  await page.close()
  const reopenedContext = await browser.newContext()
  const reopenedPage = await reopenedContext.newPage()
  let lookupSubmissions = 0
  reopenedPage.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/orders') lookupSubmissions++
  })
  await reopenedPage.goto(savedTrackUrl)
  await expect(reopenedPage.locator('.el-card', { hasText: orderNoFromLink! }).locator('.result-order-number')).toBeVisible({ timeout: 10_000 })
  await expect(reopenedPage.locator('.timeline-block')).toBeVisible({ timeout: 10_000 })
  expect(lookupSubmissions).toBe(0)
  expect(submissions).toBe(1)
  await reopenedContext.close()
})
