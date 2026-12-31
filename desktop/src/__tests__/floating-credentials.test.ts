import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, expect, it, vi } from 'vitest'
import { useAuthStore } from '../stores/auth'
import capability from '../../src-tauri/capabilities/floating.json'

const h = vi.hoisted(() => ({
  label: 'floating-timer',
  loadSecret: vi.fn().mockResolvedValue(null),
  saveSecret: vi.fn(),
  deleteSecret: vi.fn(),
}))
vi.mock('../bridge/env', () => ({ isDesktop: () => true }))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ label: h.label }) }))
vi.mock('../bridge/secureStore', () => h)

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  setActivePinia(createPinia())
})

it('悬浮窗权限不含凭据读写且保留贴回', () => {
  expect(capability.permissions).toContain('window-float-close')
  expect(capability.permissions).not.toContain('secure-store-read')
  expect(capability.permissions).not.toContain('secure-store-write')
})

it.each(['floating-timer', 'floating-today-todo', 'floating-deadline'])('%s 启动和换号均不接触凭据', async label => {
  h.label = label
  const auth = useAuthStore()
  try {
    await auth.restore()
    expect(auth.mode).toBe('cloud')
    expect(auth.loggedIn).toBe(false)
    const previous = auth.projectionRevision
    window.dispatchEvent(new StorageEvent('storage', { key: 'shihui-desktop-auth-changed' }))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(auth.projectionRevision).toBeGreaterThan(previous)
    const key = 'shihui-desktop-local-mode-v1'
    localStorage.setItem(key, '1')
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: '1' }))
    expect(auth.mode).toBe('local')
    localStorage.removeItem(key)
    window.dispatchEvent(new StorageEvent('storage', { key: 'shihui-desktop-auth-changed' }))
    expect(auth.mode).toBe('cloud')
    await expect(auth.login('', '')).rejects.toThrow('主窗')
    await expect(auth.logout()).rejects.toThrow('主窗')
    expect(h.loadSecret).not.toHaveBeenCalled()
    expect(h.saveSecret).not.toHaveBeenCalled()
    expect(h.deleteSecret).not.toHaveBeenCalled()
    expect(auth.token).toBeNull()
    expect(auth.artist).toBeNull()
  } finally {
    auth.$dispose()
  }
})
