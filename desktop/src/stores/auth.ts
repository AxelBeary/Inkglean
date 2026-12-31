// 认证状态（825 波0 地基批）：会话恢复走凭证保险箱（v73 记账式会话，过期权威在服务器设备账本，
// 桌面端不自己算过期）；登录成功把 token/画师信息/设备标识全存 DPAPI 保险箱，禁止明文存储。
import { defineStore } from 'pinia'
import { ref, computed, onScopeDispose } from 'vue'
import { desktopLogin, desktopLogout, type DesktopArtist, type DesktopLoginResult } from '../api/desktop'
import { saveSecret, loadSecret, deleteSecret } from '../bridge/secureStore'
import { isDesktop } from '../bridge/env'
import { floatingKind } from '../bridge/floatingProjection'

const KEY_TOKEN = 'session-token'
const KEY_ARTIST = 'session-artist'
const KEY_DEVICE = 'device-uuid'
// XEND-04: 登录回滚 delete 失败时，磁盘可能残留 token=B / artist=A 的跨账号半态。
// 由于 delete 可能失败，改用「覆盖写无效标记」落地——saveSecret 覆盖同 key 旧值
// （secureStore.ts 注释 + Rust secure_save 覆盖语义），不依赖 delete 成功，也不新增
// 保险箱键（避免动 src-tauri 键白名单/cargo）。restore() 见到本标记一律拒绝恢复。
// 取值刻意非合法 token、非合法 JSON，双重保险（即便漏检也会被 restore 的 JSON.parse 兜住）。
const FORCE_REAUTH_TOMBSTONE = 'FORCE_REAUTH_REQUIRED__v1'
// 827 用户终验整改：本地模式标记落盘（原纯内存，撕出的悬浮小窗是独立页认不出本地态被拦回登录页；
// 重开会话也按上次选择直接进本地，不再逼回登录页重选）。归一同款纪律：读失败当非本地。
const LOCAL_MODE_KEY = 'shihui-desktop-local-mode-v1'
// 只广播会话已变化。悬浮窗按标记重新取投影，不读取保险箱。
const AUTH_CHANGED = 'shihui-desktop-auth-changed'

// 保险箱两把键必须成组读写。WebView2 用同源锁协调各窗，缺少 Web Locks 时串行处理本窗操作。
let vaultQueue = Promise.resolve()
async function withSessionLock(task: () => Promise<void>): Promise<void> {
  if (navigator.locks) {
    await navigator.locks.request('shihui-desktop-session', task)
    return
  }
  const next = vaultQueue.then(task)
  vaultQueue = next.catch(() => {})
  return next
}

function readMarker(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function readLocalModePref(): boolean {
  return readMarker(LOCAL_MODE_KEY) === '1'
}
function writeLocalModePref(on: boolean): void {
  try {
    if (on) localStorage.setItem(LOCAL_MODE_KEY, '1')
    else {
      localStorage.removeItem(LOCAL_MODE_KEY)
      localStorage.setItem(AUTH_CHANGED, crypto.randomUUID())
    }
  } catch {
    /* 非关键路径 */
  }
}

/** 任一凭证被删除或覆盖后，旧会话就不能再从保险箱恢复。 */
async function invalidateSecret(key: string): Promise<boolean> {
  try {
    await deleteSecret(key)
    return true
  } catch {
    try {
      await saveSecret(key, FORCE_REAUTH_TOMBSTONE)
      return true
    } catch {
      return false
    }
  }
}

export const useAuthStore = defineStore('auth', () => {
  const projection = floatingKind()
  const token = ref<string | null>(null)
  const artist = ref<DesktopArtist | null>(null)
  let revision = 0
  let sessionMarker = readMarker(AUTH_CHANGED)
  const loggedIn = computed(() => !!token.value)

  // 双模式（§4.3 审计整包）：loggedIn 即 cloud；未登录时由登录页「暂不登录」进入 local。
  // 827 起标记落盘：撕出的悬浮窗与重开会话都能恢复本地态（路由守卫放行凭据）。
  const localMode = ref(readLocalModePref())
  /** 运行模式：云端（已登录）/ 本地（未登录脱网） */
  const mode = computed<'cloud' | 'local'>(() =>
    (projection ? !localMode.value : loggedIn.value) ? 'cloud' : 'local')
  // 只用本窗递增序号触发卡片重建，换号时无需读取或伪造画师信息。
  const projectionRevision = ref(0)

  function useLocalSession() {
    revision++
    localMode.value = true
    token.value = null
    artist.value = null
  }

  /** 登录页「暂不登录 · 本地模式」入口：放行路由守卫进首页 */
  function enterLocalMode() {
    if (projection) return
    useLocalSession()
    writeLocalModePref(true)
  }

  /** 设备标识：首次启动生成后入保险箱，账本键（同设备重登改账不重复记账） */
  async function ensureDeviceUuid(): Promise<string> {
    let uuid = await loadSecret(KEY_DEVICE)
    if (!uuid) {
      uuid = crypto.randomUUID()
      await saveSecret(KEY_DEVICE, uuid)
    }
    return uuid
  }

  async function restore(): Promise<void> {
    if (projection || !isDesktop() || loggedIn.value || readLocalModePref()) return
    await readSession(false)
  }

  async function readSession(fromOtherWindow: boolean): Promise<void> {
    const current = ++revision
    try {
      await withSessionLock(async () => {
        const [t, a] = await Promise.all([loadSecret(KEY_TOKEN), loadSecret(KEY_ARTIST)])
        if (revision !== current || readLocalModePref()) return
        if (!t || !a || t === FORCE_REAUTH_TOMBSTONE || a === FORCE_REAUTH_TOMBSTONE) return
        const restored = JSON.parse(a) as DesktopArtist
        if (!Number.isSafeInteger(restored?.id)) return
        artist.value = restored
        token.value = t
        localMode.value = false
        sessionMarker = readMarker(AUTH_CHANGED)
        revision++
      })
    } catch {
      // 启动时保持未登录。换号读取失败时不再展示旧账号，也不改其他窗口的选择。
    }
    if (fromOtherWindow && revision === current) useLocalSession()
  }

  function onStorage(event: StorageEvent): void {
    if (event.key !== AUTH_CHANGED && !(event.key === LOCAL_MODE_KEY && event.newValue === '1')) return
    if (projection) {
      localMode.value = readLocalModePref()
      projectionRevision.value++
      return
    }
    if (readLocalModePref()) useLocalSession()
    else void readSession(true)
  }

  if (isDesktop()) {
    window.addEventListener('storage', onStorage)
    onScopeDispose(() => window.removeEventListener('storage', onStorage))
  }

  /** 桌面登录（首发仅 TOTP）；401 错误由调用方按 api.error 文案展示 */
  async function login(qqNumber: string, code: string): Promise<void> {
    if (projection) throw new Error('请在主窗登录')
    const deviceUuid = await ensureDeviceUuid()
    const result = await desktopLogin({ qqNumber, code, deviceUuid })
    await withSessionLock(() => commitLogin(result))
  }

  async function commitLogin(result: DesktopLoginResult): Promise<void> {
    // DTK-01（debug-swarm 11-24）：先完成全部落盘，再原子写内存态。
    // 原实现先置 token/loggedIn 再存 DPAPI：落盘失败会留下「界面报失败但 loggedIn=true、
    // 凭证未落盘」半态（重启丢失且无法回本地模式）。现把内存提交放到两次 saveSecret 之后。
    // TASK2-07：清理由两把凭证组成——旧回滚只 delete(TOKEN) 且吞 delete 失败，若磁盘残留旧 artist，
    // 重启 restore() 会读成 token=B + artist=A 的跨账号错配半态。
    const cleanupErrors: string[] = []
    const noteCleanupFailure = (scope: string, err: unknown): void => {
      const detail = err instanceof Error ? err.message : String(err)
      cleanupErrors.push(`${scope}: ${detail}`)
      // eslint-disable-next-line no-console -- 后续写入成功时不会抛错，仍需保留清理失败的本机诊断。
      console.error(`[auth] ${scope}: ${detail}`)
    }
    const clearBothKeys = async (): Promise<void> => {
      for (const key of [KEY_TOKEN, KEY_ARTIST]) {
        try { await deleteSecret(key) }
        catch (e) { noteCleanupFailure(`回滚清理 ${key} 失败`, e) }
      }
    }

    // 先破坏旧半态：写新 token 前清掉可能残留的旧 artist 键（含历史登录残留）。
    // 此步失败不致命——后续新 artist 覆盖写入即可；若最终失败，错误已记入 cleanupErrors 随原错上报。
    try { await deleteSecret(KEY_ARTIST) }
    catch (e) { noteCleanupFailure('写新凭证前清理旧 artist 失败', e) }

    try {
      await saveSecret(KEY_TOKEN, result.token)
      await saveSecret(KEY_ARTIST, JSON.stringify(result.artist))
    } catch (err) {
      // 任一把写失败：精确回滚 TOKEN + ARTIST 两把，避免只删一把留下跨账号错配；
      // delete 失败 console.error 上报并挂到原错误上，原错误对象/message 不变（调用方展示口径不变）。
      await clearBothKeys()
      // XEND-04：只要有一次 delete 失败，磁盘就可能残留半态（典型：token=B 已落、
      // artist=B 写失败、token 回滚 delete 也失败 → 残留 token=B/artist=A 跨账号错配）。
      // 全部 delete 成功则磁盘干净、无需标记。覆盖写 tombstone 到两把——saveSecret 覆盖同 key
      // 旧值且不依赖 delete 成功，restore() 见标记一律拒绝恢复，强制重新登录/本地模式。
      // 标记写入失败同样如实上报（不吞错），并一并挂到原错误的 secretCleanupErrors。
      if (cleanupErrors.length > 0) {
        for (const key of [KEY_TOKEN, KEY_ARTIST]) {
          try { await saveSecret(key, FORCE_REAUTH_TOMBSTONE) }
          catch (e) { noteCleanupFailure(`写入强制重登标记 ${key} 失败`, e) }
        }
      }
      if (cleanupErrors.length && err instanceof Error) {
        ;(err as Error & { secretCleanupErrors?: string[] }).secretCleanupErrors = cleanupErrors
      }
      throw err
    }
    // 全部落盘成功后一次性提交内存态（loggedIn 由 token 派生，天然原子）
    revision++
    token.value = result.token
    artist.value = result.artist
    localMode.value = false // 登录成功即切云端，本地模式会话语义终止（标记同步清）
    writeLocalModePref(false)
    sessionMarker = readMarker(AUTH_CHANGED)
  }

  /** 登出（切出）：先撕服务端账本再清本地；827 用户终验口径：切出默认回本地模式（用户报障：切出能回本地但需重新选） */
  async function logout(): Promise<void> {
    if (projection) throw new Error('请在主窗切出')
    const current = ++revision
    // 260830 审计 H-2：切出必须先注销服务端会话（bumpTokenVersion → 撕光桌面设备账本），
    // 否则旧 token 在 90 天账本有效期内仍可通过门禁。口径同网页登出＝全端踢人；
    // 网络失败降级为纯本地清理（本地凭证已删，服务端会话由设备账本过期兑底）。
    if (token.value) {
      try {
        await desktopLogout(token.value)
      } catch {
        /* 离线/断网：继续本地清理 */
      }
    }
    await withSessionLock(async () => {
      // 网络响应晚于换号，或在等待保险箱时已完成新登录，均不得删除新会话。
      // 其他窗口可能刚提交成功，storage 事件尚在队列中，须同时核对广播标记。
      if (current !== revision || sessionMarker !== readMarker(AUTH_CHANGED)) return
      const [tokenInvalidated, artistInvalidated] = await Promise.all([
        invalidateSecret(KEY_TOKEN),
        invalidateSecret(KEY_ARTIST)
      ])
      if (current !== revision) return
      // 服务端注销也无法阻止离线恢复；没有任何持久化保护时，保留当前会话供用户重试。
      if (!tokenInvalidated && !artistInvalidated) {
        throw new Error('无法清除本机登录状态，请重试切出。')
      }
      enterLocalMode()
    })
  }

  return { token, artist, loggedIn, localMode, mode, projectionRevision, enterLocalMode, restore, login, logout }
})
