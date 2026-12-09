import { failedBackupPreview, inspectBackup } from './backupPreview'

self.onmessage = async (event: MessageEvent<string>) => {
  try {
    self.postMessage(await inspectBackup(event.data))
  } catch {
    // 例如设置 JSON 嵌套过深，无法跨线程传回；确保页面能退出忙碌态。
    self.postMessage(failedBackupPreview('无法读取备份包，请重试'))
  }
}
