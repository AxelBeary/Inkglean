import { getActivePinia } from 'pinia'
import { useArtistStore } from '../stores/artist'
import type { AdminPermission, AdminPrivacyScopes } from '../api/types'

/** 安全读取管理端细粒度权限与隐私边界（未挂载 Pinia 的孤立单测默认放行，真实运行按服务端 RBAC 收口） */
export function useAdminPerm() {
  const store = getActivePinia() ? useArtistStore() : null
  function can(permission: AdminPermission): boolean {
    if (!store || typeof store.hasAdminPermission !== 'function') return true
    return store.hasAdminPermission(permission)
  }
  function canAny(...permissions: AdminPermission[]): boolean {
    return permissions.some(p => can(p))
  }
  function hasPrivacy(scope: keyof AdminPrivacyScopes): boolean {
    if (!store || typeof store.hasAdminPermission !== 'function') return true
    if (!store.isAdmin) return false
    if (store.adminRole === 'owner') return true
    if (store.adminRole === null && store.adminPermissions.length === 0) return true
    return Boolean(store.adminPrivacy?.[scope])
  }
  return { can, canAny, hasPrivacy }
}
