import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

// 源码和 Windows 安装包位于 server/src，容器产物位于 server/dist/src。
// 两种布局都归属于同一个服务端包；部署标记在该包的上级目录。
function findServerPackageDir(): string | undefined {
  let dir = import.meta.dirname
  while (true) {
    if (existsSync(join(dir, 'package.json'))) return dir
    const parent = dirname(dir)
    if (parent === dir) return undefined
    dir = parent
  }
}

export const serverPackageDir = findServerPackageDir()

export function readServerVersion(): string {
  if (!serverPackageDir) throw new Error('找不到服务端 package.json')
  const pkg = JSON.parse(readFileSync(join(serverPackageDir, 'package.json'), 'utf8')) as { version?: string }
  return typeof pkg.version === 'string' && pkg.version ? pkg.version : 'unknown'
}
