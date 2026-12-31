// node --test scripts/windows-install.test.mjs
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

const root = resolve(import.meta.dirname, '..')
const windows = { skip: process.platform !== 'win32' }
function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'install test-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true, maxRetries: 3 }))
  mkdirSync(join(cwd, 'scripts'))
  return cwd
}

function installer(t) {
  const cwd = fixture(t)
  copyFileSync(join(root, 'install.mjs'), join(cwd, 'install.mjs'))
  // Simulate the entire Docker workflow. Never run package managers or start a server.
  writeFileSync(join(cwd, 'fake.mjs'), `
import cp from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { appendFileSync } from 'node:fs'
const real = cp.spawnSync
cp.spawnSync = (cmd, args, opts) => {
  if (/powershell|icacls/i.test(cmd)) return process.env.TEST_ACL_FAIL ? { status: 1 } : real(cmd, args, opts)
  appendFileSync('commands', JSON.stringify({cmd, args, shell: !!opts?.shell}) + '\\n')
  return { status: cmd === 'docker' ? 0 : 1, stdout: '' }
}
cp.spawn = () => { throw Error('unexpected server launch') }
syncBuiltinESMExports()
`)
  const run = (...args) => spawnSync(process.execPath, ['--import', './fake.mjs', 'install.mjs', '--yes', '--relocated', ...args], { cwd, timeout: 15000 })
  return { cwd, run, config: join(cwd, '.env') }
}

for (const args of [
  ['--docker', '--domain', 'localhost\nEXTRA=1'],
  ['--docker', '--domain', 'localhost/path'],
  ['--native', '--admin-qq', '10003\rEXTRA=1'],
  ['--native', '--admin-qq', 'abc'],
  ['--native', '--port', '65536'],
  ['--native', '--port', '0'],
]) {
  test('invalid installer argument before writes / ' + JSON.stringify(args), t => {
    const { run, config } = installer(t)
    assert.equal(run(...args).status, 1, JSON.stringify(args))
    assert.equal(existsSync(config), false)
  })
}

test('Docker probe stays one argument without a shell, configured values survive', t => {
  const { cwd, run, config } = installer(t)
  writeFileSync(config, 'DOMAIN=\r\nADMIN_QQ=10003\r\n')
  assert.equal(run('--docker', '--domain', 'example.test:8443', '--admin-qq', '10004').status, 0)
  assert.ok(readFileSync(config, 'utf8').startsWith('DOMAIN=example.test:8443\r\nADMIN_QQ=10003\r\n'))
  const calls = readFileSync(join(cwd, 'commands'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.ok(calls.every(c => !c.shell))
  const probe = calls.find(c => c.args.includes('-e'))
  assert.equal(probe.cmd, 'docker')
  assert.equal(probe.args.at(-2), '-e')
  assert.match(probe.args.at(-1), /^fetch\(.*=>/)
})

test('env update treats dollars literally and rejects line breaks before changing the file', t => {
  const { cwd, config } = installer(t)
  const src = readFileSync(join(cwd, 'install.mjs'), 'utf8')
  const entry = src.lastIndexOf('\nmain().catch(')
  assert.ok(entry > 0)
  writeFileSync(config, 'KEY=\n')
  writeFileSync(join(cwd, 'unit.mjs'), src.slice(0, entry) + `
import assert from 'node:assert/strict'
ensureEnv({ KEY: '$&$1$$' })
assert.equal(readFileSync(ENV_FILE, 'utf8'), 'KEY=$&$1$$\\n')
for (const value of ['a\\rb', 'a\\nb']) assert.throws(() => ensureEnv({ ANOTHER: value }))
assert.equal(readFileSync(ENV_FILE, 'utf8'), 'KEY=$&$1$$\\n')
`)
  assert.equal(spawnSync(process.execPath, ['unit.mjs'], { cwd }).status, 0)
})

function powershell(cwd, script, env = {}) {
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';" + script], {
    cwd, env: { ...process.env, PSModulePath: join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/Modules'), ...env }, encoding: 'utf8',
  })
}

function checkAcl(file) {
  powershell(root, `
    $acl = Get-Acl -LiteralPath $env:TEST_CONFIG
    $sids = @([Security.Principal.WindowsIdentity]::GetCurrent().User.Value, 'S-1-5-18', 'S-1-5-32-544') | Sort-Object -Unique
    $actual = $acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]) |
      Where-Object AccessControlType -eq Allow | ForEach-Object { $_.IdentityReference.Value } | Sort-Object -Unique
    if (!$acl.AreAccessRulesProtected -or (Compare-Object $sids $actual)) { throw 'Config ACL mismatch' }
  `, { TEST_CONFIG: file })
}

test('installer secures an existing .env before filling in missing values', windows, t => {
  const { run, config } = installer(t)
  writeFileSync(config, 'DOMAIN=\n')
  execFileSync('icacls.exe', [config, '/grant', '*S-1-1-0:R'])
  assert.equal(run('--docker').status, 0)
  checkAcl(config)
})

test('installer aborts on ACL failure without modifying existing settings', windows, t => {
  const { cwd, config } = installer(t)
  writeFileSync(config, 'DOMAIN=\n')
  const result = spawnSync(process.execPath, ['--import', './fake.mjs', 'install.mjs', '--yes', '--docker'],
    { cwd, env: { ...process.env, TEST_ACL_FAIL: '1' } })
  assert.equal(result.status, 1)
  assert.ok(readFileSync(config, 'utf8') === 'DOMAIN=\n')
})

test('Windows native install runs npm via the Node CLI without shell parsing', windows, t => {
  const { cwd, run } = installer(t)
  assert.equal(run('--native').status, 1) // intercepted npm exits unsuccessfully
  const calls = readFileSync(join(cwd, 'commands'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
  const npm = calls.find(c => c.args.includes('ci'))
  assert.equal(npm.cmd, process.execPath)
  assert.match(npm.args[0], /npm-cli\.js$/)
  assert.equal(npm.shell, false)
})

test('packaged server protects new and existing config and preserves content', windows, t => {
  const cwd = fixture(t)
  mkdirSync(join(cwd, 'server/src'), { recursive: true })
  writeFileSync(join(cwd, 'server/src/index.js'), '')
  writeFileSync(join(cwd, 'commit.txt'), 'test')
  cpSync(join(root, 'server/node_modules/dotenv'), join(cwd, 'server/node_modules/dotenv'), { recursive: true })
  copyFileSync(join(root, 'scripts/windows-server-start.mjs'), join(cwd, 'server/start.mjs'))
  const config = join(cwd, 'server.env')
  const run = () => spawnSync(process.execPath, ['server/start.mjs'], { cwd, env: { ...process.env, INKGLEAN_SERVER_HOME: cwd } })
  assert.equal(run().status, 0)
  checkAcl(config)
  const initial = readFileSync(config)
  execFileSync('icacls.exe', [config, '/inheritance:e', '/grant', '*S-1-1-0:R'])
  assert.equal(run().status, 0)
  assert.ok(initial.equals(readFileSync(config)))
  checkAcl(config)
  // The application decides if setup is complete, so the launcher must allow a retired token.
  const configured = initial.toString().replace(/^SETUP_TOKEN=.*$/m, '')
  assert.notEqual(configured.length, initial.length)
  writeFileSync(config, configured)
  assert.equal(run().status, 0)
  assert.ok(readFileSync(config, 'utf8') === configured)
  checkAcl(config)
})

test('backup accepts only known tiers before calling external operations', windows, t => {
  const cwd = fixture(t)
  copyFileSync(join(root, 'daily-backup.bat'), join(cwd, 'daily-backup.bat'))
  // A command file terminates the calling batch, so record the chosen tier at the first rotation call.
  writeFileSync(join(cwd, 'powershell.cmd'), '@echo %BACKUP_TIER% > started\r\n@exit /b 8\r\n')
  const env = { SystemRoot: process.env.SystemRoot, TEMP: cwd, PATH: cwd, PATHEXT: '.EXE;.CMD' }
  const run = (...args) => spawnSync(process.env.ComSpec, ['/d', '/c', 'daily-backup.bat', ...args], { cwd, env, timeout: 15000 })
  for (const args of [['--tier'], ['--tier', 'other'], ['--tier', 'daily', 'extra'], ['--other']]) {
    assert.equal(run(...args).status, 1, JSON.stringify(args))
    assert.equal(existsSync(join(cwd, 'started')), false)
  }
  for (const tier of [null, 'weekly', 'deploy', 'daily']) {
    assert.equal(run(...(tier ? ['--tier', tier] : [])).status, 8)
    assert.equal(readFileSync(join(cwd, 'started'), 'utf8').trim(), tier || 'daily')
  }
})

test('launcher removes only its own smoke directory after success and failure', windows, t => {
  const cwd = fixture(t)
  const csc = join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe')
  writeFileSync(join(cwd, 'stub.cs'), 'class Stub { static int Main(){return int.Parse(System.Environment.GetEnvironmentVariable("STUB_CODE"));} }')
  execFileSync(csc, ['/nologo', '/out:node.exe', 'stub.cs'], { cwd })
  // A nested dependency in a real server build can put extracted files beyond MAX_PATH.
  const longName = 'x'.repeat(194) + '.js'
  writeFileSync(join(cwd, longName), 'fixture')
  powershell(cwd, `Compress-Archive -LiteralPath node.exe,${longName} -DestinationPath payload.zip`)
  execFileSync(csc, ['/nologo', '/platform:x64', '/r:System.IO.Compression.dll', '/resource:payload.zip,payload',
    '/out:launch.exe', join(root, 'scripts/windows-server-launcher.cs')], { cwd })
  const home = join(cwd, 'home')
  mkdirSync(join(home, 'smoke-keep'), { recursive: true })
  for (const code of [0, 9]) {
    const result = spawnSync(join(cwd, 'launch.exe'), ['--smoke-test'], { cwd, env: { ...process.env, INKGLEAN_SERVER_HOME: home, STUB_CODE: String(code) } })
    assert.equal(result.status, code)
    assert.deepEqual(readdirSync(home), ['smoke-keep'])
  }
})

test('installer --start rejects Node.js below 26 LTS before checking files or launching server', t => {
  const cwd = fixture(t)
  copyFileSync(join(root, 'install.mjs'), join(cwd, 'install.mjs'))
  mkdirSync(join(cwd, 'server', 'node_modules'), { recursive: true })
  mkdirSync(join(cwd, 'web', 'dist'), { recursive: true })
  // Override process.versions.node to simulate Node 22 and fail if server launch is attempted.
  writeFileSync(join(cwd, 'fake-node22.mjs'), `
import cp from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
Object.defineProperty(process, 'versions', { value: { ...process.versions, node: '22.23.5' } })
cp.spawn = () => { throw Error('unexpected server launch') }
syncBuiltinESMExports()
`)
  const result = spawnSync(process.execPath, ['--import', './fake-node22.mjs', 'install.mjs', '--start'], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, INKGLEAN_NO_BROWSER: '1' },
    timeout: 15000,
  })
  assert.equal(result.status, 1)
  assert.match(result.stdout + result.stderr, /Node\.js 26 LTS/)
  assert.doesNotMatch(result.stdout + result.stderr, /unexpected server launch/)
})
