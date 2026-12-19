import { safeGetItem } from '../../utils/storage'

// 与 store 共用序号，HTTP 发出前可同步取值，无需反向加载 Pinia。
// 换会话使旧业务结果失效。仅复核时保留同号编辑，但旧 401 不再能撤销新核验。
export let workbenchGeneration = 0
let revision = 0

export function beginVerification() {
  return ++revision
}

export function replaceSession() {
  ++workbenchGeneration
  return beginVerification()
}

export function captureSession() {
  const generation = workbenchGeneration
  const attempt = revision
  // 共享标记可能已更新，当前标签页的 storage 事件还在排队。
  const signal = safeGetItem('artist_session_change')
  const unchanged = () => signal === safeGetItem('artist_session_change')
  return {
    sameWorkbench: () => generation === workbenchGeneration && unchanged(),
    current: () => attempt === revision && unchanged()
  }
}

// KeepAlive 暂存时订阅和异步回调仍会运行。读写共用一个等待点，只有同号恢复才继续。
export let pendingIdentity: Promise<boolean> | undefined

export function pauseArtistRequests() {
  const generation = workbenchGeneration
  let finish!: (sameSession: boolean) => void
  const pending = new Promise<boolean>(resolve => { finish = resolve })
  pendingIdentity = pending
  return (sameSession: boolean) => {
    if (pendingIdentity === pending) {
      pendingIdentity = undefined
      // 离开暂存页时，旧的在途成功响应也不得再接力提交。新账号已另有自己的代次。
      if (!sameSession && generation === workbenchGeneration) ++workbenchGeneration
    }
    finish(sameSession)
  }
}
