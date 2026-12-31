// 模块机制桥（档②波17 二件）：模块目录扫描与文件读取的前端逃生门。
// 纪律同既有桥：纯浏览器环境抛 BridgeUnavailableError；扫描失败由注册表归一为失效态。
import { invoke } from '@tauri-apps/api/core'
import { isDesktop } from './env'
import { BridgeUnavailableError } from './errors'

/** 列出模块目录名（我的文档\拾绘\modules\ 下合法目录） */
export async function listModuleDirs(): Promise<string[]> {
  if (!isDesktop()) throw new BridgeUnavailableError('listModuleDirs')
  return await invoke<string[]>('desktop_list_module_dirs')
}

/** 读模块 manifest.json 原文（校验归 modules/registry） */
export async function readModuleManifest(dirName: string): Promise<string> {
  if (!isDesktop()) throw new BridgeUnavailableError('readModuleManifest')
  return await invoke<string>('desktop_read_module_manifest', { dirName })
}

/** 读模块入口文件原文（panel.js；沙箱帧渲染件用，本件备用） */
export async function readModuleEntry(dirName: string): Promise<string> {
  if (!isDesktop()) throw new BridgeUnavailableError('readModuleEntry')
  return await invoke<string>('desktop_read_module_entry', { dirName })
}

// 扫描取原文和这份原文的内嵌内容比对结果，避免另读一次校验到不同文件。
interface ScannedFile {
  text: string
  matchesSample: boolean
  hasPack: boolean
}

export async function readScannedFile(dirName: string, file: 'manifest' | 'entry'): Promise<ScannedFile> {
  if (!isDesktop()) throw new BridgeUnavailableError('readScannedFile')
  const cmd = file === 'manifest' ? 'desktop_read_module_manifest' : 'desktop_read_module_entry'
  return await invoke<ScannedFile>(cmd, { dirName, withSource: true })
}

/** 一键安装示例模块「稿情气象台」（随壳内嵌；已存在报错不覆盖） */
export async function installSampleModule(): Promise<void> {
  if (!isDesktop()) throw new BridgeUnavailableError('installSampleModule')
  await invoke('desktop_install_sample_module')
}

/** 安装已验证的模块包：由原生层独占创建目录，再写包内三件。 */
export async function installPack(
  dirName: string,
  files: { manifestText: string; entryCode: string; packText: string }
): Promise<void> {
  if (!isDesktop()) throw new BridgeUnavailableError('installPack')
  const { manifestText, entryCode, packText } = files
  try {
    await invoke('desktop_install_module_pack', { dirName, manifestText, entryCode, packText })
  } catch (err) {
    // Tauri 将 Rust 的 Err(String) 作为字符串拒绝；保留具体原因给导入对话框。
    throw typeof err === 'string' ? new Error(err) : err
  }
}
