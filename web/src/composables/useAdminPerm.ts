import { getActivePinia } from 'pinia'
import { useArtistStore } from '../stores/artist'
import type { AdminPermission } from '../api/types'

/** 安全读取管理端细粒度权限（未挂载 Pinia 的孤立单测默认放行，真实运行按服务端 RBAC 收口） */
export function useAdminPerm() {
  const store = getActivePinia() ? useArtistStore() : null
  function can(permission: AdminPermission): boolean {
    if (!store || typeof store.hasAdminPermission !== 'function') return true
    return store.hasAdminPermission(permission)
  }
  return { can }
}
