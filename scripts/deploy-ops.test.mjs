// node --test scripts/deploy-ops.test.mjs (Bash with awk, mktemp and tar)
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

function fixture(t, script, stubs = '', name = 'repo') {
  const dir = mkdtempSync(join(tmpdir(), 'deploy-ops-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const root = join(dir, name)
  mkdirSync(join(root, 'scripts'), { recursive: true })
  const source = readFileSync(new URL('../' + script, import.meta.url), 'utf8')
  const target = 'TARGET="/usr/local/bin/$CMD_NAME"'
  if (script.endsWith('/install-shortcut.sh')) assert.ok(source.includes(target))
  const mocks = `
export TMPDIR="$PWD"
id() { echo 0; }
chown() { :; }
sleep() { :; }
docker() { echo 1.2.3; }
openssl() { echo fixture; }
curl() { echo "\${!#}" >> ping; }
${stubs}
`
  writeFileSync(join(root, script), mocks + source.replace(target, 'TARGET="$PWD/$CMD_NAME"'))
  function run(args = [], input = '', file = script) {
    const result = spawnSync(process.env.BASH_EXE || 'bash', [file, ...args], {
      cwd: root, input, encoding: 'utf8', timeout: 15000,
    })
    assert.ifError(result.error)
    return result
  }
  return { root, run }
}

for (const value of ['bad name\n\n', 'bad..name\n\n', 'demo.test:65536\n\n', 'demo.test\n1234\n']) {
  test('setup rejects malformed input before writing ' + JSON.stringify(value), t => {
    const { root, run } = fixture(t, 'setup.sh')
    assert.equal(run([], value).status, 1)
    assert.equal(existsSync(join(root, '.env')), false)
  })
}

test('setup defaults to localhost and shows the setup link only on first run', t => {
  const { root, run } = fixture(t, 'setup.sh')
  const first = run([], '\n\n')
  assert.equal(first.status, 0)
  assert.ok(first.stdout.includes('直达链接'))
  const env = join(root, '.env')
  const lines = readFileSync(env, 'utf8').split(/\r?\n/)
  assert.ok(lines.includes('DOMAIN=localhost'))
  assert.ok(!lines.some(line => line.startsWith('ADMIN_QQ=')))
  if (process.platform !== 'win32') assert.equal(statSync(env).mode & 0o777, 0o600)
  const second = run([], '\n\n')
  assert.equal(second.status, 0)
  assert.ok(!second.stdout.includes('直达链接'))
})

test('setup fills empty fields, preserves existing values and appends missing keys', t => {
  const { root, run } = fixture(t, 'setup.sh')
  const env = join(root, '.env')
  writeFileSync(env, 'DOMAIN=\r\nADMIN_QQ=12345\n# keep')
  assert.equal(run([], 'my-site.test:8443\n54321\n').status, 0)
  const lines = readFileSync(env, 'utf8').split(/\r?\n/)
  for (const line of ['DOMAIN=my-site.test:8443', 'ADMIN_QQ=12345', '# keep', 'NODE_ENV=production']) {
    assert.ok(lines.includes(line))
  }
  assert.equal(run([], '\n\n').status, 0)
  assert.deepEqual(readFileSync(env, 'utf8').split(/\r?\n/), lines)
})

test('shortcut handles literal directory names and reports legacy wrappers', t => {
  const { root, run } = fixture(t, 'scripts/install-shortcut.sh', '', "O'Brien & Co $Demo")
  writeFileSync(join(root, 'scripts/menu.sh'), 'echo "$1"\n')
  assert.equal(run().status, 0)
  assert.equal(run(['check'], '', 'ink').stdout.trim(), 'check')
  assert.match(run(['--status']).stdout, /状态：可用/)
  writeFileSync(join(root, 'ink'), 'REPO="."\n')
  assert.match(run(['--status']).stdout, /状态：可用/)
})

for (const scenario of ['ok', 'remote-failure', 'local-failure']) {
  test('backup reports only local result and keeps remote details private / ' + scenario, t => {
    const { root, run } = fixture(t, 'scripts/server-backup.sh', `
HEALTHCHECK_PING_URL=fixture
RCLONE_REMOTE=private-destination
RCLONE_KEEP_DAYS=10
docker() {
  case "$1 $2" in
    "compose ps") echo demo ;;
    "inspect --format") echo true ;;
    "compose exec") [ "${scenario}" != local-failure ] ;;
  esac
}
rclone() {
  echo "$1" >> calls
  if compgen -G "$TMPDIR/inkglean-rclone.*" >/dev/null; then touch error-file; fi
  echo private-diagnostic >&2
  [ "${scenario}" != remote-failure ]
}
`)
    writeFileSync(join(root, 'scripts/db-snapshot.cjs'), '')
    mkdirSync(join(root, 'uploads'))
    const result = run()
    const failed = scenario === 'local-failure'
    assert.equal(result.status, failed ? 1 : 0)
    assert.equal(readFileSync(join(root, 'ping'), 'utf8').trim(), failed ? 'fixture/fail' : 'fixture')
    if (!failed) {
      assert.equal(readFileSync(join(root, 'calls'), 'utf8'), 'copy\ncopy\ndelete\ndelete\n')
      assert.match(result.stdout, scenario === 'ok' ? /OK 异地同步/ : /WARN 异地同步失败/)
    } else assert.equal(existsSync(join(root, 'calls')), false)
    assert.doesNotMatch(result.stdout + result.stderr, /private-/)
    assert.equal(existsSync(join(root, 'error-file')), false)
  })
}

test('move rejects an unsupported target before stopping services', t => {
  const { root, run } = fixture(t, 'scripts/move-to-opt.sh', `
MOVE_TO_OPT_REEXEC=1
MOVE_SRC="$PWD"
set -- "\${PWD%/*}/bad target" --yes
docker() { touch docker-called; return 1; }
mv() { return 1; }
crontab() { return 1; }
`)
  assert.equal(run().status, 1)
  assert.equal(existsSync(join(root, 'docker-called')), false)
})

for (const readError of [false, true]) {
  test('move updates only literal repository paths after successful cron read / readError=' + readError, t => {
    const { root, run } = fixture(t, 'scripts/move-to-opt.sh', `
MOVE_TO_OPT_REEXEC=1
MOVE_SRC="$PWD"
set -- "\${PWD%/*}/new" --yes
mv() { mkdir "$2"; }
docker() {
  case "$1 $2" in
    "compose ps") echo fixture ;;
    "inspect --format") echo healthy ;;
    "compose exec") echo ok ;;
  esac
}
crontab() {
  if [ "$1" = -l ]; then
    echo "30 3 * * * cd \\"$MOVE_SRC\\" && $MOVE_SRC/job $MOVE_SRC-old \${MOVE_SRC%/*}/repoX1/job"
    return ${readError ? 1 : 0}
  fi
  cat > ../cron
}
`, 'repo.1')
    const result = run()
    assert.equal(result.status, 0, result.stdout + result.stderr)
    const cron = join(root, '..', 'cron')
    assert.equal(existsSync(cron), !readError)
    if (!readError) {
      const line = readFileSync(cron, 'utf8')
      assert.match(line, /\/new" && .*\/new\/job .*\/repo\.1-old .*\/repoX1\/job/)
    }
  })
}
