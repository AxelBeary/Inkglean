// 每个 WebView 在启动时监听。发送端另开短命通道，导入窗与悬浮窗都收到同一完成通知。
const CHANNEL = 'desktop-backup-restored'
const RECEIPT = 'backup-restore-receipt'

export function listenForBackupRestore(reload: () => void): () => void {
  const channel = new BroadcastChannel(CHANNEL)
  channel.onmessage = reload
  return () => channel.close()
}

export function notifyBackupRestored(backupPath: string): void {
  // sessionStorage 只属导入窗。重载后即使守卫转去登录/引导页，仍能看到成功回执。
  sessionStorage.setItem(RECEIPT, backupPath ? '导入成功（替换前数据已自动备份）' : '导入成功')
  const channel = new BroadcastChannel(CHANNEL)
  channel.postMessage(null)
  channel.close()
}

export function takeBackupReceipt(): string | null {
  const receipt = sessionStorage.getItem(RECEIPT)
  sessionStorage.removeItem(RECEIPT)
  return receipt
}
