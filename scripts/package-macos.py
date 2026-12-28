"""Package and launch-test the Apple silicon desktop on the LAN build Mac."""
from contextlib import contextmanager, ExitStack
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import secrets
import signal
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
NODE = 'node-v24.13.0-darwin-arm64.tar.gz'
ELECTRON = 'electron-v44.5.1-darwin-arm64.zip'
LLAMA = 'llama-b12058-bin-macos-arm64.tar.gz'
DOWNLOADS = {
    'Sparkle-2.10.1.tar.xz': ('https://github.com/sparkle-project/Sparkle/releases/download/2.10.1/', '1a856d2a9edb8e628de88121d7be04cf0e2167f8641650b78fca00b14244cf27'),
    'Sparkle-2.10.1-source.tar.gz': ('https://codeload.github.com/sparkle-project/Sparkle/tar.gz/refs/tags/2.10.1', 'cd6f47568af791c2d2bb49da6a55519b1726ecaad7dad032c9f86590953ff3a9'),
    NODE: ('https://nodejs.org/dist/v24.13.0/', 'd595961e563fcae057d4a0fb992f175a54d97fcc4a14dc2d474d92ddeea3b9f8'),
    ELECTRON: ('https://github.com/electron/electron/releases/download/v44.5.1/', '1d75703019bb16461ae65f3081d7e6f5c0b11e901d0ccb5c343bcf7bcdd6435c'),
    LLAMA: ('https://github.com/ggml-org/llama.cpp/releases/download/b12058/', 'ef4e41cb81db2345492411daa6f98fa3079d63df268ca41c5448e7481200fdab'),
}

def digest(file):
    sha = hashlib.sha256()
    with file.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1048576), b''):
            sha.update(chunk)
    return sha.hexdigest()

def run(*args, **kwargs):
    subprocess.run(args, check=True, stdout=sys.stderr, **kwargs)

@contextmanager
def isolated_desktop_state(work):
    # AppKit and its helpers use the login session's defaults and Darwin cache
    # even with HOME and CFFIXED_USER_HOME redirected. Restore both on exit.
    import fcntl
    cache = Path(subprocess.check_output(['getconf','DARWIN_USER_CACHE_DIR'],text=True).strip()).resolve()
    lock = os.open(Path.home()/'Library/Caches/Pulchra/build-dependencies',os.O_RDONLY)
    try:
        fcntl.flock(lock,fcntl.LOCK_EX)
        with ExitStack() as cleanup:
            for domain in ['org.pulchra.morsbot','org.pulchra.morsbot.helper','org.pulchra.morsbot.updater']:
                preference = Path.home()/'Library/Preferences'/(domain+'.plist')
                previous = subprocess.check_output(['defaults','export',domain,'-']) if preference.exists() else None
                def restore_defaults(domain=domain,preference=preference,previous=previous):
                    if previous is not None:
                        subprocess.run(['defaults','import',domain,'-'],input=previous,check=True)
                    elif preference.exists():
                        run('defaults','delete',domain)
                        preference.unlink(missing_ok=True)
                cleanup.callback(restore_defaults)
                for index,folder in enumerate([cache/domain,Path.home()/'Library/Caches'/domain]):
                    saved = work/(domain+str(index)+'.saved-cache')
                    if folder.exists():
                        if folder.is_symlink() or not folder.is_dir():
                            raise RuntimeError('Unexpected macOS cache path: '+str(folder))
                        folder.rename(saved)
                    def restore_cache(folder=folder,saved=saved):
                        if folder.is_symlink():
                            folder.unlink()
                        elif folder.exists():
                            shutil.rmtree(folder)
                        if saved.exists():
                            saved.rename(folder)
                    cleanup.callback(restore_cache)
            try:
                yield
            finally:
                # Playwright may leave a detached Electron process if its runner times out.
                # Stop only executables inside this run's disposable workspace.
                workspace = work.resolve()
                def remaining():
                    if not workspace.name.startswith(('morsbot-build.', 'morsbot-update.')):
                        return []
                    rows = subprocess.check_output(['ps','-axo','pid=,comm='],text=True)
                    processes = [row.strip().split(None,1) for row in rows.splitlines()]
                    return [int(pid) for pid, exe in processes if exe.startswith(str(workspace)+'/')]
                for sig in (signal.SIGTERM, signal.SIGKILL):
                    for pid in remaining():
                        try:
                            os.kill(pid, sig)
                        except ProcessLookupError:
                            pass
                    for _ in range(20):
                        if not remaining():
                            break
                        time.sleep(.1)
                if remaining():
                    raise RuntimeError('Mac test process did not exit')
    finally:
        os.close(lock)


def native(version, offline):
    if (platform.system(), platform.machine()) != ('Darwin', 'arm64'):
        raise RuntimeError('Apple silicon build host required')
    work = ROOT
    cache = Path.home()/'Library/Caches/Pulchra/build-dependencies'
    cache.mkdir(parents=True, exist_ok=True)
    for name, (base, sha) in DOWNLOADS.items():
        artifact = cache/name
        if artifact.is_file() and digest(artifact) == sha:
            continue
        if offline:
            raise RuntimeError('Offline dependency missing: '+name)
        print('Fetching '+name, file=sys.stderr, flush=True)
        temporary = work/name
        run('curl','-fLsS','--retry','2','-o',temporary,base+name if base.endswith('/') else base)
        if digest(temporary) != sha:
            raise ValueError('Unexpected checksum for '+name)
        temporary.replace(artifact)

    env = dict(os.environ, PATH=str(work/NODE[:-7]/'bin')+':'+os.environ['PATH'],
               MORSBOT_PACKAGE_VERSION=version, PULCHRA_ELECTRON_DIST=str(work/'electron'),
               npm_config_cache=str(cache/'npm'), npm_config_logs_max='0', ELECTRON_SKIP_BINARY_DOWNLOAD='1',
               HOME=str(work/'home'), CFFIXED_USER_HOME=str(work/'home'),
               TMPDIR=str(work/'tmp'), CSC_IDENTITY_AUTO_DISCOVERY='false')
    for name in ['home/Library/Preferences','home/Library/Keychains','tmp','electron','bin/media-tools','ai/desktop/runtime']:
        (work/name).mkdir(parents=True,exist_ok=True)
    run('tar','xzf',cache/NODE)
    run('ditto','-x','-k',cache/ELECTRON,work/'electron')
    run('tar','xzf','host.tar.gz','-C','bin','pulchra-host-v2','pulchra-lifecycle','media-tools')
    media = work/'bin/media-tools'
    runtime = work/'ai/desktop/runtime'
    run('tar','xzf',cache/LLAMA,'-C',runtime)
    server, = runtime.rglob('llama-server')
    (runtime.parent/'installed.json').write_text(json.dumps(dict(executable=str(server.relative_to(runtime)),backend='metal')))
    run('npm','ci','--ignore-scripts','--no-audit','--no-fund',*(['--offline'] if offline else []),env=env)
    run('node','scripts/package-desktop.mjs','--dir',env=env)
    app, = (work/'dist'/('v'+version)).glob('*/Morsbot.app')
    resources = app/'Contents/Resources/app'
    shutil.copytree(work/'ai/desktop', resources/'ai/desktop', symlinks=True)
    shutil.copytree(media, resources/'bin/media-tools')
    # Keep the SDK-qualified host bytes intact. Sign only the modified Electron
    # executables and bundles, retaining upstream signatures on other resources.
    frameworks = app/'Contents/Frameworks'
    for framework in frameworks.glob('*.framework'):
        run('codesign','--force','--deep','--sign','-',framework)
    for helper in [*frameworks.glob('*.app'), *(app/'Contents/Library/LoginItems').glob('*.app')]:
        run('codesign','--force','--sign','-',helper)
    from macos_sparkle import install
    install(app,cache,work,(resources/'desktop/mac-update-key.txt').read_text().strip())
    run('codesign','--force','--sign','-',app)
    run('codesign','--verify','--deep','--strict',app)
    archive = work/'output.zip'
    run('ditto','-c','-k','--keepParent','--norsrc',app,archive)
    unpacked = work/'verification'
    run('ditto','-x','-k',archive,unpacked)
    app = unpacked/'Morsbot.app'
    resource = app/'Contents/Resources/app'
    run('codesign','--verify','--deep','--strict',app)
    for name in ['ffmpeg','ffprobe']:
        run(resource/'bin/media-tools'/name,'-version',env=env)
    installed=json.loads((resource/'ai/desktop/installed.json').read_text())
    devices=subprocess.check_output([resource/'ai/desktop/runtime'/installed['executable'],'--list-devices'],env=env,text=True)
    if not re.search(r'^\s*(?:MTL|Metal)\d+:',devices,re.M|re.I):
        raise RuntimeError('Packaged runtime could not detect Metal: '+devices)
    keychain = work/'home/Library/Keychains/test.keychain-db'
    password = secrets.token_hex(24)
    default = ['security','default-keychain','-d','user']
    original = subprocess.check_output(default)
    if subprocess.run(default,env=env,capture_output=True).returncode == 0:
        raise RuntimeError('Test home did not isolate the default keychain')
    try:
        run('security','create-keychain','-p',password,keychain,env=env)
        run('security','unlock-keychain','-p',password,keychain,env=env)
        run(*default,'-s',keychain,env=env)
        if subprocess.check_output(default) != original:
            raise RuntimeError('Test keychain escaped the temporary home')
        with isolated_desktop_state(work):
            run('node','scripts/check-macos.mjs',app,version,env=env,timeout=120)
    finally:
        if keychain.exists():
            run('security','delete-keychain',keychain,env=env)

    sys.stdout.buffer.write((digest(archive)+'\n').encode())
    with archive.open('rb') as data:
        shutil.copyfileobj(data,sys.stdout.buffer)

def build(version):
    sys.path.insert(0,str(ROOT.parent/'packaging/macos-desktop'))
    import zip_cache
    host = os.environ.get('PULCHRA_MAC_SSH_HOST')
    if not host:
        section=(ROOT.parent/'LAN SSH CONNECTIONS.md').read_text(encoding='utf8').partition('## Mac mini')[2].split('\n## ',1)[0]
        match=re.search(r'^ssh [^\n]+ ([\w.-]+@[\w.-]+)\s*$',section,re.M)
        host=match[1] if match else ''
    if not re.fullmatch(r'(?:[\w.][\w.-]*@)?[\w.][\w.-]*',host):
        raise ValueError('Set PULCHRA_MAC_SSH_HOST to the Mac SSH host')
    pkg=json.loads((ROOT/'package.json').read_text())
    vendor=pkg['dependencies']['@pulchra/standard-library'].removeprefix('file:')
    with tarfile.open(ROOT/vendor) as sdk:
        pins=json.load(sdk.extractfile('package/SDK_COMPATIBILITY.json'))
    matches=(ROOT.parent/'pulchra-host-v2/dist/central').glob('*-macos-arm64.tar.gz')
    host_archive=next((p for p in matches if digest(p)==pins['macHostArchiveSha256']),None)
    if not host_archive:
        raise RuntimeError('Build the SDK-pinned macOS host archive first')
    inputs=['package.json','package-lock.json','tsconfig.json','commands.ts','desktop','assets',
            'modules/**/*.ts','modules/**/*.mts','modules/*.ts','modules/**/*.html','modules/**/*.css','modules/**/*.mjs',
            'modules/**/*.js','modules/**/*.example.json']
    files=subprocess.check_output(['git','ls-files','--cached','--others','--exclude-standard','-z','--',*inputs],cwd=ROOT).decode().split('\0')
    scripts=['build.mjs','package-desktop.mjs','dist-directory.mjs','clean-dist.mjs','desktop-package-config.mjs',
             'prepare-ai.mjs','ai-download.mjs','package-macos.py','check-macos.mjs','macos_sparkle.py']
    out=ROOT/'dist'/('v'+version)
    out.mkdir(parents=True,exist_ok=True)
    name=f'Morsbot-{version}-macOS-arm64.zip'
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        stage=Path(tmp)
        with tarfile.open(stage/'inputs.tgz','w:gz') as tar:
            for relative in filter(None,files+[vendor]+['scripts/'+s for s in scripts]):
                tar.add(ROOT/relative,arcname=relative,recursive=False)
            tar.add(host_archive,arcname='host.tar.gz')
        offline=' --offline' if os.environ.get('PULCHRA_OFFLINE')=='1' else ''
        command=('set -eu; work=$(mktemp -d "${TMPDIR:-/tmp}/morsbot-build.XXXXXXXX"); '
                 'trap \'rm -rf "$work"\' EXIT; cd "$work"; tar xzf -; '
                 f'python3 scripts/package-macos.py --native {version}{offline}'+zip_cache.REMEMBER)
        with (stage/'inputs.tgz').open('rb') as source, (stage/'response').open('wb') as result:
            subprocess.run(['ssh','-T','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=10',host,command],
                           stdin=source,stdout=result,check=True)
        with (stage/'response').open('rb') as response, (stage/name).open('wb') as target:
            checksum=response.readline(66).strip().decode()
            shutil.copyfileobj(response,target)
        if checksum!=digest(stage/name):
            raise RuntimeError('Mac ZIP transfer checksum mismatch')
        feed = 'morsbot-mac.json'
        subprocess.run(['powershell.exe','-NoProfile','-ExecutionPolicy','Bypass','-File',ROOT/'scripts/sign-macos.ps1',
                        '-Version',version,'-Zip',stage/name,'-Feed',stage/feed],check=True)
        with tarfile.open(stage/'update-test.tar','w') as tar:
            for item in (stage/feed,ROOT/'scripts/package-macos.py',ROOT/'scripts/check-mac-update.py'):
                tar.add(item,arcname=item.name)
        command=('set -eu; work=$(mktemp -d "${TMPDIR:-/tmp}/morsbot-update.XXXXXXXX"); '
                 'trap \'rm -rf "$work"\' EXIT; cd "$work"; tar xf -; '
                 +zip_cache.restore(host,stage/name,name)+f'python3 package-macos.py --check-update {version}')
        with (stage/'update-test.tar').open('rb') as data:
            subprocess.run(['ssh','-T','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes',host,command],stdin=data,check=True)
        (stage/name).replace(out/name)
        (stage/feed).replace(out/feed)
    subprocess.run([sys.executable,'-B',ROOT.parent/'packaging/macos-desktop/dmg.py',out/name],check=True)
    print('Verified',out/name)

if __name__=='__main__':
    if '--check-update' in sys.argv:
        import runpy
        runpy.run_path('check-mac-update.py')['check'](Path.cwd(),sys.argv[2],isolated_desktop_state)
        sys.exit(0)
    remote='--native' in sys.argv
    version=sys.argv[2] if remote else os.environ.get('MORSBOT_PACKAGE_VERSION') or json.loads((ROOT/'package.json').read_text())['version']
    if not re.fullmatch(r'(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}',version):
        raise ValueError('Invalid package version')
    if remote:
        native(version,'--offline' in sys.argv)
    else:
        build(version)
