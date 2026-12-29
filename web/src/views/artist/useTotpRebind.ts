import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import type { ComputedRef, Ref } from 'vue'
import { ElMessage } from 'element-plus'
import { webauthnApi, totpRebindApi } from '../../api/index'
import { safeGetItem, safeSetItem, safeRemoveItem } from '../../utils/storage'
import {
  base64UrlToBuffer,
  toCredentialRequestOptions,
  publicKeyCredentialToJSON,
  isBackendError
} from '../../utils/webauthn'
import { PASSKEY_FLOW_HANDLED } from '../../composables/usePasskeyCreate'
import type { usePasskeyCreate } from '../../composables/usePasskeyCreate'
import { REBIND_COOLDOWN_DEFAULT_MS } from '../../constants/account'
import type { WebAuthnCredential, PublicArtistDTO } from '../../api/types'

export interface UseTotpRebindOptions {
  t: (key: string, params?: Record<string, unknown>) => string
  profile: ComputedRef<PublicArtistDTO | null>
  isAdmin: ComputedRef<boolean>
  credentials: Ref<WebAuthnCredential[]>
  credentialsLoading: Ref<boolean>
  loadCredentials: () => Promise<boolean>
  rejectIfRpIdProblem: (rpId?: string) => boolean
  passkeyCreateFlow: ReturnType<typeof usePasskeyCreate>['passkeyCreateFlow']
}

/**
 * TOTP 换绑全流程 + 24h 重绑冷却计时器状态机。
 * 拆自 AccountSecurity.vue（REQ-046 W4-2），与 usePasskeySupport / useCalendarFeed 保持同级组织。
 */
export function useTotpRebind(opts: UseTotpRebindOptions) {
  const {
    t,
    profile,
    isAdmin,
    credentials,
    credentialsLoading,
    loadCredentials,
    rejectIfRpIdProblem,
    passkeyCreateFlow
  } = opts

  const rebindStep = ref<'idle' | 'verify' | 'scan' | 'done'>('idle')
  const rebindMethod = ref<'passkey' | 'code'>('code')
  const rebindLoading = ref(false)
  const rebindQrDataUrl = ref<string | null>(null)
  const rebindTempKey = ref('')
  const currentCode = ref('')
  const newCode = ref('')
  const rebindCooldownMs = ref(0)
  // passkey 重绑（a1 修复后）：Step1 走登录仪式——loginOptions 拿挑战 + credentials.get 产 assertion，暂存到 confirm 时交后端 verifyLogin
  const rebindPasskeyCredential = ref<unknown>(null)

  // ─── 重绑冷却（issue #53-5：本地存「上次重绑时刻」，每次按 Date.now 反算）───
  // 管理员在服务端豁免（auth.routes.ts），前端同口径不禁用
  const cooldownActive = computed(() => rebindCooldownMs.value > 0 && !isAdmin.value)
  let cooldownTimer: ReturnType<typeof setInterval> | null = null

  function cooldownStorageKey(): string {
    const id = profile.value?.id
    return id == null ? '' : `huiyue_totp_rebound_at_${id}`
  }

  /** 剩余量一律由时间戳反算：不做自减计数（后台标签页节流时自减会漂） */
  function syncCooldown() {
    const key = cooldownStorageKey()
    if (!key) { rebindCooldownMs.value = 0; return }
    const raw = safeGetItem(key)
    const at = raw == null ? NaN : Number(raw)
    if (!Number.isFinite(at)) {
      if (raw != null) safeRemoveItem(key) // 脏值按无冷却处理并清掉
      rebindCooldownMs.value = 0
      return
    }
    const remain = at + REBIND_COOLDOWN_DEFAULT_MS - Date.now()
    if (remain <= 0) {
      safeRemoveItem(key)
      rebindCooldownMs.value = 0
      return
    }
    rebindCooldownMs.value = remain
  }

  /** 落盘「距今 remainMs 到期」——成功写满 24h，429 用服务端 remainingMs 校正 */
  function markCooldown(remainMs: number) {
    const remain = Math.max(0, remainMs)
    const key = cooldownStorageKey()
    if (key) {
      if (remain > 0) safeSetItem(key, String(Date.now() + remain - REBIND_COOLDOWN_DEFAULT_MS))
      else safeRemoveItem(key)
    }
    rebindCooldownMs.value = remain
  }

  async function startRebind() {
    rebindStep.value = 'verify'
    rebindLoading.value = true
    try {
      const result = await totpRebindApi.rebindInit()
      // F0289: init 每次都会暂存一个新 secret——passkey 路复用本次结果（含二维码/tempKey），
      // 不再于 verifyWithPasskey 里二次 init，否则首个暂存的 TOTP 新密钥成为孤儿
      rebindQrDataUrl.value = result.qrDataUrl
      rebindTempKey.value = result.tempKey
      if (result.verifyMethod === 'passkey') {
        rebindMethod.value = 'passkey'
      } else {
        rebindMethod.value = 'code'
      }
    } catch (err) {
      if (isBackendError(err) && err.code === 'REBIND_COOLDOWN') {
        rebindStep.value = 'idle'
        markCooldown(typeof err.detail?.remainingMs === 'number'
          ? err.detail.remainingMs
          : REBIND_COOLDOWN_DEFAULT_MS)
      } else {
        rebindStep.value = 'idle'
        ElMessage.error(t('account.totpRebindFailed'))
      }
    } finally {
      rebindLoading.value = false
    }
  }

  async function verifyWithPasskey() {
    if (credentialsLoading.value || rebindLoading.value) return
    await passkeyCreateFlow(async () => {
      const qq = profile.value?.qq_number
      if (!qq) {
        ElMessage.error(t('account.totpRebindFailed'))
        return PASSKEY_FLOW_HANDLED
      }
      // 首次加载失败或列表为空时允许重试，避免退回到无设备列表的公开登录流程。
      if (!credentials.value.length && !await loadCredentials()) return PASSKEY_FLOW_HANDLED
      if (!credentials.value.length) {
        ElMessage.error(t('account.passkeyEmpty'))
        return PASSKEY_FLOW_HANDLED
      }
      const allowCredentials = credentials.value.map(({ credential_id }) => ({
        type: 'public-key' as const, id: base64UrlToBuffer(credential_id)
      }))
      const options = await webauthnApi.loginOptions(qq)
      // 认证选项的 rpId 可选，缺省时浏览器回落当前域名（checkRpId 内部已按此放行）
      if (rejectIfRpIdProblem(options.rpId)) return PASSKEY_FLOW_HANDLED
      const publicKey = { ...toCredentialRequestOptions(options), allowCredentials }
      const credential = await navigator.credentials.get({ publicKey })
      if (!credential) return null
      rebindPasskeyCredential.value = publicKeyCredentialToJSON(credential as PublicKeyCredential)
      // F0289: 复用 startRebind 阶段 init 的二维码/tempKey，不再二次 rebindInit（避免首个 secret 变孤儿）
      // 815 审计 P1-1 修复：无二维码时明示错误，不再渲染残缺表单让用户盲输
      const method = rebindMethod.value
      if (method !== 'passkey' || !rebindQrDataUrl.value) {
        ElMessage.error(t('account.totpRebindFailed'))
        return PASSKEY_FLOW_HANDLED
      }
      rebindStep.value = 'scan'
      return credential
    }, {
      setBusy: (busy) => { rebindLoading.value = busy }
    })
  }

  async function verifyWithCode() {
    if (currentCode.value.length !== 6) return
    rebindLoading.value = true
    try {
      // 先关联本次重绑，扫码期间当前验证码可能过期。
      await totpRebindApi.verifyCurrent(currentCode.value, rebindTempKey.value || undefined)
      rebindStep.value = 'scan'
    } catch (err) {
      ElMessage.error((err as Error).message)
    } finally {
      rebindLoading.value = false
    }
  }

  async function confirmRebind() {
    rebindLoading.value = true
    try {
      const body: Record<string, unknown> = { newCode: newCode.value }
      if (rebindMethod.value === 'code') {
        body.tempKey = rebindTempKey.value
        body.code = currentCode.value
      } else {
        // passkey 路：confirm 携带 Step1 登录仪式 assertion（loginOptions + credentials.get 产出）交后端 verifyLogin；
        // 815 审计 P1-1 修复：同时携带 init 阶段下发的 tempKey，后端消费暂存新密钥
        body.credential = rebindPasskeyCredential.value
        body.tempKey = rebindTempKey.value
      }
      await totpRebindApi.rebindConfirm(body)
      rebindStep.value = 'done'
      // 刷新 store（踢下线后 store 会被清除）
      markCooldown(REBIND_COOLDOWN_DEFAULT_MS)
    } catch {
      ElMessage.error(t('account.totpRebindFailed'))
    } finally {
      rebindLoading.value = false
    }
  }

  onMounted(() => {
    // 冷却键按画师 id 命名，profile 到位（含直链异步拉取）后再读；后续每秒按 Date.now 重算
    cooldownTimer = setInterval(syncCooldown, 1000)
  })

  watch(() => profile.value?.id, () => syncCooldown(), { immediate: true })

  onUnmounted(() => {
    if (cooldownTimer) { clearInterval(cooldownTimer); cooldownTimer = null }
  })

  return {
    rebindStep,
    rebindMethod,
    rebindLoading,
    rebindQrDataUrl,
    currentCode,
    newCode,
    rebindCooldownMs,
    cooldownActive,
    syncCooldown,
    markCooldown,
    startRebind,
    verifyWithPasskey,
    verifyWithCode,
    confirmRebind
  }
}
