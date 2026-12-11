import { test, expect } from '../fixtures/auth.js'

// E13: 「今天吃什么」抽签页回归（2026-12-11 线上事故）
// 症状：连抽第二次时页面弹出两个「页面出了点小问题，请刷新重试」。
// 根因：墨点残影是 v-for 渲染的绝对定位兄弟节点，动画中高频增删；生产构建的静态提升
//       复用了已卸载节点，patch 时 parentNode/textContent 为 null → 全局错误框。
// 修法：飘字改由命令式 DOM 托管（不进 vdom）。本用例跑生产构建，断言连抽三次不出错误框。
// 节奏回到事故现场：两次点击间隔≈1.4s（残影 1.1s 动画 + 1.4s 兜底清理的交界）。
test('E13 抽签页连抽三次不触发全局错误框，且第三次出天意卡', async ({ artistPage }) => {
  await artistPage.goto('/tools/food')
  const draw = artistPage.locator('.food-draw-zone button')
  await expect(draw).toBeVisible()
  await expect(draw).toHaveText(/开始抽签/)

  for (let i = 1; i <= 3; i += 1) {
    await draw.click()
    await expect(artistPage.locator('.food-card')).toBeVisible({ timeout: 5000 })
    await artistPage.waitForTimeout(720)
  }
  await artistPage.waitForTimeout(600)

  await expect(artistPage.locator('.food-fate')).toBeVisible()
  await expect(artistPage.locator('.el-message')).toHaveCount(0)
})
