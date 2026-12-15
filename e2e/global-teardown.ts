import { execFileSync, type ChildProcess } from 'child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'fs'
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
      // 先记录句柄，即使 PID 文件写入失败，仍能关闭本轮的服务。
      server = child
      writeFileSync(resolve(dir, '.server-pid'), String(child.pid))
    },
    async cleanup() {
      if (server && !await stopServer(server)) {
        console.warn('⚠️ E2E: 无法确认服务已停止，保留测试目录', dir)
        return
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

/** 读取进程命令行；null = 平台/权限不支持，必须按「无法核身」处理 */
export type CmdLineReader = (pid: number) => string | null

/**
 * PR114 MINOR-7：Windows 无 /proc，但 scripts/accept.ps1:146-148 会在本地 Windows 跑 E2E。
 * 旧实现 `if (!existsSync('/proc')) return true` 使 PID 复用防护空转，可能 SIGKILL 无关进程。
 * Windows 改走 PowerShell `Get-CimInstance Win32_Process` 查 CommandLine（pid 已校验为正整数，
 * 无注入面）；查不到/命令失败一律返回 null，由 looksLikeE2eServer 保守拒绝。
 */
function windowsCmdLine(pid: number): string | null {
  const command = `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`
  for (const shell of ['powershell.exe', 'pwsh']) {
    try {
      const out = execFileSync(shell, ['-NoProfile', '-NonInteractive', '-Command', command], {
        encoding: 'utf8', timeout: 5_000, stdio: ['ignore', 'pipe', 'ignore']
      })
      return out.trim() || null
    } catch {
      // 换下一个 shell 再试；都失败则视为无法核身
    }
  }
  return null
}

/** 按平台读取进程命令行：Linux /proc → Windows CIM → 其它平台返回 null（保守） */
function readProcessCmdLine(pid: number): string | null {
  if (existsSync('/proc')) {
    try {
      return readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ')
    } catch {
      return null
    }
  }
  if (process.platform === 'win32') return windowsCmdLine(pid)
  return null
}

/**
 * F0055 / PR114 MINOR-7: 校验 PID 对应进程确实是本套件的测试服务器（tsx 跑 server/src/index.ts），
 * 防 PID 复用后误杀无关进程。第二参数可注入，供无 /proc 场景的定向回归钉住「不凭存活放行」。
 */
export function looksLikeE2eServer(pid: number, readCmdLine: CmdLineReader = readProcessCmdLine): boolean {
  try {
    const cmdline = readCmdLine(pid)
    // 无法核身 / 命令行不匹配 → 一律 false；绝不退回「仅凭存活就 return true」
    return cmdline != null && cmdline.includes('tsx') && cmdline.includes('src/index.ts')
  } catch {
    return false
  }
}

async function stopServer(server: ChildProcess): Promise<boolean> {
  if (hasExited(server)) return true
  if (!server.pid || !looksLikeE2eServer(server.pid)) return false

  try { server.kill('SIGTERM') } catch { /* 可能已退出，以子进程状态为准 */ }
  if (await waitForChildExit(server, 10_000)) return true
  if (!looksLikeE2eServer(server.pid)) return false
  try { server.kill('SIGKILL') } catch { /* 同上 */ }
  return waitForChildExit(server, 2_000)
}
