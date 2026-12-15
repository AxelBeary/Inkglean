// npx tsx e2e/scripts/teardown-pid.regression.ts
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { rethrowSetupErrorAfterCleanup } from '../global-setup.js'
import globalTeardown, { createTestRun, registerCleanup } from '../global-teardown.js'

const setupError = new Error('预登录失败')
for (const failCleanup of [false, true]) {
  const config = {}
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  let calls = 0
  registerCleanup(config, async () => {
    calls++
    await gate
    if (failCleanup) throw new Error('模拟清理失败')
  })
  // 初始化尚未返回时被中断。即使随后初始化也报错，两条清理路径都必须等待同一轮清理。
  const interrupted = globalTeardown(config)
  let settled = false
  const result = rethrowSetupErrorAfterCleanup(() => globalTeardown(config), setupError)
    .catch(error => { settled = true; return error })
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal(calls, 1)
  assert.equal(settled, false, '清理完成前不能返回初始化异常')
  release()
  if (failCleanup) await assert.rejects(interrupted, /模拟清理失败/)
  else await interrupted
  assert.equal(await result, setupError)
  await globalTeardown(config)
  assert.equal(calls, 1)
}
console.log('PASS 中断与初始化异常共用一次清理，完成后再返回原始异常')

function running(child: ChildProcess): boolean {
  return child.exitCode === null && child.signalCode === null
}

// 真实子进程不带 tsx 标志。即使目录里有指向另一进程的旧 PID，也只能停止本轮持有的子进程。
async function startChild() {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore' })
  await once(child, 'spawn')
  return child
}

const first = createTestRun()
let next: ReturnType<typeof createTestRun> | undefined
const children: ChildProcess[] = []
let firstCleaned = false
try {
  next = createTestRun()
  for (const run of [first, next]) {
    mkdirSync(run.uploads)
    writeFileSync(resolve(run.uploads, 'sample.txt'), 'sample')
    writeFileSync(run.database, 'sample')
    writeFileSync(run.tokens, '{}')
    const child = await startChild()
    children.push(child)
    run.trackServer(child)
  }
  writeFileSync(resolve(dirname(first.database), '.server-pid'), String(children[1].pid))
  await first.cleanup()
  assert.ok(!running(children[0]), '本轮子进程应已退出')
  assert.ok(!existsSync(dirname(first.database)), '首轮目录已清理')
  firstCleaned = true
  assert.ok(running(children[1]), '下一轮服务仍在运行')
  assert.ok(existsSync(next.database), '下一轮数据库保留')
  assert.ok(existsSync(resolve(next.uploads, 'sample.txt')), '下一轮上传文件保留')
  assert.ok(existsSync(next.tokens), '下一轮缓存保留')
} finally {
  try {
    try {
      if (!firstCleaned) await first.cleanup()
    } finally {
      await next?.cleanup()
    }
  } finally {
    for (const child of children) {
      if (running(child)) child.kill('SIGKILL')
    }
  }
}
assert.ok(!running(children[1]), '次轮子进程应已退出')
assert.ok(!existsSync(dirname(next.database)), '次轮目录已清理')
console.log('PASS 两轮子进程和临时目录相互隔离，忽略外部 PID')
