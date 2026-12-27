// REQ-037 批2 A4: 后台会话服务端强校验（ArtistLayout/AdminLayout 重复代码收敛）
// 路由守卫的 store 检查只管 UX 快速路径（未登录先跳登录页）；
// 真实边界在布局挂载后调 /api/auth/me 以服务端为准校验：
// 成功 → isAdmin 以服务端为准修正 store，走 store action 同步持久标记（issue #52-3）；
//         下修（管理员→非管理员）且仍停留在管理页时强制重定向离开（F0247）；
// 401/403 → 复用既有登出逻辑清标记跳登录；
// 其余错误 → 不登出但留痕，不再无痕吞掉（F0248）。
import { useRouter } from 'vue-router'
import { useArtistStore } from '../stores/artist'
import { artistApi, authApi } from '../api/index'
import { captureSession } from '../api/modules/session-ownership'
import type { ArtistProfileResult } from '../api/types'
import { ElMessage } from 'element-plus'
import i18n from '../i18n/index'
import { TOTP_BIND_REQUIRED_NOTICE_KEY } from '../constants/auth'
import { safeSessionSetItem } from '../utils/storage'

export function useSessionGuard() {
  const store = useArtistStore()
  const router = useRouter()

  async function validateSession(isCurrent: () => boolean = () => true, willRestore?: (id: number) => boolean): Promise<boolean> {
    const revision = store.sessionRevision
    const owner = captureSession()
    const current = () => isCurrent() && revision === store.sessionRevision && owner.current()
    try {
      let me = await authApi.me(false)
      if (!current()) return false
      const matches = (profile: { id: number; subdomain: string }) =>
        profile.id === me.id && profile.subdomain === me.subdomain
      // 复用内存上下文或账号偏好前，资料先留在局部，核对前不能发布到 store。
      let confirmed: ArtistProfileResult | undefined
      if (willRestore?.(me.id)) {
        confirmed = await artistApi.getProfile(false)
        if (!current()) return false
        if (!matches(confirmed)) {
          // 第一次核验可能在换号前已生成。只允许新核验与资料一致的账号通过。
          me = await authApi.me(false)
          if (!current()) return false
          if (!matches(confirmed)) throw new Error('Artist identity changed during verification')
        }
      }
      if (!Number.isSafeInteger(me.id) || me.id <= 0 ||
        typeof me.subdomain !== 'string' || !/^[a-z0-9]{2,20}$/i.test(me.subdomain)) {
        throw new Error('Invalid artist identity returned by /auth/me')
      }
      const previousAdmin = store.isAdmin
      const identityChanged = !store.loggedIn || !store.profile || !matches(store.profile)
      const accessPatch = me.isAdmin
        ? {
            role: me.adminRole ?? null,
            permissions: me.adminPermissions ?? [],
            privacy: me.adminPrivacy ?? null
          }
        : null
      if (identityChanged) {
        // Replace the previous account before any private child route can mount.
        store.applySession(confirmed ?? { id: me.id, name: me.name, subdomain: me.subdomain, qqNumber: me.qq_number }, !!me.isAdmin, false)
      } else if (confirmed) {
        store.profile = confirmed
      }
      store.setAdminAccess?.(accessPatch)
      store.finishSessionVerification()
      const serverAdmin = !!me.isAdmin
      if (!identityChanged && serverAdmin !== previousAdmin) {
        // F0247: 下修只改 store 不重定向，陈旧管理员标志可继续停留后台页直到下次导航；
        // 与路由守卫 U28(b) 同款口径——requiresAdmin 路由上提示并踢回画师首页（画师页本就有权停留）。
        store.setAdminFlag(serverAdmin)
      }
      const curRoute = router.currentRoute.value
      if (previousAdmin && !serverAdmin && curRoute?.meta?.requiresAdmin) {
        ElMessage.warning(i18n.global.t('router.insufficientPermission'))
        router.push({ name: 'ArtistDashboard' })
      } else if (
        serverAdmin
        && curRoute?.meta?.adminPermission
        && typeof store.hasAdminPermission === 'function'
        && !store.hasAdminPermission(curRoute.meta.adminPermission as import('../api/types').AdminPermission)
      ) {
        ElMessage.warning(i18n.global.t('router.insufficientPermission'))
        router.push({ name: 'AdminDashboard' })
      }
      return true
    } catch (err) {
      if (!current()) return false
      const status = (err as { status?: number }).status
      if (status === 401 || status === 403) {
        store.resetSession()
        if (router.currentRoute.value.name !== 'ArtistLogin') {
          if ((err as { code?: string }).code === 'TOTP_BIND_REQUIRED') {
            safeSessionSetItem(TOTP_BIND_REQUIRED_NOTICE_KEY, '1')
          }
          router.push({ name: 'ArtistLogin' })
        }
      } else {
        // F0248: 非鉴权错误（网络/5xx）此前被静默吞掉、零反馈零留痕；此处留痕便于排障。
        // 不弹打断性 UI、不登出：瞬时故障不该踢掉有效会话，与 G-1 静默骨架口径兼容。
        console.warn('[useSessionGuard] 会话服务端校验失败（非 401/403，保持当前会话）', err) // eslint-disable-line no-console -- F0248 失败留痕，不改变降级行为
      }
      return false
    }
  }

  return { validateSession }
}
