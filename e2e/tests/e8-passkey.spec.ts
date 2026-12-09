import { test, expect } from '../fixtures/auth.js'
import { refreshArtistTokenCache } from '../global-setup.js'
import { writeArtistToken } from '../token-store.js'
import { nextLoginTotp, noteTotpLogin } from '../totp-util.js'
import { E2E_BASE_URL } from '../../playwright.config.js'

// F-02/SCR-03：与 refreshArtistTokenCache 的重试预算对账——
// 旧预算 3 轮 × 死等 30s 边界 ≈ 90s > 60s，真实错误（lastError）总在裸超时后才抛出；
// 新实现改为短退避重试（最坏 3×(3 次登录+1s)），此 120s 上界留出充足余量，
// 保证任何失败路径都能在用例超时前抛出带真实错误码的失败而非 Playwright 裸超时。
test.setTimeout(120_000)

// XVB-1：本 spec 是 refreshArtistTokenCache 的唯一 **playwright spec** 调用点（另有
// e2e/scripts/token-refresh.regression.ts 直调，但它不跑在 worker 里、不受 retries 影响），
// 而它的失败登录预算（4）是**单次调用**计的；playwright.config.ts:15 的 retries:1 会让同一 run
// 内再跑一遍，两次各 4 次失败 ⇒ 第 5 次失败触发服务端 (IP+QQ) 15 分钟锁——重试注定失败，还会连累
// 本 run 后续任何需要新登录的用例。故本文件单独 retries:0，把「预算 < 服务端阈值 5」的
// 前提重新变成成立命题（其余 spec 不碰 TOTP 重登，保留全局 retries:1）。
test.describe.configure({ retries: 0 })

// e8: Passkey 虚拟验证器（CDP WebAuthn，仅 chromium；internal=平台验证器画像，对齐 Windows Hello）
// TC-PK-01 注册 + TC-PK-02 登出后免密登录合为一个用例：
// 虚拟验证器凭据绑定在 browser context 内，拆成两个用例需用 CDP addCredential 手工播种私钥
// （非真实 UI 链路），故在同一 context 中顺序覆盖两个场景，机械覆盖 counter 恒 0 豁免链路。
test('TC-PK-01/02 Passkey 注册 → 登出 → 免密登录（counter 恒 0 豁免）', async ({ artistPage: page }) => {
  const context = page.context()
  const cdp = await context.newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true
    }
  })

  // ── TC-PK-01 注册（cookie fixture 登录态 → /account → 注册本设备）──
  await page.goto('/account')
  await expect(page.getByRole('heading', { name: '账号与安全' })).toBeVisible()

  const registerBtn = page.getByRole('button', { name: '注册本设备' })
  await expect(registerBtn).toBeVisible()
  await expect(registerBtn).toBeDisabled()
  const codeInput = page.getByRole('textbox', { name: '当前验证器动态口令' })
  // 登录和注册共享防重放表：优先用之前未被登录用例消费的时间步。
  let authorized = false
  for (const { code, counter } of nextLoginTotp('10001')) {
    await codeInput.fill(code)
    const [response] = await Promise.all([
      page.waitForResponse(res => res.url().endsWith('/api/auth/webauthn/register-options')),
      registerBtn.click()
    ])
    if (response.ok()) {
      noteTotpLogin('10001', counter)
      authorized = true
      break
    }
    expect(response.status()).toBe(401)
    expect((await response.json()).code).toBe('TOTP_INVALID')
  }
  expect(authorized).toBe(true)

  // 成功反馈：registerPasskey 成功后 loadCredentials 刷新，凭据表格出现条目
  const credTable = page.locator('.cred-table')
  await expect(credTable).toBeVisible({ timeout: 15_000 })
  await expect(credTable.locator('.el-table__row').first()).toBeVisible({ timeout: 15_000 })
  // 设备名由服务端按 UA 生成（Chrome · Windows 10），证明凭据已落库并回显
  await expect(credTable.getByText(/Chrome/)).toBeVisible()

  // ── TC-PK-02 登出（真实 UI 退出登录）→ Passkey 登录 ──
  let releaseLogout!: () => void
  const release = new Promise<void>(resolve => { releaseLogout = resolve })
  await page.route('**/api/auth/logout', async route => {
    await release
    await route.abort()
  }, { times: 1 })
  const retryLogout = page.getByRole('button', { name: '重试退出' })
  try {
    await page.getByRole('button', { name: '退出登录' }).click()
    await expect(page.getByRole('status').filter({ hasText: '正在退出，等待服务器确认…' })).toBeVisible()
    await expect(page.locator('#login-qq')).toBeHidden()
    await expect(page.getByRole('heading', { name: '账号与安全' })).toBeHidden()
  } finally {
    releaseLogout()
  }
  await expect(retryLogout).toBeVisible()
  await page.reload()
  await expect(retryLogout).toBeVisible()
  await expect(page.locator('#login-qq')).toBeHidden()

  const logoutDone = page.waitForResponse(res =>
    res.url().endsWith('/api/auth/logout') && res.request().method() === 'POST'
  )
  await retryLogout.click()
  expect((await logoutDone).ok()).toBe(true)
  expect((await context.cookies()).some(cookie => cookie.name === 'artist_token')).toBe(false)
  // 撤销会使共享登录夹具的旧 token 失效，先用 TOTP 重签。
  await refreshArtistTokenCache(E2E_BASE_URL)
  await expect(page).toHaveURL(/\/login/, { timeout: 10_000 })

  await page.locator('#login-qq').fill('10001')
  const passkeyBtn = page.locator('.passkey-btn')
  await expect(passkeyBtn).toBeVisible()
  await passkeyBtn.click()

  // 落地断言：URL 离开 /login + dashboard 特征元素（internal transport 上报 counter=0，
  // 服务端 isCounterRegression 双侧 0 豁免，验证器断言必须被响应）
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 15_000 })
  await expect(page.locator('.stat-card--pending .stat-label')).toHaveText('待处理新单', { timeout: 10_000 })

  // 把 Passkey 重登实际签发的新 token 写回共享缓存（与 global-setup 产出结构一致）
  const cookies = await context.cookies()
  const passkeyToken = cookies.find(c => c.name === 'artist_token')?.value
  if (!passkeyToken) throw new Error('Passkey 重登后未取得 artist_token，无法写回共享 token 缓存')
  await writeArtistToken(passkeyToken)
})
