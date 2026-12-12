// node --test scripts/restore-ops.test.mjs (Bash, plus pwsh/tar.exe on Windows)
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'restore-ops-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}

// Load the actual menu functions into an isolated project and intercept every Docker call.
const menu = readFileSync(new URL('./menu.sh', import.meta.url), 'utf8')
const entry = menu.indexOf('\ncase "${1:-}" in')
assert.ok(entry > 0)
const fakeDocker = `
docker() {
  case "$1 \${2:-}" in
    'version ') return 0 ;;
    'compose ps') echo demo ;;
    'inspect --format')
      if [ "$scenario" = unknown ]; then return 9; fi
      if [ "$scenario" = offline ] || { [ -e stopped ] && [ "$scenario" != still-running ]; }; then
        echo exited
      else
        echo running
      fi ;;
    'compose stop')
      echo stop >> calls
      [ "$scenario" != stop-error ] || return 7
      touch stopped ;;
    'compose run')
      echo run >> calls
      [[ "$*" = *'--no-deps'* && "$*" = *'--entrypoint sh'* && "$*" = *'restore-db.js'* ]] || return 12
      [ "$scenario" != restore-error ] || return 8 ;;
    'compose start')
      echo start >> calls
      [ "$scenario" != start-error ] || return 6 ;;
    *) echo "unexpected $1 $2" >> calls; return 11 ;;
  esac
}
scenario=$1
act_restore
`

for (const [scenario, expected, success] of [
  ['unknown', [], false],
  ['stop-error', ['stop'], false],
  ['still-running', ['stop'], false],
  ['restore-error', ['stop', 'run'], false],
  ['start-error', ['stop', 'run', 'start'], false],
  ['online', ['stop', 'run', 'start'], true],
  ['offline', ['run'], true],
]) {
  test('menu recovery / ' + scenario, t => {
    const root = fixture(t)
    mkdirSync(join(root, 'scripts'))
    mkdirSync(join(root, 'data/backups'), { recursive: true })
    writeFileSync(join(root, 'data/backups/commission.db.bak-2026-08-02T00-00-00-000Z'), '')
    writeFileSync(join(root, 'calls'), '')
    writeFileSync(join(root, 'scripts/demo.sh'), menu.slice(0, entry) + fakeDocker)
    const result = spawnSync('bash', ['scripts/demo.sh', scenario], { cwd: root, input: '1\nyes\n', encoding: 'utf8' })
    assert.ifError(result.error)
    const calls = readFileSync(join(root, 'calls'), 'utf8').split(/\r?\n/).filter(Boolean)
    assert.deepEqual(calls, expected, result.stdout + result.stderr)
    assert.equal(result.status === 0, success, result.stdout + result.stderr)
  })
}

for (const [layout, entryName, output] of [
  ['server', 'uploads', 'art/a.txt'],
  ['relative', 'art/a.txt', 'art/a.txt'],
  ['relative nested uploads', 'uploads/art/a.txt', 'uploads/art/a.txt'],
]) {
  test('attachment layout / ' + layout, { skip: process.platform !== 'win32' }, t => {
    const root = fixture(t)
    const archive = join(root, 'demo.tar.gz')
    const dest = join(root, 'custom destination')
    mkdirSync(join(root, 'uploads/art'), { recursive: true })
    writeFileSync(join(root, 'uploads/art/a.txt'), 'demo')
    execFileSync('tar.exe', ['-czf', archive, entryName], {
      cwd: layout === 'relative' ? join(root, 'uploads') : root,
    })
    const script = fileURLToPath(new URL('./restore-uploads.ps1', import.meta.url))
    execFileSync('pwsh', ['-NoProfile', '-File', script, '-Archive', archive, '-UploadsDir', dest])
    assert.equal(existsSync(join(dest, 'uploads')), output.startsWith('uploads/'))
    assert.equal(readFileSync(join(dest, output), 'utf8'), 'demo')
  })
}
