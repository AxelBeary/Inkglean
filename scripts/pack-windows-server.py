"""Windows x64: assemble a self-extracting exe from a clean, prebuilt source export.
In a fresh private work directory: git archive HEAD server web shared LICENSE
THIRD-PARTY-NOTICES.md | tar -xf - -C src ; git rev-parse HEAD > commit.txt
Run npm ci in src/shared, src/web and src/server; build web with npm run build;
in server run npx tsc -p tsconfig.build.json and npm prune --omit=dev.
Run python scripts/pack-windows-server.py <work directory>. Requires Node on build host only.
"""
import hashlib, json, os, pathlib, re, shutil, subprocess, sys, zipfile
P = pathlib.Path
work = P(sys.argv[1]).resolve()
src = work / 'src'
scripts = P(__file__).resolve().parent
node = P(shutil.which('node')).resolve()
assert subprocess.check_output([node,'-p','process.platform+"/"+process.arch'],text=True).strip() == 'win32/x64'
# 版本号：CI 用 INKGLEAN_SERVER_VERSION（tag/输入）覆盖，本地缺省取 src/server/package.json。
pkg_meta = json.loads((src/'server/package.json').read_text('utf-8'))
version = (os.environ.get('INKGLEAN_SERVER_VERSION') or pkg_meta.get('version') or '0.0.0').lstrip('v')
_asm_parts = (version.split('.') + ['0','0','0'])[:3]
asm_version = '.'.join(p if p.isdigit() else '0' for p in _asm_parts) + '.0'
exe = work / ('Inkglean-Windows-Server-x64-v'+version+'.exe')
with zipfile.ZipFile(work/'payload.zip','w',zipfile.ZIP_DEFLATED,compresslevel=5) as z:
    for f, name in [(node,'node.exe'),(scripts/'windows-server-start.mjs','server/start.mjs'),(src/'LICENSE','LICENSE'),(src/'THIRD-PARTY-NOTICES.md','THIRD-PARTY-NOTICES.md'),(work/'commit.txt','commit.txt')]:
        z.write(f,name)
    z.write(work/'NODE-LICENSE.txt','NODE-LICENSE.txt')
    pkg=json.loads((src/'server/package.json').read_text('utf-8'));pkg['version']=version
    z.writestr('server/package.json',json.dumps(pkg,ensure_ascii=False))
    for folder,prefix in [('server/dist','server'),('web/dist','web/dist'),('server/node_modules','server/node_modules')]:
        base=src/folder
        for f in sorted(base.rglob('*')):
            rel=f.relative_to(base);name=prefix+'/'+rel.as_posix()
            if f.is_symlink(): raise ValueError('Unexpected link: '+name)
            if not f.is_file() or '.bin' in rel.parts or f.name=='.package-lock.json':continue
            if f.name in {'.env','server.env'} or f.suffix in {'.db','.log','.pem','.pfx'}:raise ValueError('Unexpected private file: '+name)
            if name=='server/src/index.js':
                body=f.read_text('utf-8'); old="host: '0.0.0.0'";assert body.count(old)==1
                z.writestr(name,body.replace(old,"host: process.env.INKGLEAN_HOST || '127.0.0.1'"))
            else:z.write(f,name)
    names = set(z.namelist())
    assert {'server/src/index.js','web/dist/index.html'} <= names
    assert ('server/node_modules/better-sqlite3/prebuilds/win32-x64.node' in names
            or 'server/node_modules/better-sqlite3/build/Release/better_sqlite3.node' in names)
    assert any('sharp-win32-x64' in p and p.endswith('.node') for p in names)
    print('Payload files:',len(names))
# 启动器里的 AssemblyVersion 跟随版本号（SignPath 的 PE 元数据必须与产物一致）；
# 生成到 work/ 而不是改源码，保证仓库脚本本身与具体版本解耦。
launcher_src=(scripts/'windows-server-launcher.cs').read_text('utf-8')
launcher_src=re.sub(r'AssemblyVersion\("[^"]*"\)','AssemblyVersion("'+asm_version+'")',launcher_src,count=1)
launcher=work/'windows-server-launcher.generated.cs'
launcher.write_text(launcher_src,'utf-8')
csc=P(os.environ['SystemRoot'])/'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
subprocess.run([csc,'/nologo','/optimize+','/platform:x64','/r:System.IO.Compression.dll','/resource:'+str(work/'payload.zip')+',payload','/out:'+str(exe),str(launcher)],check=True)
print(exe.name,exe.stat().st_size,hashlib.file_digest(exe.open('rb'),'sha256').hexdigest())
