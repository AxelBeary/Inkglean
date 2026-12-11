import { statSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'

/** 只定位上传根下的相对路径，读文件/创建文件共用。链接与业务归属由调用方约束。 */
export function resolveUploadPath(root: string, filePath: string): string | null {
  if (isAbsolute(filePath)) return null
  const absolute = resolve(root, filePath)
  const child = relative(root, absolute)
  if (!child || child === '..' || child.startsWith('..' + sep) || isAbsolute(child)) return null
  return absolute
}

/** 客户端回传的路径必须保留所属目录的前缀，并沿用上传接口对双点的限制。 */
export function resolveScopedUploadPath(root: string, filePath: string, prefix: string): string | null {
  if (!filePath.startsWith(prefix) || filePath.includes('..')) return null
  return resolveUploadPath(root, filePath)
}

export function isUploadFile(path: string | null): boolean {
  if (!path) return false
  try {
    return statSync(path).isFile()
  } catch {
    // 文件已移走或目录不可读，均交由调用方按原接口返回缺失或略过。
    return false
  }
}
