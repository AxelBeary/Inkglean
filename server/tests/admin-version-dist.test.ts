import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { it, expect } from 'vitest'

it('预编译部署从服务端包和同一部署的 data 读取当前版本', () => {
  const source = resolve(import.meta.dirname, '..')
  const root = mkdtempSync(join(source, 'version-dist-test-'))
  const server = join(root, 'server')
  const marker = { commit: 'dist-build', deployedAt: '2026-12-11T08:00:00Z' }
  try {
    mkdirSync(server)
    mkdirSync(join(root, 'data'))
    copyFileSync(join(source, 'package.json'), join(server, 'package.json'))
    writeFileSync(join(root, 'data/version.json'), JSON.stringify(marker))
    // 使用发行构建配置，只编译版本服务及其传递依赖。
    const config = join(root, 'tsconfig.json')
    writeFileSync(config, JSON.stringify({
      extends: join(source, 'tsconfig.build.json'),
      include: [join(source, 'src/features/admin/version.service.ts')],
      compilerOptions: { outDir: join(server, 'dist') }
    }))
    execFileSync(process.execPath, [join(source, 'node_modules/typescript/bin/tsc'), '-p', config], { cwd: source })

    const current = () => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
      "import { getCurrentVersion } from './dist/src/features/admin/version.service.js'; console.log(JSON.stringify(getCurrentVersion()))"
    ], { cwd: server, encoding: 'utf8', env: { ...process.env, DB_PATH: ':memory:', VERSION_FILE: '', APP_COMMIT: '' } }))
    const pkg = JSON.parse(readFileSync(join(server, 'package.json'), 'utf8'))
    expect(current()).toEqual({ version: pkg.version, ...marker })

    // 同仓还有另一份产品清单。部署不完整时仍应独立读到标记，版本显示 unknown。
    writeFileSync(join(root, 'package.json'), JSON.stringify({ type: 'module', version: '9.9.9' }))
    rmSync(join(server, 'package.json'))
    expect(current()).toEqual({ version: 'unknown', ...marker })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
