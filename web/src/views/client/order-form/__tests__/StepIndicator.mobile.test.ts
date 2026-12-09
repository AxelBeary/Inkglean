// StepIndicator #145-27 / #145-30（移动端 ≤860px）：
// 27：当前步骤 order:-1 后连接线不跟着重排 → 移动端隐藏连接线；
// 30：320px 极端窄屏下指示器最小内容宽 318px 撑宽表单容器 → 允许折行/收缩。
// CSS 事实在渲染面测不出（happy-dom 不做布局），按项目既有口径用 ?raw 源码级断言。
import { describe, it, expect } from 'vitest'
import stepSource from '../StepIndicator.vue?raw'

const mobileBlock = (() => {
  const at = stepSource.indexOf('@media (max-width: 860px)')
  expect(at).toBeGreaterThan(-1)
  return stepSource.slice(at)
})()

describe('StepIndicator 移动端布局（#145-27 / #145-30）', () => {
  it('#145-27：移动端隐藏连接线，避免 order:-1 后线插错位置', () => {
    expect(mobileBlock).toMatch(/\.step-connector\s*\{[^}]*display:\s*none/)
  })

  it('#145-30：窄屏允许折行与收缩，指示器不再有 318px 最小内容宽', () => {
    expect(mobileBlock).toMatch(/\.step-indicator\s*\{[^}]*flex-wrap:\s*wrap/)
    expect(mobileBlock).toMatch(/\.step-indicator\s*\{[^}]*max-width:\s*100%/)
    expect(mobileBlock).toMatch(/\.step-item\s*\{[^}]*min-width:\s*0/)
  })
})
