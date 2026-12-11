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
    execFileSync(process.execPath, [join(source, 'node_modules/typescript/bin/tsc'),
      '-p', 'tsconfig.build.json', '--outDir', join(server, 'dist')], { cwd: source })

    const output = execFileSync(process.execPath, ['--input-type=module', '-e',
      "import { getCurrentVersion } from './dist/src/features/admin/version.service.js'; console.log(JSON.stringify(getCurrentVersion()))"
    ], { cwd: server, encoding: 'utf8', env: { ...process.env, DB_PATH: ':memory:', VERSION_FILE: '', APP_COMMIT: '' } })
    const pkg = JSON.parse(readFileSync(join(server, 'package.json'), 'utf8'))
    expect(JSON.parse(output)).toEqual({ version: pkg.version, ...marker })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
