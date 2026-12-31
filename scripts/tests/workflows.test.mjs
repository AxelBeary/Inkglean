// node --test scripts/tests/workflows.test.mjs (Bash + PowerShell 7)
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const dir = fileURLToPath(new URL('../../.github/workflows/', import.meta.url))
const files = readdirSync(dir).filter(name => /\.ya?ml$/.test(name))
const read = name => readFileSync(join(dir, name), 'utf8').replaceAll('\r\n', '\n')
const docker = read('docker-publish.yml')
const desktop = read('desktop-release.yml')

function step(workflow, name) {
  const section = workflow.split('      - name: ').find(s => s.startsWith(name))
  const body = section?.match(/^        run: \|\n((?:          .*\n|\n)+)/m)
  assert.ok(body, name)
  return body[1].replace(/^          /gm, '')
}

test('pin actions, discard checkout credentials and keep expressions out of shell scripts', () => {
  for (const file of files) {
    const lines = read(file).split('\n')
    for (const [i, line] of lines.entries()) {
      if (/^\s*(?:- )?uses:/.test(line)) {
        assert.ok(/@[a-f0-9]{40}(?:\s|$)/.test(line), file + ' must pin ' + line)
        if (line.includes('actions/checkout@')) {
          assert.ok(lines[i + 1].trim() === 'with:' && lines[i + 2].trim() === 'persist-credentials: false', file)
        }
      }
      if (/^\s*(?:- )?run:/.test(line)) {
        assert.ok(!line.includes('${{'), file)
        for (let j = i + 1; lines[j]?.startsWith('          ') || lines[j] === ''; j++) {
          assert.ok(!lines[j].includes('${{'), file)
        }
      }
    }
  }
})

test('serialize releases and restrict scan input', () => {
  for (const yaml of [desktop, docker]) {
    assert.ok(/\n  group: [a-z-]+\n  cancel-in-progress: false/.test(yaml))
    assert.ok(yaml.includes('timeout-minutes:'))
  }
  const scan = step(docker, 'Scan image')
  assert.match(scan, /aquasec\/trivy:\S+@sha256:[a-f0-9]{64} image/)
  assert.match(scan, /:\/scan\/image\.tar:ro/)
  assert.match(scan, /--severity CRITICAL --ignore-unfixed --exit-code 1/)
  assert.ok(!read('server-release.yml').includes('archive:'))
})

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'workflows-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  return cwd
}

test('image tags follow the stable release on the checked-out commit', t => {
  const cwd = fixture(t)
  const script = step(docker, 'Resolve image name')
  const run = (tag, ref = 'refs/heads/master', sha = 'abcd') => {
    const result = spawnSync(process.env.BASH_EXE || 'bash', ['-e', '-c',
      'git() { if [[ "$1" = rev-parse ]]; then echo "$TAG_SHA"; fi; }\n' + script], {
      encoding: 'utf8', cwd, env: {
        PATH: process.env.PATH, GITHUB_ENV: 'env', GITHUB_REF: ref,
        GITHUB_SHA: 'abcd', GITHUB_REPOSITORY_OWNER: 'Owner', TAG_SHA: sha,
        EXTRA_TAG: tag, DEFAULT_BRANCH: 'master',
      },
    })
    assert.ifError(result.error)
    return result.status
  }
  assert.equal(run(''), 0)
  assert.equal(run('v1.2.3'), 0)
  assert.equal(run('', 'refs/tags/v2.0.0'), 0)
  assert.match(readFileSync(join(cwd, 'env'), 'utf8'), /VERSION_TAG=v2\.0\.0/)
  for (const tag of ['latest', 'sha-abcd', 'v1.2.3-rc', 'v1.2.3\n', 'v1.02.3']) {
    assert.notEqual(run(tag), 0)
  }
  assert.notEqual(run('v1.2.3', 'refs/heads/master', 'ef00'), 0)
  assert.notEqual(run('', 'refs/heads/feature'), 0)
  assert.notEqual(run('v1.2.3', 'refs/tags/v2.0.0'), 0)
})

test('desktop signing requires a stable version from the default branch and an advancing channel', t => {
  const cwd = fixture(t)
  mkdirSync(join(cwd, 'src-tauri'))
  for (const name of ['package.json', 'src-tauri/tauri.conf.json']) {
    writeFileSync(join(cwd, name), JSON.stringify({ version: '1.10.0' }))
  }
  const script = step(desktop, '检查发布来源与版本')
  assert.ok(desktop.indexOf('检查发布来源与版本') < desktop.indexOf('TAURI_SIGNING_PRIVATE_KEY:'))
  assert.ok(script.includes('git merge-base --is-ancestor HEAD'))
  const harness = String.raw`
$ErrorActionPreference = 'Stop'
function git { $global:LASTEXITCODE = $script:gitResult }
function gh {
  if ($args[1] -ne 'download') { throw 'unexpected operation' }
  $global:LASTEXITCODE = $script:ghResult
  @{ version = $script:current } | ConvertTo-Json
}
function Check-Case($ref, $current, $expected, $gitResult = 0, $ghResult = 0, $event = 'push') {
  $env:GITHUB_EVENT_NAME = $event
  $env:GITHUB_REF = $ref
  $env:GITHUB_REF_NAME = $ref.Split('/')[-1]
  $env:DEFAULT_BRANCH = 'master'
  $script:current = $current
  $script:gitResult = $gitResult
  $script:ghResult = $ghResult
  try { & $script:guard; $passed = $true } catch { $passed = $false }
  if ($passed -ne $expected) { throw "Unexpected result for $event $ref $current $gitResult $ghResult" }
}
$guard = {
__GUARD__
}
$stable = 'refs/tags/desktop-v1.10.0'
Check-Case $stable '1.9.0' $true
Check-Case $stable '1.10.0' $false
Check-Case $stable '1.11.0' $false
Check-Case $stable '' $false
Check-Case $stable '1.9.0' $false 1
Check-Case $stable '1.9.0' $false 0 1
Check-Case 'refs/tags/desktop-v1.10.0-beta' '1.9.0' $false
Check-Case 'refs/tags/desktop-v1.11.0' '1.9.0' $false
Check-Case 'refs/heads/master' '1.10.0' $true 0 0 'workflow_dispatch'
Check-Case 'refs/heads/feature' '1.10.0' $false 0 0 'workflow_dispatch'
`.replace('__GUARD__', () => script)
  writeFileSync(join(cwd, 'guard.ps1'), harness)
  const result = spawnSync('pwsh', ['-NoProfile', '-File', 'guard.ps1'], { cwd, encoding: 'utf8' })
  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stderr)
})

test('both desktop releases upload the manifest after the package succeeds', () => {
  for (const name of ['发布 Release 产物', '同步固定更新源']) {
    const script = step(desktop, name)
    const uploads = [...script.matchAll(/gh release upload .+/g)]
    assert.equal(uploads.length, 2)
    assert.ok(!uploads[0][0].includes('$manifest'))
    assert.ok(uploads[1][0].includes('$manifest'))
    assert.match(script.slice(uploads[0].index, uploads[1].index), /if \(\$LASTEXITCODE -ne 0\) \{ throw/)
  }
})
