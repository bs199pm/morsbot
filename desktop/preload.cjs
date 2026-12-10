const {contextBridge, ipcRenderer} = require('electron');
const call = async (name, value) => {
  const result = await ipcRenderer.invoke(`morsbot:${name}`, value);
  if(!result.ok) throw new Error(result.error);
  return result.value;
};
contextBridge.exposeInMainWorld('morsbot', {
  selectModel:() => call('selectModel'),
  aiRead:() => call('aiRead'), aiSave:systemPrompt => call('aiSave',systemPrompt),
  state:() => call('state'), start:invite => call('start', invite), stop:() => call('stop'),
  removeCommunity:id => call('removeCommunity', id),
  profile:value => call('profile', value),
  builderRead:() => call('builderRead'), builderSave:text => call('builderSave',text),
  builderImport:() => call('builderImport'), builderExport:text => call('builderExport',text),
  rolesRead:() => call('rolesRead'), rolesSave:text => call('rolesSave',text),
  rolesImport:() => call('rolesImport'), rolesExport:text => call('rolesExport',text),
  modules:value => call('modules', value), preferences:value => call('preferences', value), reset:confirmation => call('reset', confirmation),
  openData:() => call('openData'),
  serverAction:value => call('serverAction',value),
  logPage:before => call('logPage',before),
  deleteLogs:() => call('deleteLogs'),
  exportLogs:query => call('exportLogs',query),
  subscribe:callback => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('morsbot:state', listener);
    return () => ipcRenderer.removeListener('morsbot:state', listener);
  },
});
