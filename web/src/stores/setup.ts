// ============================================
// 开箱设置状态管理（REQ-038）
// ============================================
import { defineStore } from 'pinia'
import { ref } from 'vue'
// 813-fq-tail-shared 战役 S：错误兜底文案走 i18n（setup 命名空间），随当前 locale 即时翻译
import { i18n } from '../i18n/index'

/** 设置接口错误体（Error 扩展 code/status，语义与原 JS 动态属性一致） */
interface SetupApiError extends Error {
  code?: string
  status?: number
}

/** F0259: setup 裸 fetch 统一超时（卡网络时不再永久转圈），口径与 http.ts DEFAULT_TIMEOUT_MS 一致 */
const SETUP_FETCH_TIMEOUT_MS = 15000
/**
 * 计时器必须覆盖到响应体读完：fetch 一 resolve（收到响应头）就清计时器的话，
 * 服务端发完头后卡住 body 会让 res.json() 永不 settle（与 api/modules/http.ts 同一修复口径；
 * abort 会连响应体流一起中止）。consume 回调让「读 body」发生在计时器作用域内。
 */
async function withSetupTimeout<T>(url: string, init: RequestInit, consume: (res: Response) => Promise<T>): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), SETUP_FETCH_TIMEOUT_MS)
  try {
    const res = await fetch(url, { ...init, signal: init.signal ?? controller.signal })
    return await consume(res)
  } finally {
    clearTimeout(timer)
  }
}

/** /api/setup/status 响应体 */
interface SetupStatus {
  initialized: boolean
  tokenRequired: boolean
}

/** /api/setup/admin 响应体（成功路径字段） */
interface SubmitAdminResult {
  artist: { qqNumber: string; name: string }
  totpSecret: string
  otpauthUri: string
}

/** 设置接口的错误响应体（AppError 形状；非 JSON 错误页解析失败时为 undefined） */
interface SetupErrorBody {
  code?: string
  error?: string
}

/** #52-7: 错误体尽力解析——5xx 的 HTML 错误页直接 res.json() 会抛 SyntaxError，盖掉业务错误 */
async function readErrorBody(res: Response): Promise<SetupErrorBody | undefined> {
  try {
    return await res.json() as SetupErrorBody
  } catch {
    return undefined
  }
}

export const useSetupStore = defineStore('setup', () => {
  // 初始化状态
  const initialized = ref(false)
  const tokenRequired = ref(false)

  // 设置令牌（安装口令）
  const setupToken = ref('')

  // 管理员信息
  const adminQq = ref('')
  const totpSecret = ref('')
  const otpauthUri = ref('')

  // 工作室信息
  const studioName = ref('')
  const studioSubdomain = ref('')
  const createStudio = ref(true)

  // 当前步骤（1-5：欢迎 / 管理员 / 画师入驻方式 / 验证器扫码 / 完成）
  // 步号含义的唯一事实源是 SetupWizard.vue 里的 STEP 常量表（9/12 插「入驻方式」步后由 4 步变 5 步）；
  // 本 store 只持有数值、不校验上限，改步数时两处同改。
  const currentStep = ref(1)

  /**
   * 查询设置状态
   * WEB-09 修复：补 catch 分支——网络异常时 fail-open（保持默认 false），
   * 不让 fetch 拒绝传播到调用方导致 onMounted 后续逻辑被跳过
   */
  async function checkStatus(): Promise<SetupStatus> {
    try {
      const data = await withSetupTimeout('/api/setup/status', {}, async (res) => {
        // a3: res.ok 守卫——503/HTML 错误体直接 res.json() 会抛 SyntaxError，与路由守卫分支处理对齐
        if (!res.ok) return null
        return await res.json() as SetupStatus
      })
      if (!data) {
        initialized.value = false
        tokenRequired.value = false
        return { initialized: false, tokenRequired: false }
      }
      initialized.value = data.initialized
      tokenRequired.value = data.tokenRequired
      return data
    } catch {
      // WEB-09: 网络异常 fail-open——tokenRequired 保持 false，向导仍可使用（无口令部署正常走）
      initialized.value = false
      tokenRequired.value = false
      return { initialized: false, tokenRequired: false }
    }
  }

  /**
   * 提交创建管理员
   */
  async function submitAdmin(params: Record<string, unknown>): Promise<SubmitAdminResult> {
    const data = await withSetupTimeout('/api/setup/admin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params)
    }, async (res) => {
      // #52-7: 先判 res.ok 再解析——失败分支的错误体可能不是 JSON（反代 HTML 错误页）
      if (!res.ok) {
        const body = await readErrorBody(res)
        const err = new Error(body?.error || i18n.global.t('setup.submitAdminFailed')) as SetupApiError
        err.code = body?.code
        err.status = res.status
        throw err
      }
      return await res.json() as SubmitAdminResult
    })
    adminQq.value = data.artist.qqNumber
    totpSecret.value = data.totpSecret
    otpauthUri.value = data.otpauthUri
    return data
  }

  /**
   * 确认 TOTP 并完成设置
   */
  async function confirmTotp(code: string): Promise<Record<string, unknown>> {
    const data = await withSetupTimeout('/api/setup/totp-confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ qqNumber: adminQq.value, code })
    }, async (res) => {
      // #52-7: 同 submitAdmin，先判 res.ok 再解析错误体
      if (!res.ok) {
        const body = await readErrorBody(res)
        const err = new Error(body?.error || i18n.global.t('setup.confirmTotpFailed')) as SetupApiError
        err.code = body?.code
        err.status = res.status
        throw err
      }
      return await res.json() as Record<string, unknown>
    })
    initialized.value = true
    totpSecret.value = ''
    otpauthUri.value = ''
    setupToken.value = ''
    adminQq.value = ''
    return data
  }

  return {
    initialized,
    tokenRequired,
    setupToken,
    adminQq,
    totpSecret,
    otpauthUri,
    studioName,
    studioSubdomain,
    createStudio,
    currentStep,
    checkStatus,
    submitAdmin,
    confirmTotp
  }
})
