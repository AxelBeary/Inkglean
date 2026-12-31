// Installed in server/ beside package.json; no source checkout or global npm required.
import { randomBytes, createHash } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import dotenv from 'dotenv'

// Launch only the system Windows PowerShell. Paths and file bytes are data, never command text.
function ensureWindowsConfig(file, content) {
  const script = `
    $ErrorActionPreference = 'Stop'
    $path = $env:INKGLEAN_CONFIG_PATH
    $acl = [Security.AccessControl.FileSecurity]::new()
    $acl.SetAccessRuleProtection($true, $false)
    foreach ($sid in @([Security.Principal.WindowsIdentity]::GetCurrent().User.Value, 'S-1-5-18', 'S-1-5-32-544')) {
      $identity = [Security.Principal.SecurityIdentifier]::new($sid)
      $acl.SetAccessRule([Security.AccessControl.FileSystemAccessRule]::new($identity, 'FullControl', 'Allow'))
    }
    if ([IO.File]::Exists($path)) {
      if ([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint) { throw 'Unsupported link' }
      [IO.File]::SetAccessControl($path, $acl)
      exit 0
    }
    $stream = [IO.FileStream]::new($path, 'CreateNew', [Security.AccessControl.FileSystemRights]::Write, 'None', 4096, 'None', $acl)
    try { [Console]::OpenStandardInput().CopyTo($stream) } finally { $stream.Dispose() }
  `
  const result = spawnSync(join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', script], {
      env: { ...process.env, INKGLEAN_CONFIG_PATH: file },
      input: content,
      timeout: 15000,
    })
  if (result.status !== 0) throw Error('Failed to secure Windows configuration file: ' + file)
}

const smoke = process.argv[2] === '--smoke-test'
const home = resolve(process.env.INKGLEAN_SERVER_HOME)
const root = resolve(import.meta.dirname,'..')
const config = join(home,'server.env')
mkdirSync(home,{recursive:true})
ensureWindowsConfig(config, [
  'PORT=3000', 'INKGLEAN_HOST=127.0.0.1', 'WEBAUTHN_RP_ID=localhost', '',
  ...['SESSION_SECRET', 'COOKIE_SECRET', 'SETUP_TOKEN'].map(k => k + '=' + randomBytes(32).toString('hex')), '',
].join('\n'))
const cfg = dotenv.parse(readFileSync(config))
// Setup completion and the initial token are validated by the server against its database.
for (const k of ['SESSION_SECRET','COOKIE_SECRET']) if (!cfg[k]?.trim()) throw Error('Missing '+k+' in '+config)
Object.assign(process.env,cfg,{ NODE_ENV:'production', DB_PATH:join(home,'data','commission.db'),UPLOAD_DIR:join(home,'uploads'),BACKUP_DIR:join(home,'data','backups'),WEB_DIST:join(root,'web','dist'),APP_COMMIT:readFileSync(join(root,'commit.txt'),'utf8').trim() })
if (smoke) {
  const probe=createServer(); probe.listen(0,'127.0.0.1'); await once(probe,'listening'); process.env.PORT=String(probe.address().port); await new Promise(r=>probe.close(r)); process.env.INKGLEAN_HOST='127.0.0.1'
}
process.env.WEBAUTHN_ORIGIN ||= 'http://localhost:'+process.env.PORT
console.log('Config and setup token: '+config+'\nData: '+home+'\nOpen http://localhost:'+process.env.PORT+'/setup  (Ctrl+C to stop)')
if (!smoke) await import('./src/index.js')
else {
  const {default:Database}=await import('better-sqlite3'); const db=new Database(':memory:'); if(db.prepare('select 42 as n').get().n!==42) throw Error('sqlite'); db.close()
  const {default:sharp}=await import('sharp'); const png=await sharp({create:{width:5,height:3,channels:3,background:'#fff'}}).png().toBuffer(); if ((await sharp(png).metadata()).width!==5) throw Error('sharp')
  const child=spawn(process.execPath,['--input-type=module','-e',"process.on('message', m=>{if(m==='stop')process.emit('SIGINT','SIGINT')}); await import('./src/index.js')"],{cwd:import.meta.dirname,stdio:['ignore','inherit','inherit','ipc']}); const done=once(child,'exit');
  let exitCode
  try {
    const base='http://127.0.0.1:'+process.env.PORT; let ok=false
    for(let n=0;n<120 && child.exitCode===null;n++){try{const h=await fetch(base+'/api/health',{signal:AbortSignal.timeout(1000)});if(h.ok&&(await h.json()).status==='ok'){ok=true;break}}catch{} await new Promise(r=>setTimeout(r,250))}
    if(!ok)throw Error('health failed'); const page=await fetch(base+'/'); const html=await page.text(); const hash=b=>createHash('sha256').update(b).digest('hex'); if(!page.ok||hash(html)!==hash(readFileSync(join(process.env.WEB_DIST,'index.html'))))throw Error('home mismatch'); const a=html.match(new RegExp('src="(/assets/[^" ]+[.]js)"')); if(!a)throw Error('missing JS'); const asset=await fetch(base+a[1]); if(!asset.ok||hash(Buffer.from(await asset.arrayBuffer()))!==hash(readFileSync(join(process.env.WEB_DIST,a[1]))))throw Error('asset mismatch'); console.log('PASS: native SQLite query, sharp PNG encode/decode, API health, homepage and JS asset bytes');
  } finally {
    if (child.connected) child.send('stop')
    const timer = setTimeout(() => child.kill(), 12000)
    try {
      const [code] = await done
      exitCode = code
    } finally {
      clearTimeout(timer)
    }
  }
  if (exitCode !== 0) throw Error('server failed shutdown: ' + exitCode)
  console.log('PASS: graceful shutdown')
}
