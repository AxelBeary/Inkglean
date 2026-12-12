import type { Router } from 'vue-router'

interface Receipt {
  trackUrl: string
  orderNo: string
  total: number | null
  style: string
  summary: string
}

// 仅在原下单页与相邻查单页间保留一张回执，离开时释放，不写入浏览器历史或存储。
let pending: { path: string; position: number; receipt: Receipt } | undefined

export function receiptFor(path: string) {
  if (pending && pending.path === path && pending.position === window.history.state?.position) return pending.receipt
}

export function visitProgress(router: Router, path: string, progressPath: string, receipt: Receipt) {
  const position = window.history.state?.position
  if (!pending && typeof position === 'number') {
    pending = { path, position, receipt }
    const stop = router.afterEach((to, _from, failure) => {
      if (!failure) {
        const current = window.history.state?.position
        if (current === position && to.fullPath === path) return
        if (current === position + 1 && to.fullPath === progressPath) return
      }
      pending = undefined
      stop()
    })
  }
  return router.push(progressPath)
}
