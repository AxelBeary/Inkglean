import { defineStore } from 'pinia'
import { authApi, artistApi } from '../api/index'
import { beginVerification, captureSession, replaceSession } from '../api/modules/session-ownership'
import { i18n } from '../i18n/index'
import { safeGetItem, safeSetItem, safeRemoveItem } from '../utils/storage'
import type {
  AuthVerifyResult,
  ArtistProfileResult,
  AdminRole,
  AdminPermission,
  AdminPrivacyScopes
} from '../api/types'

// ============================================
// 画师状态管理
// token 存 httpOnly cookie（JS 不可读），localStorage 只保留非敏感标记
// REQ-043 I6-e: 单一数据源 = Pinia store；localStorage 仅在 store 初始化时作
// 快速路径引导读取（刷新后免等 /auth/me），写入一律走 store action
// （applySession/logout/setAdminFlag），路由守卫只读 store，不再各自读写 localStorage。
// issue #52-3 修订：/auth/me 对 isAdmin 的修正也必须回写持久标记，否则被降级的管理员
// 每次刷新都拿旧标记过守卫、进管理 UI，直到 /auth/me 返回才纠正（UI 反复误判）。
// ============================================

/** 登录会话画像（authApi.verify 返回的 artist 子集） */
type SessionProfile = AuthVerifyResult['artist']

/** state.profile 可承载登录画像或完整资料 */
type ProfileState = SessionProfile | ArtistProfileResult | null

export interface AdminAccessPatch {
  role?: AdminRole | null
  permissions?: AdminPermission[]
  privacy?: AdminPrivacyScopes | null
}

interface ArtistState {
  publicViewer: { id: number; subdomain: string } | null
  loggedIn: boolean
  profile: ProfileState
  sessionVerified: boolean
  sessionRevision: number
  isAdmin: boolean
  adminRole: AdminRole | null
  adminPermissions: AdminPermission[]
  adminPrivacy: AdminPrivacyScopes | null
  // reauth 只在本页生效：用户已读未撤销提示，允许重新验证身份。
  logoutStatus: 'pending' | 'failed' | 'reauth' | null
}

const LOGOUT_UNCONFIRMED_KEY = 'artist_logout_unconfirmed'

export const useArtistStore = defineStore('artist', {
  state: (): ArtistState => {
    // 刷新或关闭页面时，未确认的登出仍需重试。
    const unconfirmed = safeGetItem(LOGOUT_UNCONFIRMED_KEY) === '1'
    return {
      publicViewer: null,
      loggedIn: !unconfirmed && safeGetItem('artist_logged_in') === '1',
      profile: null,
      sessionVerified: false,
      sessionRevision: 0,
      isAdmin: !unconfirmed && safeGetItem('artist_is_admin') === '1',
      adminRole: null,
      adminPermissions: [],
      adminPrivacy: null,
      logoutStatus: unconfirmed ? 'failed' : null
    }
  },

  getters: {
    artistName: (state): string => state.profile?.name || i18n.global.t('common.artist'),
    subdomain: (state): string => state.profile?.subdomain || '',
    isSiteOwner: (state): boolean => state.isAdmin && state.adminRole === 'owner'
  },

  actions: {
    /**
     * 检查当前登录态是否具备某项管理权限（与后端 RBAC 同源；服务端始终为最终强裁决）。
     * /auth/me 未完成首轮水合前（adminRole===null 且 isAdmin===true）：
     *   - 敏感角色授权页（roles:manage）按 fail-closed 暂隐；
     *   - 其余常规管理入口保持可见，待 /auth/me 返回后即时收敛，避免刷新闪烁。
     */
    hasAdminPermission(permission?: AdminPermission): boolean {
      if (!this.isAdmin) return false
      if (!permission) return true
      if (this.adminRole === 'owner') return true
      // 冷刷新 /auth/me 尚未返回前放行路由挂载，由 AdminLayout 的 useSessionGuard 立即按服务端真值校准；
      // 后端 /api/admin/* 同步做 fail-closed 强校验，防止越权数据泄露。
      if (this.adminRole === null && this.adminPermissions.length === 0) {
        return true
      }
      return this.adminPermissions.includes(permission)
    },

    setAdminAccess(patch: AdminAccessPatch | null): void {
      this.adminRole = patch?.role ?? null
      this.adminPermissions = patch?.permissions ? [...patch.permissions] : []
      this.adminPrivacy = patch?.privacy ? { ...patch.privacy } : null
    },

    /**
     * 会话落地（登录/入驻/Passkey/开箱设置共用）：
     * 同步 store 状态 + 写 localStorage 非敏感标记（唯一写入口之一）
     */
    applySession(profile: ProfileState, isAdmin: boolean, notify = true, adminAccess?: AdminAccessPatch | null): void {
      // WEB-12: 新会话递增序号，使旧在途请求（fetchProfile）失效
      this.sessionRevision = replaceSession()
      this.publicViewer = null
      this.loggedIn = true
      this.sessionVerified = true
      this.isAdmin = !!isAdmin
      this.profile = profile || null
      if (!this.isAdmin) {
        this.setAdminAccess(null)
      } else if (adminAccess !== undefined) {
        this.setAdminAccess(adminAccess)
      }
      // 新会话必须清掉上一轮未确认登出的持久旗标，否则刷新后会被误判为「登出失败」，
      // 此时重试退出会撤销刚取得的新会话。
      safeRemoveItem(LOGOUT_UNCONFIRMED_KEY)
      this.logoutStatus = null
      safeSetItem('artist_logged_in', '1')
      safeSetItem('artist_is_admin', this.isAdmin ? '1' : '0')
      // 同为已登录时布尔标记不会变化。主动登录只广播变更信号，不存身份，也不让被动核验互相唤醒。
      if (notify) safeSetItem('artist_session_change', `${Date.now()}-${this.sessionRevision}`)
    },

    /**
     * issue #52-3: 服务端 /auth/me 修正 isAdmin 的唯一写入口。
     * 内存与 localStorage 快速路径标记必须同步，否则被降级者下次刷新又拿旧标记过守卫。
     */
    setAdminFlag(isAdmin: boolean): void {
      this.isAdmin = !!isAdmin
      if (!this.isAdmin) this.setAdminAccess(null)
      safeSetItem('artist_is_admin', this.isAdmin ? '1' : '0')
    },

    beginSessionVerification(): void {
      this.sessionRevision = beginVerification()
      this.sessionVerified = false
    },

    finishSessionVerification(): void {
      this.sessionVerified = true
    },

    // 登录
    async login(qqNumber: string, code: string): Promise<AuthVerifyResult> {
      const res = await authApi.verify(qqNumber, code)
      // token 已由后端设为 httpOnly cookie，前端只记录非敏感标记
      this.applySession(res.artist, res.isAdmin, true, {
        role: res.adminRole ?? null,
        permissions: res.adminPermissions ?? [],
        privacy: res.adminPrivacy ?? null
      })
      return res
    },

    // 公开页只相信本次服务端核验。登出未确认、组件已离开或中途换号时不接管会话。
    async probePublicSession(current: () => boolean) {
      this.publicViewer = null
      const owner = captureSession()
      if (this.logoutStatus) return null
      try {
        const me = await authApi.me(false)
        if (!current() || !owner.current() || this.logoutStatus) return null
        if (!Number.isSafeInteger(me.id) || me.id <= 0 || typeof me.subdomain !== 'string' || !/^[a-z0-9]{2,20}$/i.test(me.subdomain)) return null
        const accessPatch: AdminAccessPatch | null = me.isAdmin
          ? { role: me.adminRole ?? null, permissions: me.adminPermissions ?? [], privacy: me.adminPrivacy ?? null }
          : null
        if (!this.loggedIn || this.profile?.id !== me.id || this.subdomain !== me.subdomain) {
          // 仅恢复路由守卫所需会话。后台挂载时仍会读取含下架信息的完整资料。
          this.applySession(null, me.isAdmin, false, accessPatch)
        } else {
          if (this.isAdmin !== me.isAdmin) this.setAdminFlag(me.isAdmin)
          if (me.isAdmin) this.setAdminAccess(accessPatch)
        }
        this.publicViewer = { id: me.id, subdomain: me.subdomain }
      } catch (err) {
        const status = (err as { status?: number }).status
        if (current() && owner.current() && this.loggedIn && (status === 401 || status === 403)) {
          this.resetSession()
        }
        return null
      }
    },

    // 获取当前画师信息
    async fetchProfile(): Promise<void> {
      if (!this.loggedIn) return
      // 同一次归属判断覆盖成功回写和 HTTP 层的 401 副作用，重新核验也使旧资料失效。
      const revision = this.sessionRevision
      const current = () => this.loggedIn && revision === this.sessionRevision
      const profile = await artistApi.getProfile(current)
      if (!current()) return
      if (this.profile && (this.profile.id !== profile.id || this.profile.subdomain !== profile.subdomain)) {
        // 资料补全不是登录凭据。撤回旧核验，由布局重新确认当前账号。
        this.beginSessionVerification()
        return
      }
      this.profile = profile
    },

    /**
     * issue #52-1/#52-2: 会话清理的唯一入口（登出与 401 通路共用；$reset 不再承担此职责）。
     * 先递增序号再清态——在途 fetchProfile 的响应到达时会被序号比对拦下。
     */
    resetSession(): void {
      this.sessionRevision = replaceSession()
      this.publicViewer = null
      this.loggedIn = false
      this.sessionVerified = false
      this.profile = null
      this.isAdmin = false
      this.setAdminAccess(null)
      safeRemoveItem('artist_logged_in')
      safeRemoveItem('artist_is_admin')
    },

    // 本地立即清理；未确认标记保留到服务端确认退出或用户重新登录。
    async logout(): Promise<boolean> {
      if (this.logoutStatus === 'pending') return false
      this.logoutStatus = 'pending'
      safeSetItem(LOGOUT_UNCONFIRMED_KEY, '1')
      this.resetSession()
      try {
        await authApi.logout()
      } catch {
        this.logoutStatus = 'failed'
        return false
      }
      safeRemoveItem(LOGOUT_UNCONFIRMED_KEY)
      this.logoutStatus = null
      return true
    }
  }
})
