// REQ-045 I04（T07）：画师工作台「标准 / 完整」模式
// 持久化口径：localStorage 单键 inkglean_workbench_mode（'standard' | 'full'，其余值一律回落 full）。
// 模块级单例 ref：ArtistLayout 与 Dashboard 同会话共享同一份状态，切换即时生效；
// 刷新后从 localStorage 稳定恢复。本 composable 只读写这一个键——
// 绝不触碰 dashboardPrefs（后端偏好）、登录态存储或任何按账号持久化的列表筛选键。
import { computed, ref } from 'vue'
import { safeGetItem, safeSetItem } from '../utils/storage'

export type WorkbenchMode = 'standard' | 'full'

/** 持久化键（全局唯一，独立于 dashboardPrefs / 登录态存储） */
export const WORKBENCH_MODE_KEY = 'inkglean_workbench_mode'

/** 标准模式侧栏保留的高频核心导航 index（其余项折叠进「更多」） */
export const STANDARD_MODE_MENU_KEEP: readonly string[] = [
  '/dashboard',
  '/queue',
  '/orders',
  '/orders/new',
  '/tools'
]

function readStoredMode(): WorkbenchMode {
  return safeGetItem(WORKBENCH_MODE_KEY) === 'standard' ? 'standard' : 'full'
}

// 模块级单例：同会话内多处调用共享同一响应式源（与 useThemeStore 等既有口径一致）
const mode = ref<WorkbenchMode>(readStoredMode())

export function useWorkbenchMode() {
  const isStandardMode = computed(() => mode.value === 'standard')

  /** 设置模式并持久化（非法值忽略，防手改 localStorage 注入脏态） */
  function setMode(next: WorkbenchMode): void {
    if (next !== 'standard' && next !== 'full') return
    mode.value = next
    safeSetItem(WORKBENCH_MODE_KEY, next)
  }

  function toggleMode(): void {
    setMode(mode.value === 'standard' ? 'full' : 'standard')
  }

  return { mode, isStandardMode, setMode, toggleMode }
}
