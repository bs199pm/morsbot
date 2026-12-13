"""Exercise the packaged ML-DSA verifier and Sparkle installation using a local release."""
import json
import os
import plistlib
import subprocess
import time
from pathlib import Path


def check(work, version, isolate):
    archive = work / f'Morsbot-{version}-macOS-arm64.zip'
    app = work / 'install/Morsbot.app'
    subprocess.run(['ditto', '-x', '-k', archive, app.parent], check=True)
    plist = app / 'Contents/Info.plist'
    info = plistlib.loads(plist.read_bytes())
    info.update(CFBundleVersion='0.0.0', CFBundleShortVersionString='0.0.0')
    plist.write_bytes(plistlib.dumps(info))
    subprocess.run(['codesign', '--force', '--sign', '-', app], check=True)
    home = work / 'home'
    for sub in ('Library/Preferences', 'Library/Caches', 'tmp'):
        (home / sub).mkdir(parents=True, exist_ok=True)
    env = dict(os.environ, HOME=str(home), CFFIXED_USER_HOME=str(home), TMPDIR=str(home/'tmp'),
               ELECTRON_RUN_AS_NODE='1')
    feed = json.loads((work/'morsbot-mac.json').read_bytes())
    node_package = 'node-v24.13.0-darwin-arm64'
    subprocess.run(['tar', 'xzf', Path.home()/'Library/Caches/Pulchra/build-dependencies'/(node_package+'.tar.gz'),
                    '-C', work, node_package+'/bin/node'], check=True)
    module = app/'Contents/Resources/app/desktop/mac-updates.mjs'
    launcher = f"""
import {{createReadStream}} from 'node:fs';
import {{startMacUpdates}} from '{module.as_uri()}';
const [app,feed,zip] = process.argv.slice(1);
startMacUpdates({{executable:app, version:'0.0.0', isBusy:()=>false,
  get:url=>createReadStream(url.endsWith('.json')?feed:zip),
  onError:error=>{{console.error(error.message);process.exitCode=1}}}});
"""
    with isolate(work):
        for kind in ('invalid signature', 'invalid archive', 'valid'):
            metadata = dict(feed)
            if kind == 'invalid signature':
                sig = metadata['signature']
                metadata['signature'] = ('A' if sig[0] != 'A' else 'B') + sig[1:]
            fixture = work/'feed.json'
            fixture.write_text(json.dumps(metadata))
            binary = app/'Contents/MacOS/Morsbot'
            runner = work/node_package/'bin/node' if kind == 'valid' else binary
            command = [runner, '--input-type=module', '-e', launcher, binary, fixture,
                       fixture if kind == 'invalid archive' else archive]
            result = subprocess.run(command, env=env, capture_output=True, text=True, timeout=180)
            if kind == 'valid':
                if result.returncode:
                    raise RuntimeError(result.stderr)
            else:
                expected = 'ML-DSA-65 update signature' if kind == 'invalid signature' else 'differs from signed release'
                if result.returncode == 0 or expected not in result.stderr or plistlib.loads(plist.read_bytes())['CFBundleVersion'] != '0.0.0':
                    raise RuntimeError(f'Expected rejection for {kind}: {result.stderr}')
        for _ in range(100):
            if plist.is_file() and plistlib.loads(plist.read_bytes())['CFBundleVersion'] == version:
                break
            time.sleep(.1)
        else:
            raise RuntimeError('Installed version did not advance')
        subprocess.run(['codesign','--verify','--deep','--strict',app],check=True)
        print('Rejected invalid ML-DSA signature and substituted archive, then installed genuine ZIP.')
