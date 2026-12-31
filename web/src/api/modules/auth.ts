// 端点方法 · 认证 · Passkey/TOTP 重绑/二次验证/开箱向导/邀请注册（F-09 自 web/src/api/index.ts 按域纯搬移拆分，端点 URL / 请求方法 / 参数名 / 注释一字未改）
// 由 api/index.ts（barrel）再导出，调用方 import 路径不变

import api, { getJson, postJson, patchJson } from './http'
import type { AuthVerifyResult, AuthMeResult, LogoutResult, OnboardingMode, SetOnboardingModeResult, InviteStatusResult, InviteRegisterRequest, InviteRegisterResult, InviteTotpConfirmRequest, InviteTotpConfirmResult } from '../types'
// DTO 类型统一从 '../types'（barrel）按名取用；inline import('../types') 为原 import('./types') 的路径等价改写

// ─── REQ-040: WebAuthn Passkey + TOTP 重绑 ───
export const webauthnApi = {
  registerOptions: (code: string): Promise<import('../types').WebAuthnRegisterOptions> =>
    postJson('/auth/webauthn/register-options', { code }),
  registerVerify: (credential: unknown): Promise<import('../types').WebAuthnRegisterVerifyResult> =>
    postJson('/auth/webauthn/register-verify', credential),
  loginOptions: (qqNumber: string): Promise<import('../types').WebAuthnLoginOptions> =>
    postJson('/auth/webauthn/login-options', { qqNumber }),
  loginVerify: (credential: unknown): Promise<import('../types').WebAuthnLoginVerifyResult> =>
    postJson('/auth/webauthn/login-verify', credential),
  getCredentials: (): Promise<import('../types').WebAuthnCredentialsResult> =>
    getJson('/auth/webauthn/credentials'),
  updateCredential: (id: number, deviceName: string): Promise<import('../types').WebAuthnUpdateCredentialResult> =>
    patchJson(`/auth/webauthn/credentials/${id}`, { deviceName }),
  deleteCredential: (id: number, code: string): Promise<{ success: boolean }> =>
    api.request('DELETE', `/auth/webauthn/credentials/${id}`, { code })
}

export const totpRebindApi = {
  /** 将当前验证码的校验结果关联到本次重绑。 */
  verifyCurrent: (code: string, tempKey?: string): Promise<{ ok: boolean }> =>
    postJson('/auth/totp/verify-current', tempKey ? { code, tempKey } : { code }),
  rebindInit: (): Promise<import('../types').RebindInitResult> =>
    postJson('/auth/totp/rebind-init'),
  rebindConfirm: (data: Record<string, unknown>): Promise<import('../types').RebindConfirmResult> =>
    postJson('/auth/totp/rebind-confirm', data)
}

// ─── REQ-041: 管理后台二次验证（会话升级） ───
export const stepUpApi = {
  /** 入口级探测：200=已升级且在 30 分钟窗口内；401 STEP_UP_REQUIRED=需弹验证对话框 */
  status: (): Promise<import('../types').StepUpStatusResult> => getJson('/admin/stepup-status'),
  /** 验证并升级会话（TOTP 或 Passkey 二选一），成功重签 token 覆盖 cookie */
  verify: (data: import('../types').StepUpRequest): Promise<import('../types').StepUpResult> =>
    postJson('/auth/step-up', data)
}

// ─── REQ-038/039: 开箱向导（仅未初始化阶段可用） ───
export const setupApi = {
  /** 写入画师入驻方式（9/12 余批补的部署期写入通道；初始化完成后服务端永久 410，届时本向导路由也已销毁） */
  setOnboardingMode: (mode: OnboardingMode, token?: string): Promise<SetOnboardingModeResult> =>
    postJson('/setup/onboarding-mode', { mode, token })
}

// ─── REQ-039: 邀请码注册（公开） ───
export const inviteApi = {
  status: (): Promise<InviteStatusResult> => getJson('/invite/status'),
  register: (data: InviteRegisterRequest): Promise<InviteRegisterResult> => postJson('/invite/register', data),
  totpConfirm: (data: InviteTotpConfirmRequest): Promise<InviteTotpConfirmResult> => postJson('/invite/totp-confirm', data)
}

// ─── 认证 ───
export const authApi = {
  // REQ-027: QQ 号 + TOTP 动态口令登录（替代旧登录码）
  verify: (qqNumber: string, code: string): Promise<AuthVerifyResult> =>
    postJson('/auth/verify', { qqNumber, code }),
  me: (redirectOnUnauthorized = true): Promise<AuthMeResult> => getJson('/auth/me', { redirectOnUnauthorized }),
  // H-2 修复：补全登出接口，清除 httpOnly cookie
  logout: async (): Promise<void> => {
    try {
      const result = await postJson<LogoutResult>('/auth/logout', undefined, { redirectOnUnauthorized: false })
      if (typeof result?.message !== 'string') throw new Error('Unexpected logout response')
    } catch (err) {
      const { status, code } = err as { status?: number; code?: string }
      // 首次撤销已生效但响应丢失时，重试可能收到 TOKEN_REVOKED。
      // 封禁/停用/删号/待绑 TOTP 的 401 同样说明该会话已不可用于任何受保护接口，
      // 继续重试只会把用户永久锁在「无法确认退出」屏；按已登出处理不损失安全性。
      if (status === 401 && (
        code === 'TOKEN_REVOKED' ||
        code === 'NOT_LOGGED_IN' ||
        code === 'SESSION_EXPIRED' ||
        code === 'ACCOUNT_NOT_FOUND' ||
        code === 'ACCOUNT_DISABLED' ||
        code === 'ARTIST_BANNED' ||
        code === 'TOTP_BIND_REQUIRED'
      )) return
      throw err
    }
  }
}
