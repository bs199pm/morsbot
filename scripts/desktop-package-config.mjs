import path from 'node:path';

// Installer acceptance uses this same configuration with an isolated identity.
export function desktopPackageConfig(root, output, {appId='org.pulchra.morsbot', productName='Morsbot'}={}) {
  return {
    appId, productName, electronVersion:'44.5.1',
    publish:{provider:'github',owner:'bs199pm',repo:'morsbot',releaseType:'release'},
    electronDist:process.env.PULCHRA_ELECTRON_DIST??path.join(root, 'node_modules/electron/dist'), electronLanguages:['en-US'],
    directories:{output}, asar:false, npmRebuild:false,
    mac:{identity:null, electronLanguages:[], category:'public.app-category.social-networking'},
    files:['**/*'], win:{target:'nsis', signExecutable:false, icon:path.join(root, 'assets/icon.ico')},
    nsis:{ oneClick:false, perMachine:false, allowToChangeInstallationDirectory:true, runAfterFinish:false,
      include:path.join(root,'scripts','uninstall.nsh'),
      deleteAppDataOnUninstall:true, artifactName:productName+'-${version}-Windows-x64-Setup.${ext}'},
  };
}
