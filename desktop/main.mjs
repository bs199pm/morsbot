import {terminalLog, errorDetails} from '@pulchra/standard-library/logging';
import {app, BrowserWindow, ipcMain, shell, Tray, Menu, nativeImage, dialog} from 'electron';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {Controller} from './controller.mjs';
import {LocalAI} from './ai.mjs';
import {BuilderConfig} from './builder-config.mjs';
import {RolesConfig} from './roles-config.mjs';
import {moduleEnabled} from '../.build/modules/global-controls.js';
import {startAutomaticUpdates,saveUpdateResume,consumeUpdateResume} from './auto-update.mjs';

const runtime = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const directory = path.resolve(process.env.MORSBOT_DESKTOP_DATA_ROOT || path.join(app.getPath('appData'), 'Morsbot'));
app.setPath('userData', directory);
let window, controller, ai, tray, updates, quitting = false;
if(!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {window?.show(); window?.focus();});
  void app.whenReady().then(async () => {
  if(process.platform==='win32') app.setAppUserModelId('org.pulchra.morsbot');
  controller = new Controller({directory, runtime});
  await controller.init();
  const previousVersion=controller.logs.at(-1)?.morsbotVersion;
  if(app.isPackaged && previousVersion!==controller.version) {
    controller.log(previousVersion
      ? `Morsbot v${controller.version} installed and started (previously v${previousVersion}).`
      : `Morsbot v${controller.version} started.`);
  }
  const logInstall=version=>controller.log(`Installing Morsbot update from v${controller.version} to v${version} and restarting.`);
  const builder = new BuilderConfig(path.join(controller.config, 'community-builder/setup.json'));
  const roles = new RolesConfig(path.join(controller.config, 'roles/reaction_roles.json'));
  const editBuilder = async work => {
    if(controller.busy) throw new Error('Wait for the current operation to finish.');
    controller.busy = true; controller.update();
    try {return await work();} finally {controller.busy = false; controller.update();}
  };
  const retention=setInterval(()=>{
    try {controller.pruneLogs();}catch(error){controller.log(`Could not purge old logs: ${error.message}`,{level:'error'});}
  },60*60*1000);retention.unref();
  ai = new LocalAI(path.join(runtime, 'ai/desktop'), controller.config); await ai.init(); controller.ai = ai;
  window = new BrowserWindow({width:1180, height:850, minWidth:880, minHeight:650, title:'Morsbot',
    backgroundColor:'#111111', autoHideMenuBar:true, icon:path.join(runtime, 'assets/icon.ico'),
    webPreferences:{preload:path.join(runtime, 'desktop/preload.cjs'), sandbox:true, contextIsolation:true, nodeIntegration:false}});
  window.webContents.setWindowOpenHandler(() => ({action:'deny'}));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  const handlers = {
    state:() => ({...controller.state(), ai:ai.state()}), start:value => controller.start(value), stop:() => controller.stop(),
    aiRead:() => ai.readPrompt(),
    aiSave:systemPrompt => editBuilder(() => ai.savePrompt(systemPrompt)),
    selectModel:async () => {
      const selected=await dialog.showOpenDialog(window,{title:'Choose a local AI model',properties:['openFile'],filters:[{name:'GGUF model',extensions:['gguf']}]});
      if(selected.canceled) return {canceled:true};
      return editBuilder(async()=>{
        await ai.selectModel(selected.filePaths[0]);
        if(controller.child && moduleEnabled('morsreply',controller.controls))await ai.start();
        return {canceled:false};
      });
    },
    removeCommunity:id => controller.removeCommunity(id),
    builderRead:() => builder.read(),
    rolesRead:() => roles.read(),
    rolesSave:text => editBuilder(() => roles.save(text)),
    rolesImport:async () => {
      const selected=await dialog.showOpenDialog(window,{title:'Import reaction roles',properties:['openFile'],filters:[{name:'JSON configuration',extensions:['json']}]});
      if(selected.canceled || !selected.filePaths.length) return {canceled:true};
      return editBuilder(async () => ({canceled:false,...await roles.importFrom(selected.filePaths[0])}));
    },
    rolesExport:async text => {
      const selected=await dialog.showSaveDialog(window,{title:'Export reaction roles',defaultPath:'reaction_roles.json',filters:[{name:'JSON configuration',extensions:['json']}]});
      if(selected.canceled || !selected.filePath) return {canceled:true};
      return editBuilder(() => roles.exportTo(text,selected.filePath));
    },
    builderSave:text => editBuilder(() => builder.save(text)),
    builderImport:async () => {
      const selected = await dialog.showOpenDialog(window,{title:'Import community builder setup',properties:['openFile'],filters:[{name:'JSON configuration',extensions:['json']}]});
      if(selected.canceled || !selected.filePaths.length) return {canceled:true};
      return editBuilder(async () => ({canceled:false,...await builder.importFrom(selected.filePaths[0])}));
    },
    builderExport:async text => {
      const selected = await dialog.showSaveDialog(window,{title:'Export community builder setup',defaultPath:'setup.json',filters:[{name:'JSON configuration',extensions:['json']}]});
      if(selected.canceled || !selected.filePath) return {canceled:true};
      return editBuilder(() => builder.exportTo(text,selected.filePath));
    },
    profile:async value => {
      const {validateProfile} = await import('./profile.mjs');
      const profile = await validateProfile(value);
      const picture = nativeImage.createFromDataURL(profile.avatarData);
      if(picture.isEmpty()) throw new Error('The profile picture could not be decoded. Choose a PNG, JPEG or WebP image.');
      const {width, height} = picture.getSize(), size = Math.min(width, height);
      profile.avatarData = picture.crop({x:Math.floor((width-size)/2), y:Math.floor((height-size)/2), width:size, height:size})
        .resize({width:256, height:256, quality:'best'}).toDataURL();
      await controller.profile(profile);
    },
    modules:value => controller.modules(value), preferences:value => controller.preferences(value), reset:async value => {
      if(ai.child || ai.starting) throw new Error('Stop the bot before resetting.');
      await controller.reset(value);await ai.init();ai.update();
    },
    openData:() => shell.openPath(directory),
    serverAction:value => controller.serverAction(value),
    logPage:before => controller.logPage(before),
    deleteLogs:() => controller.deleteLogs(),
    exportLogs:async query => {
      const result=await dialog.showSaveDialog(window,{title:'Export logs',defaultPath:`Morsbot-logs-${new Date().toISOString().slice(0,10)}.csv`,
        filters:[{name:'CSV files',extensions:['csv']}]});
      if(result.canceled || !result.filePath)return {canceled:true};
      const {csv,count}=controller.exportLogs(query);
      await writeFile(result.filePath,csv,{encoding:'utf8',mode:0o600});
      return {canceled:false,count};
    },
  };
  for(const [name, handler] of Object.entries(handlers)) ipcMain.handle(`morsbot:${name}`, async (event, value) => {
    if(event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('Unavailable operation.');
    try {return {ok:true, value:await handler(value)};}
    catch(error) {return {ok:false, error:error.message};}
  });
  const publish = () => {if(!window.isDestroyed()) window.webContents.send('morsbot:state', {...controller.state(), ai:ai.state()});};
  controller.on('state', publish); ai.on('state', publish);
  tray = new Tray(nativeImage.createFromPath(path.join(runtime, 'assets/avatar.jpg')).resize({width:16,height:16}));
  tray.setToolTip('Morsbot');
  tray.setContextMenu(Menu.buildFromTemplate([{label:'Open Morsbot', click:() => window.show()}, {label:'Quit Morsbot', click:() => app.quit()}]));
  tray.on('double-click', () => window.show());
  window.on('close', event => {
    if(!quitting && (controller.child || ai.child || ai.starting)) {event.preventDefault(); window.hide();}
  });
  app.on('before-quit', event => {
    updates?.stop();
    if(quitting) return;
    event.preventDefault();
    const resume = updates?.installing ? saveUpdateResume(directory,!!controller.child) : Promise.resolve();
    void Promise.all([resume, controller.stop(), ai.stop()]).then(() => {quitting = true; app.quit();}).catch(error => {controller.log(error.message, {level:'error'}); window.show();});
  });
  app.on('window-all-closed', () => app.quit());
  await window.loadFile(path.join(runtime, 'desktop/ui/index.html'));
  window.setTitle(app.isPackaged ? `Morsbot v${controller.version}` : 'Morsbot (development)');
  const resumeAfterUpdate=await consumeUpdateResume(directory);
  if((controller.settings.autoStart||resumeAfterUpdate) && (controller.settings.communities.length || controller.settings.pendingCommunities.length)) {
    void controller.start().catch(error => controller.log(error.message, {level:'error'}));
  }
  if(app.isPackaged && process.platform==='darwin' && process.env.MORSBOT_DISABLE_UPDATES!=='1') {
    const {startMacUpdates}=await import('./mac-updates.mjs');
    updates=startMacUpdates({version:app.getVersion(),executable:process.execPath,isBusy:()=>controller.busy,
      onInstall:logInstall,
      onError:error=>controller.log('Automatic update: '+error.message,{level:'error'})});
  }
  if(app.isPackaged && (process.platform==='win32' || process.platform==='linux' && process.env.APPIMAGE) && process.env.MORSBOT_DISABLE_UPDATES!=='1') {
    const {default:electronUpdater}=await import('electron-updater');
    electronUpdater.autoUpdater.disableDifferentialDownload=process.platform==='linux';
    updates=startAutomaticUpdates({updater:electronUpdater.autoUpdater,
      prepareInstall:async version=>{
        if(controller.busy)throw Error('Automatic update deferred until the current operation finishes.');
        const running=!!controller.child;
        await Promise.all([controller.stop(),ai.stop()]);
        await saveUpdateResume(directory,running);
        logInstall(version);
        quitting=true;
      },
      onError:error=>{quitting=false;controller.log(`Automatic update: ${error.message}`,{level:'error'});},
    });
  }
  }).catch(error => {terminalLog('Desktop startup failed', {level:'error',source:'desktop',fields:{error:errorDetails(error)}}); app.exit(1);});
}
