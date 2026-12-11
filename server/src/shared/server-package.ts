import { readFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

// 源码与 Windows 安装包位于 server/src，容器编译后为 server/dist/src（构建阶段为 build/src）。
const outputDir = resolve(import.meta.dirname, '../..')
export const serverPackageDir = ['dist', 'build'].includes(basename(outputDir)) ? dirname(outputDir) : outputDir

export function readServerVersion(): string {
  const pkg = JSON.parse(readFileSync(join(serverPackageDir, 'package.json'), 'utf8')) as { version?: string }
  return typeof pkg.version === 'string' && pkg.version ? pkg.version : 'unknown'
}
