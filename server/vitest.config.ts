import { defineConfig } from 'vitest/config'
import { join } from 'path'
import { tmpdir } from 'os'

const testUploadRoot = join(tmpdir(), `commission-test-uploads-${process.pid}`)

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    // TS 收尾迁移完成（2026-08-19）：测试全量 .test.ts，与 tsconfig.tests.json strict 检查对齐
    include: ['tests/**/*.test.ts'],
    testTimeout: 10000,
    // 并行执行（2026-12-04 由串行改为并行）：文件级并行，单文件内仍串行。
    // 依据：本机 28 核实测，全量连跑三次均 225 文件 / 2524 用例全过，串行 339~386s -> 并行 54~55s（约 6~7 倍）。
    // 为什么安全：DB_PATH=:memory: 每 worker 独立库；UPLOAD_DIR 由 vitest-worker-setup.ts 按 worker 号分目录；
    //   全仓仅两处 app.listen 均用 port:0 临时端口，不存在固定端口争用。
    // 回滚：单次 `npx vitest run --no-file-parallelism`，或把本行改回 false。
    fileParallelism: true,
    // 防止 28 核 Windows 下 Vitest forks 池偶发异常退出（worker 崩溃 -> 整文件假红），
    // Windows 限制 4 个 worker；非 Win 平台不受限（undefined = Vitest 默认）。
    maxWorkers: process.platform === 'win32' ? 4 : undefined,
    setupFiles: ['./tests/vitest-worker-setup.ts'],
    env: {
      UPLOAD_DIR_ROOT: testUploadRoot,
      DB_PATH: ':memory:',
      SESSION_SECRET: 'test-secret-key-for-vitest',
      NODE_ENV: 'test',
      TZ: 'Asia/Shanghai', // P1-4: 与生产容器时区一致
      // 事故修复：测试上传文件必须隔离到临时目录，禁止写入真实 uploads/
      UPLOAD_DIR: testUploadRoot
    }
  }
})
