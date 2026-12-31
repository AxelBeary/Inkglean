<template>
  <div class="account-security artist-scope">
    <!-- v127④：标题对齐全站口径（文楷 28/700，同作品管理/主页设置） -->
    <h2 class="font-display page-title">{{ t('account.title') }}</h2>

    <!-- ═══ 账号信息 ═══ -->
    <div class="group">
      <div class="group-head">
        <span>{{ t('account.accountInfo') }}</span>
      </div>
      <div class="row">
        <div class="field-text">
          <div class="lab">{{ t('account.qqLabel') }}</div>
          <div class="desc">
            {{ t('account.profileHint') }}
            <router-link to="/settings" class="link">{{ t('account.profileLink') }}</router-link>
          </div>
        </div>
        <div class="ctrl"><span class="info-value">{{ profile?.qq_number || '-' }}</span></div>
      </div>
    </div>

    <!-- ═══ TOTP ═══ -->
    <div class="group">
      <div class="group-head">
        <span>{{ t('account.totpSection') }}</span>
        <el-tag v-if="totpVerified" type="success" size="small">{{ t('account.totpBound') }}</el-tag>
        <el-tag v-else type="info" size="small">{{ t('account.totpNotBound') }}</el-tag>
      </div>
      <div class="row">
        <div class="field-text">
          <!-- issue #73-4：删除与 group-head 同键的行内 lab（totpSection），保留 desc -->
          <div class="desc">{{ t('account.totpRowDesc') }}</div>
        </div>
        <div class="ctrl">
          <!-- 已绑定：显示重绑按钮 -->
          <template v-if="totpVerified">
            <el-button v-if="rebindStep === 'idle'" type="primary" size="small" @click="startRebind" :disabled="cooldownActive">
              {{ t('account.totpRebind') }}
            </el-button>
            <p v-if="cooldownActive" class="cooldown-hint">
              {{ t('account.totpRebindCooldown', { hours: Math.ceil(rebindCooldownMs / 3600000) }) }}
            </p>
          </template>
          <div v-else class="unbound-hints">
            <p class="hint-text">{{ t('errors.TOTP_NOT_BOUND') }}</p>
            <!-- 824: 未绑定状态辅助说明（重置/重绑后的后续指引，措辞中性） -->
            <p class="hint-text hint-sub">{{ t('account.totpResetHint') }}</p>
          </div>
        </div>
      </div>

      <!-- 重绑流程 -->
      <div v-if="totpVerified && rebindStep !== 'idle'" class="rebind-flow">
        <!-- Step 1: 验证身份 -->
        <div v-if="rebindStep === 'verify'" class="rebind-step">
          <h3>{{ t('account.totpRebindStep1') }}</h3>
          <p v-if="rebindMethod === 'passkey'" class="step-hint">{{ t('account.totpRebindPasskeyHint') }}</p>
          <p v-else class="step-hint">{{ t('account.totpRebindCodeHint') }}</p>

          <template v-if="rebindMethod === 'passkey'">
            <el-button type="primary" @click="verifyWithPasskey" :loading="rebindLoading" :disabled="loading">
              {{ t('account.passkeyVerifyExisting') }}
            </el-button>
          </template>
          <template v-else>
            <el-input v-model="currentCode" :placeholder="t('login.codePlaceholder')" maxlength="6" class="code-input" />
            <el-button type="primary" @click="verifyWithCode" :loading="rebindLoading" :disabled="currentCode.length !== 6">
              {{ t('common.confirm') }}
            </el-button>
          </template>
        </div>

        <!-- Step 2: 扫码 -->
        <div v-if="rebindStep === 'scan'" class="rebind-step">
          <h3>{{ t('account.totpRebindStep2') }}</h3>
          <div v-if="rebindQrDataUrl" class="qr-wrapper">
            <img :src="rebindQrDataUrl" alt="TOTP QR" class="qr-img" />
          </div>
          <p class="step-hint">{{ t('account.totpRebindNewCodeHint') }}</p>
          <el-input v-model="newCode" :placeholder="t('account.totpRebindNewCodePlaceholder')" maxlength="6" class="code-input" />
          <el-button type="primary" @click="confirmRebind" :loading="rebindLoading" :disabled="newCode.length !== 6">
            {{ t('account.totpRebindConfirm') }}
          </el-button>
        </div>

        <!-- Step 3: 完成 -->
        <div v-if="rebindStep === 'done'" class="rebind-step">
          <h3>{{ t('account.totpRebindDone') }}</h3>
          <el-alert type="success" :title="t('account.totpRebindSuccess')" :closable="false" show-icon />
        </div>
      </div>
    </div>

    <!-- ═══ Passkey ═══ -->
    <div class="group">
      <div class="group-head">
        <span>{{ t('account.passkeySection') }}</span>
      </div>
      <div class="row">
        <div class="field-text">
          <!-- issue #73-4：删除与 group-head 同键的行内 lab（passkeySection），保留 desc -->
          <div class="desc">{{ t('account.passkeyRowDesc') }}</div>
        </div>
        <div class="ctrl">
          <div v-if="!passkeySupported" class="unsupported-hint">
            <el-icon><WarningFilled /></el-icon>
            <span>{{ t('account.passkeyNotSupported') }}</span>
          </div>

          <div v-else class="passkey-actions">
            <el-input
              v-model="enrollmentCode"
              :aria-label="t('account.passkeyCodeLabel')"
              :placeholder="t('account.passkeyCodeLabel')"
              autocomplete="one-time-code"
              inputmode="numeric"
              maxlength="6"
              class="code-input"
              :disabled="!!registering"
              @keyup.enter="onEnter($event, () => registerPasskey('platform'))"
            />
            <el-button type="primary" :loading="registering === 'platform'" :disabled="!canRegisterLocal" @click="registerPasskey('platform')">
              {{ registering === 'platform' ? t('account.passkeyRegistering') : t('account.passkeyRegister') }}
            </el-button>
            <el-button :loading="registering === 'cross-platform'" :disabled="!canRegisterPasskey" @click="registerPasskey('cross-platform')">
              {{ registering === 'cross-platform' ? t('account.passkeyRegistering') : t('account.passkeyExternal') }}
            </el-button>
          </div>
          <p v-if="platformStatus === 'unavailable'" class="empty-hint" role="status">{{ t('account.passkeyLocalUnavailable') }}</p>
          <p v-else-if="passkeySupported && !credentials.length && !loading" class="empty-hint">{{ t('account.passkeyEmpty') }}</p>
        </div>
      </div>

      <div v-if="loading" class="loading-hint">
        <el-icon class="loading-icon"><Loading /></el-icon>
      </div>

      <el-table v-if="credentials.length > 0" :data="credentials" class="cred-table" size="small">
        <el-table-column :label="t('account.passkeyDeviceName')" min-width="140">
          <template #default="{ row }">
            <el-input v-if="editingId === row.id" v-model="editName" size="small" class="edit-name-input" @keyup.enter="onEnter($event, () => saveName(row.id))" />
            <span v-else>{{ row.device_name || '-' }}</span>
          </template>
        </el-table-column>
        <el-table-column :label="t('account.passkeyLastUsed')" width="150">
          <template #default="{ row }">
            {{ row.last_used_at ? formatDate(row.last_used_at) : t('account.passkeyNeverUsed') }}
          </template>
        </el-table-column>
        <el-table-column :label="t('common.actions')" width="140">
          <template #default="{ row }">
            <el-button v-if="editingId === row.id" text size="small" :loading="savingNameId === row.id" :disabled="savingNameId != null" @click="saveName(row.id)">{{ t('common.save') }}</el-button>
            <el-button v-else text size="small" @click="startEdit(row)">{{ t('common.edit') }}</el-button>
            <el-button text size="small" type="danger" :loading="deletingId === row.id" :disabled="deletingId != null" @click="deleteCredential(row.id)">{{ t('account.passkeyDelete') }}</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <!-- ═══ 桌面端登录设备（H-3：设备账本，本人可撕账移除自己的桌面登录） ═══ -->
    <div class="group">
      <div class="group-head">
        <span>{{ t('account.devicesSection') }}</span>
      </div>
      <div class="row">
        <div class="field-text">
          <!-- issue #73-4：删除与 group-head 同键的行内 lab（devicesSection），保留 desc -->
          <div class="desc">{{ t('account.devicesRowDesc') }}</div>
        </div>
      </div>

      <div v-if="devicesLoading" class="loading-hint">
        <el-icon class="loading-icon"><Loading /></el-icon>
      </div>
      <div v-else-if="devicesError" class="devices-error">
        <p class="hint-text">{{ devicesError }}</p>
        <el-button size="small" @click="loadDevices">{{ t('common.loadRetry') }}</el-button>
      </div>
      <template v-else>
        <div v-if="devices.length === 0" class="empty-hint">
          {{ t('account.devicesEmpty') }}
        </div>
        <el-table v-else :data="devices" class="cred-table" size="small">
          <el-table-column :label="t('account.devicesName')" min-width="140">
            <template #default="{ row }">
              <span>{{ row.device_name || '-' }}</span>
            </template>
          </el-table-column>
          <el-table-column :label="t('account.devicesLastActive')" width="150">
            <template #default="{ row }">{{ formatDate(row.last_active_at) }}</template>
          </el-table-column>
          <el-table-column :label="t('account.devicesExpires')" width="150">
            <template #default="{ row }">{{ formatDate(row.expires_at) }}</template>
          </el-table-column>
          <el-table-column :label="t('account.devicesIp')" width="130">
            <template #default="{ row }">{{ row.login_ip || '-' }}</template>
          </el-table-column>
          <el-table-column :label="t('common.actions')" width="110">
            <template #default="{ row }">
              <el-popconfirm :title="t('account.devicesRemoveConfirm')" @confirm="removeDevice(row.id)">
                <template #reference>
                  <el-button text size="small" type="danger" :loading="removingDeviceId === row.id" :disabled="removingDeviceId != null">{{ t('common.remove') }}</el-button>
                </template>
              </el-popconfirm>
            </template>
          </el-table-column>
        </el-table>
      </template>
    </div>

    <!-- ═══ 日历订阅（ICS）——oimimo 吸纳批一：手机日历同步排期与截稿日 ═══ -->
    <div class="group">
      <div class="group-head">
        <span>{{ t('account.feedSection') }}</span>
      </div>
      <div class="row">
        <div class="field-text">
          <div class="lab">{{ t('account.feedTitle') }}</div>
          <div class="desc">{{ t('account.feedDesc') }}</div>
        </div>
        <div class="ctrl">
          <el-switch v-model="feedEnabled" :loading="feedSaving" @change="onFeedToggle" />
        </div>
      </div>
      <div v-if="feedEnabled && feedFullUrl" class="row feed-url-row">
        <div class="field-text">
          <div class="lab">{{ t('account.feedUrlLabel') }}</div>
          <div class="desc">{{ t('account.feedUrlDesc') }}</div>
        </div>
        <div class="ctrl feed-url-ctrl">
          <el-input :model-value="feedFullUrl" readonly size="small" class="feed-url-input" />
          <el-button size="small" @click="copyFeedUrl">{{ t('account.feedCopy') }}</el-button>
          <el-popconfirm :title="t('account.feedRotateConfirm')" @confirm="rotateFeed">
            <template #reference>
              <el-button size="small" :loading="feedRotating">{{ t('account.feedRotate') }}</el-button>
            </template>
          </el-popconfirm>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useArtistStore } from '../../stores/artist'
import { webauthnApi, totpRebindApi, artistApi } from '../../api/index'
import { WarningFilled, Loading } from '@element-plus/icons-vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { usePasskeySupport } from './usePasskeySupport'
import { useCalendarFeed } from './useCalendarFeed'
import { safeGetItem, safeSetItem, safeRemoveItem } from '../../utils/storage'
import {
  base64UrlToBuffer,
  toCredentialCreationOptions,
  toCredentialRequestOptions,
  publicKeyCredentialToJSON,
  isBackendError,
  checkRpId,
  rpIdProblemKey
} from '../../utils/webauthn'
import { usePasskeyCreate, PASSKEY_FLOW_HANDLED } from '../../composables/usePasskeyCreate'
import { REBIND_COOLDOWN_DEFAULT_MS } from '../../constants/account'
import type { WebAuthnCredential, PublicArtistDTO, DesktopDevice } from '../../api/types'

const { t } = useI18n()
const { passkeyCreateFlow } = usePasskeyCreate()
const store = useArtistStore()
// JS store 无类型推导，收敛到 PublicArtistDTO（含 qq_number/totp_verified）——诚实断言非 any
const profile = computed(() => (store.profile ?? null) as PublicArtistDTO | null)

// ─── Passkey 支持检测 ───
const { passkeySupported, platformStatus, canUsePlatform } = usePasskeySupport()

// ─── 凭据管理 ───
const credentials = ref<WebAuthnCredential[]>([])
const loading = ref(false)
const registering = ref<AuthenticatorAttachment | null>(null)
const enrollmentCode = ref('')
const canRegisterPasskey = computed(() => !registering.value && /^[0-9]{6}$/.test(enrollmentCode.value))
const canRegisterLocal = computed(() => canRegisterPasskey.value && canUsePlatform.value)
const editingId = ref<number | null>(null)
/** a1: 改名/删除在途标记——双击/连点防重复请求 */
const savingNameId = ref<number | null>(null)
const deletingId = ref<number | null>(null)
const editName = ref('')

async function loadCredentials() {
  loading.value = true
  try {
    const res = await webauthnApi.getCredentials()
    credentials.value = res.credentials
    return true
  } catch {
    credentials.value = []
    ElMessage.error(t('account.passkeyLoadFailed'))
    return false
  }
  finally { loading.value = false }
}

/**
 * rp.id 前置归因（2026-11-27 报障修复，Edge Dev 无法注册 Passkey）：
 * rp.id 与当前访问域名不符、或服务器把域名配成 IP 时，浏览器只会抛一句 SecurityError
 * 「This is an invalid domain.」，旧实现把它归成「浏览器不支持（需 HTTPS 或 localhost）」，
 * 把排查方向指错了——而本页按钮能渲染就说明 HTTPS 与 PublicKeyCredential 都正常。
 * 注册（create）与重绑（get）两处共用本判定，防两条路径的文案与口径各自漂移。
 * @returns 有问题时已提示并返回 true（调用方 return PASSKEY_FLOW_HANDLED）
 */
function rejectIfRpIdProblem(rpId: string | undefined): boolean {
  const problem = checkRpId(rpId, location.hostname)
  if (!problem) return false
  ElMessage.error(t(rpIdProblemKey(problem), { rpId, host: location.hostname }))
  return true
}

function onEnter(e: Event, fn: () => unknown) { if (!(e as KeyboardEvent).isComposing && (e as KeyboardEvent).keyCode !== 229) fn() }

async function registerPasskey(attachment: AuthenticatorAttachment) {
  if (attachment === 'platform' ? !canRegisterLocal.value : !canRegisterPasskey.value) return
  const code = enrollmentCode.value
  enrollmentCode.value = ''
  await passkeyCreateFlow(async () => {
    const options = await webauthnApi.registerOptions(code).catch((err: unknown) => {
      if (!isBackendError(err) || !err.message) throw err
      ElMessage.error(err.message)
      return null
    })
    if (!options) return PASSKEY_FLOW_HANDLED
    if (rejectIfRpIdProblem(options.rp.id)) return PASSKEY_FLOW_HANDLED
    const publicKey = toCredentialCreationOptions(options)
    publicKey.authenticatorSelection = { ...publicKey.authenticatorSelection, authenticatorAttachment: attachment }
    const credential = await navigator.credentials.create({ publicKey })
    if (!credential) return null
    const pubCred = credential as PublicKeyCredential
    await webauthnApi.registerVerify({
      ...publicKeyCredentialToJSON(pubCred),
      authenticatorAttachment: pubCred.authenticatorAttachment
    })
    await loadCredentials()
    return credential
  }, {
    setBusy: (busy) => { registering.value = busy ? attachment : null },
    onInvalidState: async () => {
      ElMessage.info(t('account.passkeyAlreadyRegistered'))
      await loadCredentials()
    }
  })
}

function startEdit(row: WebAuthnCredential) {
  editingId.value = row.id
  editName.value = row.device_name || ''
}

async function saveName(id: number) {
  if (!editName.value.trim() || savingNameId.value != null) return
  savingNameId.value = id
  try {
    await webauthnApi.updateCredential(id, editName.value.trim())
    editingId.value = null
    editName.value = ''
    await loadCredentials()
  } catch {
    ElMessage.error(t('account.passkeyRenameFailed'))
  } finally {
    savingNameId.value = null
  }
}

async function deleteCredential(id: number) {
  if (deletingId.value != null) return
  deletingId.value = id
  try {
    const { value } = await ElMessageBox.prompt(t('account.passkeyDeleteConfirm'), t('account.passkeySection'), {
      inputPlaceholder: t('account.totpRebindCodeHint'),
      inputPattern: /^[0-9]{6}$/,
      inputErrorMessage: t('account.totpRebindCodeHint'),
      confirmButtonText: t('account.passkeyDelete'),
      cancelButtonText: t('common.cancel'),
      confirmButtonType: 'danger'
    })
    await webauthnApi.deleteCredential(id, value)
    await loadCredentials()
  } catch (err) {
    if (err === 'cancel' || err === 'close') return
    ElMessage.error(err instanceof Error ? err.message : t('account.passkeyDeleteFailed'))
  } finally {
    deletingId.value = null
  }
}

// ─── 桌面端登录设备（H-3：设备账本，本人可撕账移除自己的桌面登录） ───
const devices = ref<DesktopDevice[]>([])
const devicesLoading = ref(false)
const devicesError = ref('')
/** a1 同款在途锁：移除按钮防双击重复请求 */
const removingDeviceId = ref<number | null>(null)

async function loadDevices() {
  devicesLoading.value = true
  devicesError.value = ''
  try {
    const res = await artistApi.getMyDevices()
    devices.value = res.devices
  } catch {
    devicesError.value = t('account.devicesLoadFailed')
  } finally {
    devicesLoading.value = false
  }
}

async function removeDevice(id: number) {
  if (removingDeviceId.value != null) return
  removingDeviceId.value = id
  try {
    await artistApi.revokeMyDevice(id)
    await loadDevices()
  } catch {
    ElMessage.error(t('account.devicesRemoveFailed'))
  } finally {
    removingDeviceId.value = null
  }
}

// ─── TOTP ───
const totpVerified = computed(() => {
  return profile.value?.totp_verified === 1
})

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
const isAdmin = computed(() => store.isAdmin === true)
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
  if (loading.value || rebindLoading.value) return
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

// ─── 日历订阅（ICS，oimimo 吸纳批一）───
const { feedEnabled, feedFullUrl, feedSaving, feedRotating, loadFeed, onFeedToggle, copyFeedUrl, rotateFeed } = useCalendarFeed()

// ─── 工具函数 ───
// F0287: 改用与 F0277 parseDeadlineDate 同口径的可单测 helper——含 T(ISO-Z/带时区)原样解析，
// 仅空格格式补 T+Z；原实现先剥 Z 再判 includes('T') 会让 ISO-Z 串丢时区反向偏 8 小时
import { formatDeviceDate } from './formatDeviceDate'
function formatDate(dateStr: string): string {
  return formatDeviceDate(dateStr)
}

onMounted(() => {
  // 817 修复：直链/刷新进入账号页时 store 可能尚无 profile（登录标记在 localStorage，
  // profile 只在登录/仪表盘等路径加载）；补齐拉取，避免账号信息行（如 QQ）误显「-」。
  // Passkey 取消路径本身不触碰 profile，此处只保证展示数据存在，不覆盖既有值。
  if (!store.profile) {
    store.fetchProfile().catch(() => { /* 拉取失败不阻塞页面，行内仍以「-」兜底 */ })
  }
  if (passkeySupported) loadCredentials()
  loadFeed()
  loadDevices()
  // 冷却键按画师 id 命名，profile 到位（含直链异步拉取）后再读；后续每秒按 Date.now 重算
  cooldownTimer = setInterval(syncCooldown, 1000)
})

watch(() => profile.value?.id, () => syncCooldown(), { immediate: true })

onUnmounted(() => {
  if (cooldownTimer) { clearInterval(cooldownTimer); cooldownTimer = null }
})
</script>

<style scoped>
/* v127④：去居中窄列（原 640px + margin auto），改与主页设置同口径的左对齐 860px 内容带 */
/* 页宽归一批：移除页级限宽 860px，交给 ArtistLayout 内容容器统一管（--page-max-w） */
.account-security {
  max-width: none;
}
.page-title {
  font-size: calc(var(--font-scale, 1) * 28px);
  font-weight: 700;
  margin: 0;
  color: var(--ink);
  letter-spacing: .02em;
}

/* 818-H 三原则：分组卡片收纳，组头带朱砂小印点（v127④：margin 口径对齐其他页 16px 上下） */
.group {
  margin: 16px 0;
  padding: 4px 24px 16px;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: var(--r-l);
  box-shadow: var(--sh-1);
}
.group-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 16px 0 8px;
  font-size: 16px;
  font-weight: 700;
  color: var(--ink);
}
.group-head::before {
  content: ""; width: 8px; height: 8px; flex: none;
  background: var(--zs); border-radius: var(--r-paper);
}

/* 818-H 三原则：一行一事，说明在左控件在右，栅格对齐 */
.row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 16px;
  align-items: center;
  padding: 12px 0;
  border-top: 1px solid var(--line);
}
.field-text { min-width: 0; }
.lab { font-size: 15px; color: var(--ink); }
.desc { font-size: 13px; color: var(--ink3); margin-top: 4px; max-width: 520px; line-height: 1.5; }
.ctrl { min-width: 0; }
.info-value {
  font-size: calc(var(--font-scale, 1) * 15px);
  color: var(--ink);
  font-weight: 600;
}
.link {
  color: var(--hq);
  text-decoration: none;
}
.link:hover {
  text-decoration: underline;
}
.hint-text {
  margin: 0;
  font-size: calc(var(--font-scale, 1) * 13px);
  color: var(--ink3);
}
/* 824: 未绑定辅助说明（次一级字号，不抢主提示） */
.hint-sub {
  margin-top: 8px;
  font-size: calc(var(--font-scale, 1) * 12px);
  line-height: 1.6;
}
.cooldown-hint {
  margin: 8px 0 0;
  font-size: calc(var(--font-scale, 1) * 12px);
  color: var(--zs);
}
.rebind-flow {
  margin-top: 12px;
}
.rebind-step {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.rebind-step h3 {
  margin: 0;
  font-size: calc(var(--font-scale, 1) * 14px);
  font-weight: 600;
}
.step-hint {
  margin: 0;
  font-size: calc(var(--font-scale, 1) * 13px);
  color: var(--ink2);
}
.passkey-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.passkey-actions .code-input { width: 200px; }
.passkey-actions .el-button { margin-inline-start: 0; }
.passkey-actions + .empty-hint { max-width: 460px; }
.code-input {
  max-width: 200px;
}
.qr-wrapper {
  display: flex;
  justify-content: center;
  padding: 8px 0;
}
.qr-img {
  width: 160px;
  height: 160px;
}
.unsupported-hint {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: calc(var(--font-scale, 1) * 13px);
  color: var(--ink3);
}
.unsupported-hint .el-icon {
  font-size: 16px;
  color: var(--th);
}
.empty-hint {
  margin-top: 12px;
  font-size: calc(var(--font-scale, 1) * 13px);
  color: var(--ink3);
}
/* 桌面设备清单加载失败态：错误文案 + 重试按钮纵向排布 */
.devices-error {
  padding: 12px 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
}
.loading-hint {
  padding: 20px 0;
  text-align: center;
}
.loading-icon {
  animation: spin 1s linear infinite;
  font-size: 24px;
  color: var(--ink3);
}
@keyframes spin {
  to { transform: rotate(360deg); }
}
.cred-table {
  margin-top: 12px;
}
.edit-name-input {
  max-width: 160px;
}

/* 日历订阅（ICS）：链接行控件竖排（输入框+两按钮），窄屏随 row 单列降级 */
.feed-url-ctrl {
  display: flex;
  flex-direction: column;
  gap: 8px;
  align-items: stretch;
  min-width: 280px;
}
.feed-url-input :deep(.el-input__inner) {
  font-size: calc(var(--font-scale, 1) * 12px);
}

/* 页宽容器查询收尾批：行堆叠断点改认容器宽（ArtistLayout 已设 container-type） */
@container (max-width: 720px) {
  .row { grid-template-columns: 1fr; }
  .feed-url-ctrl { min-width: 0; }
}
</style>
