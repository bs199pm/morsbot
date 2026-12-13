"""Install the pinned Sparkle framework and its non-interactive update client."""
import plistlib
import subprocess

FRAMEWORK = 'Sparkle-2.10.1.tar.xz'
SOURCE = 'Sparkle-2.10.1-source.tar.gz'

def install(app, cache, work, key):
    contents = app/'Contents'
    frameworks = contents/'Frameworks'
    subprocess.run(['tar','xf',cache/FRAMEWORK,'-C',frameworks,'./Sparkle.framework'],check=True)
    with (contents/'Resources/Sparkle-LICENSE.txt').open('wb') as license_file:
        subprocess.run(['tar','xf',cache/FRAMEWORK,'-O','./LICENSE'],check=True,stdout=license_file)
    subprocess.run(['tar','xf',cache/SOURCE,'-C',work,'Sparkle-2.10.1/sparkle-cli'],check=True)
    src = work/'Sparkle-2.10.1/sparkle-cli'
    helper = contents/'Helpers/Morsbot Updater.app'
    binary = helper/'Contents/MacOS/sparkle'
    binary.parent.mkdir(parents=True)
    (helper/'Contents/Info.plist').write_bytes(plistlib.dumps(dict(
        CFBundleIdentifier='org.pulchra.morsbot.updater',CFBundleExecutable='sparkle',
        CFBundleName='Morsbot Updater',CFBundlePackageType='APPL',CFBundleVersion='1',
        CFBundleShortVersionString='1.0',LSUIElement=True,NSPrincipalClass='NSApplication')))
    subprocess.run(['xcrun','clang','-O2','-fobjc-arc','-DSPU_OBJC_DIRECT_MEMBERS=__attribute__((objc_direct_members))',
                    '-DSPU_OBJC_DIRECT=__attribute__((objc_direct))','-F',frameworks,'-framework','Sparkle','-framework','Cocoa',
                    '-Wl,-rpath,@executable_path/../../../../Frameworks','-o',binary,*sorted(src.glob('*.m'))],check=True)
    subprocess.run(['codesign','--force','--sign','-',helper],check=True)
    plist = contents/'Info.plist'
    info = plistlib.loads(plist.read_bytes())
    info.update(SUPublicEDKey=key,
                SUVerifyUpdateBeforeExtraction=True, SUEnableAutomaticChecks=False)
    plist.write_bytes(plistlib.dumps(info))
