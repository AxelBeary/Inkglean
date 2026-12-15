import type { ChildProcess } from 'child_process'
import { mkdtempSync } from 'fs'
import { rm } from 'fs/promises'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'

// 路径和清理函数由同一轮创建。端口释放后，即使下一轮已经启动，也只清理自己的文件。
export function createTestRun() {
  const dir = mkdtempSync(resolve(dirname(fileURLToPath(import.meta.url)), '.run-'))
  let server: ChildProcess | undefined
  return {
    database: resolve(dir, 'test.db'),
    uploads: resolve(dir, 'uploads'),
    tokens: resolve(dir, '.tokens.json'),
    trackServer(child: ChildProcess) {
      server = child
    },
    async cleanup() {
      if (server && !await stopServer(server)) {
        throw new Error(`E2E: 无法确认服务已停止，保留测试目录 ${dir}`)
      }
      // Windows 释放 SQLite 句柄可能稍有延迟。只重试本轮创建的临时目录。
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
      console.log('🧹 E2E: 测试数据已清理')
    }
  }
}

function hasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null
}

async function waitForChildExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (!hasExited(child) && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  return hasExited(child)
}

// 只停止本轮 spawn 返回的子进程，不从磁盘读取或复用 PID。
async function stopServer(server: ChildProcess): Promise<boolean> {
  if (hasExited(server)) return true
  if (!server.pid) return false

  try { server.kill('SIGTERM') } catch { /* 可能已退出，以子进程状态为准 */ }
  if (await waitForChildExit(server, 10_000)) return true
  try { server.kill('SIGKILL') } catch { /* 同上 */ }
  return waitForChildExit(server, 2_000)
}
