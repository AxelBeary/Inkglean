// 每个 WebView 在启动时监听。发送端另开短命通道，导入窗与悬浮窗都收到同一完成通知。
const CHANNEL = 'desktop-backup-restored'
const RECEIPT = 'backup-restore-receipt'

export function listenForBackupRestore(reload: () => void): () => void {
  const channel = new BroadcastChannel(CHANNEL)
  channel.onmessage = reload
  return () => channel.close()
}

export function notifyBackupRestored(backupPath: string): boolean {
  try {
    const channel = new BroadcastChannel(CHANNEL)
    try {
      channel.postMessage(null)
    } finally {
      channel.close()
    }
  } catch {
    return false
  }
  // 消息异步投递；重载前尽力留下成功回执。回执空间不足不能阻断各窗口刷新。
  try {
    sessionStorage.setItem(RECEIPT, backupPath ? '导入成功（替换前数据已自动备份）' : '导入成功')
  } catch { /* 不影响已提交的数据 */ }
  return true
}

export function takeBackupReceipt(): string | null {
  const receipt = sessionStorage.getItem(RECEIPT)
  sessionStorage.removeItem(RECEIPT)
  return receipt
}
