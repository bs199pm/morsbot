import {allCommands} from '../.build/commands.js';
import {readControls, validateControls, moduleEnabled} from '../.build/modules/global-controls.js';
import {EventEmitter, once} from 'node:events';
import {fork} from 'node:child_process';
import {mkdir, readFile, writeFile, rename, copyFile, rm, lstat} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {newRequestId} from '@pulchra/standard-library';
import {connectBotAccount, startBotHost, confirmFirstConnection} from './central-account.mjs';
import {botLaunchSettings} from './central-launch.mjs';
import {serverOrigin, serverDirectory, checkServer, trustedRoute} from './server-routes.mjs';
import {createInterface} from 'node:readline';
import {CommunityHistory} from './history.mjs';
import {LogStore} from './log-store.mjs';
import {queryLogs,logsCSV} from './ui/log-query.mjs';
import {createLogRecord, isLogRecord, errorDetails} from '@pulchra/standard-library/logging';
import manifest from '../package.json' with {type:'json'};
import {readProfile, validateProfile} from './profile.mjs';
import {removeAllVaultCredentials} from './vault-credentials.mjs';

const defaults = () => ({autoStart:false, communities:[], pendingCommunities:[]});
const read = async (file, fallback) => {
  try {return JSON.parse(await readFile(file, 'utf8'));}
  catch (error) {if(error.code === 'ENOENT') return fallback; throw error;}
};
export class Controller extends EventEmitter {
  constructor({directory, runtime, executable = process.execPath, version = manifest.version}) {
    super(); Object.assign(this, {directory, runtime, executable, version});
    this.account = path.join(directory, 'account');
    this.config = path.join(directory, 'config');
    this.phase = 'Stopped'; this.logs = []; this.logSequence = 0; this.settings = defaults(); this.startedAt = null;
    this.history = new CommunityHistory(directory);
    this.logStore = new LogStore(directory);
    this.queueDepths = new Map();
    this.queueEntries = new Map();
    this.controls = {disabledModules:[],disabledCommands:[]};
    this.pendingCommunity = null;
    this.active = new Set(); this.child = null; this.busy = false; this.saving = Promise.resolve();
  }
  async init() {
    await mkdir(this.directory, {recursive:true});
    await this.history.load();
    this.logs = this.logStore.load();
    this.logSequence += this.logs.length;
    this.controls = readControls(path.join(this.config,'global-controls.json'));
    this.settings = {...defaults(), ...await read(path.join(this.directory, 'preferences.json'), {})};
    const config=await read(process.env.MORSBOT_HOST_CONFIG || path.join(this.directory,'account','central-v2','host.json'),{});
    this.routeCache=path.join(this.directory,'account','routes');
    if (!this.settings.servers) {
      const origin=config.default_server_url || this.settings.serverUrl || process.env.PULCHRA_SERVER_URL;
      this.settings.serverUrl=origin || '';
      this.settings.legacyServer=origin || null;
      this.settings.servers=origin ? [{url:origin,name:'Server 1'}] : [];
    }
    this.serverStatuses={};
    this.account=this.accountFor(this.settings.accountOrigin || this.settings.legacyServer);
    this.botProfile = await readProfile(this.config, this.runtime);
    for (const [dir, name] of [['community-builder','setup'], ['roles','reaction_roles'], ['morsreply','ai']]) {
      await mkdir(path.join(this.config, dir), {recursive:true});
      await copyFile(path.join(this.runtime, 'modules', dir, `${name}.example.json`), path.join(this.config, dir, `${name}.json`), 1)
        .catch(error => {if(error.code !== 'EEXIST') throw error;});
    }
    return this.state();
  }
  state() {return {phase:this.phase, running:!!this.child, busy:this.busy, dataDirectory:this.directory, startedAt:this.startedAt,
    pendingCommunity:this.pendingCommunity ? {...this.pendingCommunity} : null,
    queuedCommands:[...this.queueEntries.values()].flatMap(entries=>[...entries.values()]).sort((a,b)=>(a.requestedAt??Infinity)-(b.requestedAt??Infinity)),
    queueDetailsAvailable:this.queueEntries.size>0,
    serverUrl:this.settings.serverUrl,servers:this.settings.servers,serverStatuses:this.serverStatuses,externalServer:!!process.env.MORSBOT_HOST_CONFIG,autoStart:this.settings.autoStart, profile:this.botProfile, controls:this.controls, moduleCatalog:allCommands.map(({name,module,description})=>({name,module,description})),
    communities:this.settings.communities.map(c => ({...c, online:this.active.has(c.id), history:this.history.snapshot(c.id)})),
    pendingCommunities:this.settings.pendingCommunities.map(c=>({...c,pending:true,status:'Awaiting approval'})),
    moduleMetrics:Object.fromEntries([...new Set(allCommands.map(c=>c.module))].map(id=>[id,this.history.commandSummary(`module:${id}`)])),
    commandMetrics:Object.fromEntries(allCommands.map(c=>[c.name,this.history.commandSummary(`command:${c.module}:${c.name}`)])),
    metrics:{...this.history.snapshot('__global'),queueDepth:this.queueDepths.size ? [...this.queueDepths.values()].reduce((a,b)=>a+b,0) : null}, logs:this.logs, logSequence:this.logSequence, logBefore:this.logStore.before, logRevision:this.logStore.revision};}
  deleteLogs() {this.logStore.clear();this.logs=[];this.update();}
  pruneLogs() {if(this.logStore.prune()){this.logs=this.logStore.page().logs;this.update();}}
  exportLogs({filters,sort}) {
    this.pruneLogs();
    const cutoff=this.logStore.clock()-7*86400;
    const logs=queryLogs(this.logStore.records(),filters,sort,this.settings.communities).filter(entry=>entry.timestamp>=cutoff);
    return {csv:logsCSV(logs,this.settings.communities),count:logs.length};
  }
  logPage(before) {const {logs,before:cursor}=this.logStore.page(before);return {logs,before:cursor};}
  update() {this.emit('state', this.state());}
  log(message, options = {}) {
    this.acceptLog(createLogRecord(message, {source:'desktop', ...options}));
  }
  acceptLog(record) {
    if(!isLogRecord(record)) {
      this.log('Invalid structured log record', {level:'error',fields:{event:'invalid_log_record'}}); return;
    }
    if(record.source === 'sdk.command_queue') {
      const {depth,waitMs}=record.fields;
      if(!record.communityId || !Number.isSafeInteger(depth) || depth<0
        || (waitMs!==undefined && (!Number.isFinite(waitMs) || waitMs<0))) return;
      this.queueDepths.set(record.communityId,depth);
      const {queued,removed,reset}=record.fields;
      if(Array.isArray(queued) || reset===true) {
        if(reset===true || !this.queueEntries.has(record.communityId)) this.queueEntries.set(record.communityId,new Map());
        const entries=this.queueEntries.get(record.communityId);
        for(const item of Array.isArray(queued)?queued:[]) {
          if(!item || typeof item.id!=='string' || !/^(?:[a-f0-9]{64}|scope_[a-z2-7]{51}[aq])$/.test(item.id) || typeof item.command!=='string'
            || (item.expiresAt!==null && (!Number.isSafeInteger(item.expiresAt) || item.expiresAt<0 || item.expiresAt>8640000000000000))) continue;
          const existing=entries.has(item.id);
          const requestedAt=Number.isSafeInteger(item.requestedAt)&&item.requestedAt>=0&&item.requestedAt<=8640000000000000?item.requestedAt:null;
          entries.set(item.id,{id:item.id,communityId:record.communityId,command:item.command,requestedAt,expiresAt:item.expiresAt});
          if(!existing) this.log('Command requested',{source:'morsbot.command',timestamp:record.timestamp,
            communityId:record.communityId,invocationId:item.id,command:item.command,
            module:allCommands.find(command=>command.name===item.command)?.module ?? null,
            requestedAt,fields:{event:'command_requested'}});
        }
      }
      if(typeof removed==='string')this.queueEntries.get(record.communityId)?.delete(removed);
      this.history.metric({queueDepth:[...this.queueDepths.values()].reduce((a,b)=>a+b,0),queueWaitMs:waitMs},record.timestamp);
      this.history.schedule(error=>this.log(`Could not save queue history: ${error.message}`,{level:'error'}));
      this.update(); return;
    }
    // Redact across nested fields as well as the displayed message, preserving
    // the schema and any new fields supplied by the emitter.
    const clean = value => {
      if(typeof value === 'string') return value.replace(/(?:pulchra:\/\/\S+|https:\/\/pulchra\.mors\/(?:join|connect)\/\S+)/g, '[invite hidden]');
      if(Array.isArray(value)) return value.map(clean);
      if(value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key,item]) =>
        [key, /^(token|password|passphrase|secret|authorization|credential|private_key)$/i.test(key) ? '[redacted]' : clean(item)]));
      return value;
    };
    const entry = clean({...record, morsbotVersion:this.version});
    try {this.logStore.append(entry);}
    catch(error) {
      this.logs.push(createLogRecord(`Could not save logs: ${error.message}`,{source:'desktop',level:'error',morsbotVersion:this.version}));
      this.logSequence++;
    }
    if(this.pendingCommunity && entry.fields.event === 'community_approval_pending') this.pendingCommunity.status = 'Awaiting approval';
    this.history.add(entry.communityId, entry.level, entry.timestamp);
    this.history.add('__global', entry.level, entry.timestamp);
    this.history.commandRecord(entry);
    this.history.displayed(entry);
    this.logs.push(entry); this.logSequence++; this.logs = this.logs.slice(-250);
    this.history.schedule(error => this.log(`Could not save activity history: ${error.message}`, {level:'error'}));
    this.update();
  }
  receiveLog(line, stream, diagnostics) {
    if(!line.trim()) return;
    let record;
    let parsed = false;
    try {record = JSON.parse(line); parsed = true;} catch {}
    if(isLogRecord(record)) {this.acceptLog(record); return;}
    let text = 'Worker emitted an invalid log record';
    let level = 'error';
    let fields = {event:'invalid_worker_log',stream,reason:parsed?'invalid_schema':'non_json'};
    if(!parsed && stream === 'stderr') {
      // Chromium can write native diagnostics before the worker module even loads.
      // Keep the source location, never the free-form body (which can contain credentials).
      const native = /^\[(?:\d+:)*\d{4}\/\d{6}\.\d+:(INFO|WARNING|ERROR|FATAL):(?:[\w.\-]+[\\/])*([\w.\-]+):(?:\d+)\]/.exec(line);
      if(native) {
        level = native[1] === 'INFO' ? 'info' : native[1] === 'WARNING' ? 'warn' : 'error';
        text = 'Worker runtime diagnostic from '+native[2];
        fields = {event:'worker_runtime_diagnostic',stream,component:native[2],severity:native[1]};
      }
    }
    const key = JSON.stringify(fields);
    const previous = diagnostics?.get(stream);
    const now = Date.now();
    if(previous?.key === key && now - previous.time < 60000) {previous.repeats++; return;}
    if(previous?.repeats) this.log(previous.text,{level:previous.level,fields:{...previous.fields,repeats:previous.repeats}});
    diagnostics?.set(stream,{key,time:now,repeats:0,text,level,fields});
    this.log(text,{level,fields});
  }
  save() {
    const file = path.join(this.directory, 'preferences.json');
    const contents = JSON.stringify(this.settings, null, 2);
    const saving = this.saving.catch(() => {}).then(async () => {
      await writeFile(file + '.tmp', contents, {mode:0o600}); await rename(file + '.tmp', file);
    });
    this.saving = saving; return saving;
  }
  async preferences(value) {
    if(this.busy) throw new Error('Wait for the current operation to finish.');
    if(typeof value?.autoStart !== 'boolean') throw new Error('Invalid preferences.');
    this.settings.autoStart = value.autoStart; await this.save(); this.update();
  }
  accountFor(origin) {
    const root=origin ? serverDirectory(this.directory,{legacy:this.settings.legacyServer},origin) : this.directory;
    return path.join(root,'account');
  }
  async serverAction({kind,url,previous,name}) {
    if(this.busy) throw Error('Wait for the current operation to finish.');
    this.busy=true; this.update();
    try {
      const settings=this.settings;
      const probe=async origin=>this.serverStatuses[origin]=await checkServer(this.routeCache,{},origin,fetch);
      if(kind==='refresh'){
        await Promise.all(settings.servers.map(server=>probe(server.url))); return;
      }
      if(process.env.MORSBOT_HOST_CONFIG) throw Error('The account server is managed by the external host configuration.');
      const origin=serverOrigin(url);
      const index=settings.servers.findIndex(server=>server.url===(previous || origin));
      let selected=settings.serverUrl;
      const servers=[...settings.servers];
      if(kind==='save'){
        if(typeof name!=='string' || !name.trim() || name.trim().length>80) throw Error('Enter a nickname of up to 80 characters.');
        if(previous && index<0) throw Error('Server no longer exists.');
        if(servers.some(s=>s.url===origin && s.url!==previous)) throw Error('That server address is already saved.');
        servers.splice(previous ? index : servers.length,previous ? 1 : 0,{url:origin,name:name.trim()});
        if(!selected || selected===previous) selected=origin;
      }else{
        if(index<0) throw Error('Server no longer exists.');
        if(kind==='use') selected=origin;
        else if(kind==='delete'){
          servers.splice(index,1);
          if(selected===origin) selected=servers[0]?.url || '';
        }else throw Error('Unknown server action.');
      }
      if(selected!==settings.serverUrl && this.child) throw Error('Stop the bot before changing its active server.');
      if(selected!==settings.serverUrl && selected) await probe(selected);
      if(selected!==settings.serverUrl) this.selectAccount(selected ? (await trustedRoute(this.routeCache,{},selected))?.origin || selected : null);
      settings.servers=servers; settings.serverUrl=selected;
      await this.save();
    } finally {this.busy=false;this.update();}
  }
  selectAccount(origin) {
    const settings=this.settings;
    const old=Object.hasOwn(settings,'accountOrigin') ? settings.accountOrigin : settings.legacyServer;
    if(origin!==old){
      settings.memberships ||= {};
      if(old) settings.memberships[old]={communities:settings.communities,pendingCommunities:settings.pendingCommunities};
      settings.communities=settings.memberships[origin]?.communities || [];
      settings.pendingCommunities=settings.memberships[origin]?.pendingCommunities || [];
    }
    settings.accountOrigin=origin;
    this.account=this.accountFor(origin);
  }
  async profile(value) {
    const profile = await validateProfile(value);
    if(this.busy || ['Starting','Stopping','Awaiting approval'].includes(this.phase)) throw new Error('Wait for the current operation to finish.');
    this.busy = true; this.update();
    try {
      const file = path.join(this.config, 'profile.json');
      await writeFile(file + '.tmp', JSON.stringify(profile, null, 2));
      await rename(file + '.tmp', file);
      this.botProfile = profile;
      if(this.child) {
        const child=this.child, requestId=randomUUID();
        await new Promise((resolve,reject)=>{
          const finish=error=>{clearTimeout(timer); child.off('message',receive); child.off('exit',exited); error?reject(error):resolve();};
          const receive=message=>{if(message?.type==='profile-applied' && message.requestId===requestId) finish(message.error?new Error(message.error):null);};
          const exited=()=>finish(new Error('The bot stopped before the profile was applied.'));
          const timer=setTimeout(()=>finish(new Error('Profile was saved, but live application timed out. Save again to retry.')),35000);
          child.on('message',receive); child.once('exit',exited);
          child.send({type:'apply-profile',requestId},error=>{if(error) finish(error);});
        });
      }
    } finally {this.busy = false; this.update();}
  }
  async modules(value) {
    if(this.busy || ['Starting','Stopping','Awaiting approval'].includes(this.phase)) throw new Error('Wait for the current operation to finish.');
    const controls=validateControls(value);
    if(controls.disabledModules.some(id=>!allCommands.some(c=>c.module===id)) || controls.disabledCommands.some(name=>!allCommands.some(c=>c.name===name))) throw new Error('Unknown module or command.');
    this.busy=true; this.update();
    try {
      const file=path.join(this.config,'global-controls.json');
      await writeFile(file+'.tmp',JSON.stringify(controls,null,2)); await rename(file+'.tmp',file);
      this.controls=controls;
      if(this.child) {
        if(moduleEnabled('morsreply',controls) && this.ai?.modelPath) await this.ai.start();
        const child=this.child, requestId=randomUUID();
        await new Promise((resolve,reject)=>{
          const finish=(error)=>{clearTimeout(timer); child.off('message',receive); child.off('exit',exited); error?reject(error):resolve();};
          const receive=message=>{if(message?.type==='modules-applied' && message.requestId===requestId) finish(message.error?new Error(message.error):null);};
          const exited=()=>finish(new Error('The bot stopped before module controls were applied.'));
          const timer=setTimeout(()=>finish(new Error('Module controls were saved, but live application timed out. Save again to retry.')),30000);
          child.on('message',receive); child.once('exit',exited);
          child.send({type:'apply-modules',requestId},error=>{if(error) finish(error);});
        });
        if(!moduleEnabled('morsreply',controls)) await this.ai?.stop();
      }
    } finally {this.busy=false; this.update();}
  }
  async start(invite = '') {
    if(this.child || this.busy || this.phase === 'Stopping') throw new Error('Stop the bot before joining another community.');
    if(typeof invite !== 'string' || invite.length > 16000) throw new Error('Enter a valid Pulchra invite.');
    invite = invite.trim();
    if(invite && !/^(?:pulchra:\/\/join\/|https:\/\/pulchra\.mors\/(?:join|connect)\/)[^\s]+$/.test(invite)) throw new Error('Enter a valid Pulchra invite.');
    this.busy = true; this.update();
    try {
      const settings = await this.confirmedSettings();
      this.phase = 'Starting'; this.update();
      if(moduleEnabled('morsreply',this.controls) && this.ai?.modelPath) await this.ai.start();
      await mkdir(this.account, {recursive:true});
      const env = {...process.env, ELECTRON_RUN_AS_NODE:'1', MORSBOT_DATA_ROOT:this.account, MORSBOT_CONFIG_ROOT:this.config,
        NO_COLOR:'1'};
      delete env.MORSBOT_INVITE; delete env.MORSBOT_INVITES;
      const child = fork(path.join(this.runtime, 'desktop/central-worker.mjs'), [], {
        execPath:this.executable, cwd:this.runtime, env, silent:true, windowsHide:true});
      this.child = child;
      this.pendingCommunity = invite ? {name:'New community', pending:true, status:'Joining'} : null;
      child.once('spawn', () => {this.startedAt = Date.now(); this.update();});
      const diagnostics = new Map();
      for(const stream of ['stdout','stderr']) {
        const lines = createInterface({input:child[stream], crlfDelay:Infinity});
        lines.on('line', line => this.receiveLog(line, stream, diagnostics));
        lines.once('close', () => {
          const last = diagnostics.get(stream);
          if(last?.repeats) this.log(last.text,{level:last.level,fields:{...last.fields,repeats:last.repeats}});
        });
      }
      child.on('error', error => {this.child = null; this.startedAt = null; this.pendingCommunity = null; this.phase = 'Error'; this.active.clear(); this.log(error.message, {level:'error',fields:{error:errorDetails(error)}});});
      child.stdin.on('error', error => this.log(error.message, {level:'error',fields:{error:errorDetails(error)}}));
      child.on('message', message => {
        if(message?.type === 'host-rejected') {
          this.settings.pendingCommunities=this.settings.pendingCommunities.filter(c=>c.scopeId!==message.scopeId);
          this.phase=this.settings.pendingCommunities.length?'Awaiting approval':'Running';
          void this.save().catch(error=>this.log(error.message,{level:'error'}));
          this.log('Community join request rejected.');return;
        }
        if(message?.type === 'host-pending') {
          const requests=message.communities;
          if(!Array.isArray(requests) || requests.some(c=>!/^scope_[a-z2-7]{51}[aq]$/.test(c?.scopeId) ||
            typeof c.name!=='string' || !c.name.trim() || c.name.length>200))return;
          this.pendingCommunity=null;
          this.settings.pendingCommunities=[...new Map(requests.map(({scopeId,name})=>[scopeId,{scopeId,name}])).values()];
          if(this.phase==='Starting'){
            this.phase=this.settings.pendingCommunities.length?'Awaiting approval':'Running';
            if(this.settings.pendingCommunities.length) this.log("Approve Morsbot in your community's join requests.");
          }
          void this.save().catch(error=>this.log(error.message,{level:'error'}));
          this.update();return;
        }
        if(message?.type === 'metrics') {
          const sample = {};
          if(Number.isSafeInteger(message.events) && message.events > 0 && message.events <= 1000000) sample.events = message.events;
          if(!Object.keys(sample).length) return;
          this.history.metric(sample, Math.floor(Date.now()/1000));
          this.history.schedule(error => this.log(`Could not save metrics: ${error.message}`, {level:'error'}));
          this.update(); return;
        }
        if(message?.type === 'community-avatar') {
          const community = this.settings.communities.find(c => c.id === message.id);
          if(!community || !(message.avatar === null || typeof message.avatar === 'string' && message.avatar.length <= 3 * 1024 * 1024 && /^data:image\/webp;base64,[A-Za-z0-9+/=]+$/.test(message.avatar))) return;
          community.avatar = message.avatar;
          void this.save().catch(error => this.log(error.message, {level:'error',fields:{error:errorDetails(error)}})); this.update(); return;
        }
        if(message?.type !== 'community' || !/^scope_[a-z2-7]{51}[aq]$/.test(message.id)) return;
        this.active.add(message.id); this.phase = 'Running'; this.startedAt ??= Date.now();
        this.settings.pendingCommunities=this.settings.pendingCommunities.filter(c=>c.scopeId!==message.id);
        const community = this.settings.communities.find(c => c.id === message.id);
        const name = typeof message.name === 'string' ? message.name.slice(0, 200) : '';
        if(community) community.name = name; else this.settings.communities.push({id:message.id, name});
        void this.save().catch(error => this.log(error.message, {level:'error',fields:{error:errorDetails(error)}}));
        this.update();
      });
      child.once('exit', (code, signal) => {
        this.queueDepths.clear();
        this.queueEntries.clear();
        this.child = null; this.startedAt = null; this.pendingCommunity = null; this.active.clear();
        const stopping = this.phase === 'Stopping';
        if(code === 75 && !stopping) {
          this.phase='Starting'; this.update();
          void this.start().catch(error => this.log(error.message, {level:'error',fields:{error:errorDetails(error)}}));
        } else {
          this.phase='Stopping'; this.update();
          this.exitCleanup=Promise.resolve().then(()=>this.ai?.stop()).then(()=>{
            this.phase=code===0 || stopping ? 'Stopped' : 'Error';
          }).catch(error=>{
            this.phase='Error'; this.log(error.message,{level:'error',module:'morsreply'});
          }).finally(()=>{this.exitCleanup=null;this.update();});
        }
        if(code && code !== 75 && !stopping) this.log('Bot process stopped unexpectedly', {level:'error',fields:{exitCode:code,signal}});
      });
      child.stdin.end(JSON.stringify({...settings, invite}));
    } catch(error) {if(this.phase === 'Starting') this.phase = 'Error'; await this.ai?.stop(); throw error;}
    finally {this.busy = false; this.update();}
  }
  async stop() {
    const child = this.child; if(!child) {if(this.exitCleanup) await this.exitCleanup; else await this.ai?.stop(); return this.history.flush();}
    const stopping = this.phase === 'Stopping';
    this.phase = 'Stopping'; this.update();
    const exit = once(child, 'exit');
    if(!stopping && child.connected) child.send({type:'stop'}, error => {
      if(error && error.code !== 'ERR_IPC_CHANNEL_CLOSED') this.log(error.message, {level:'error'});
    });
    // The SDK owns graceful host cleanup. Never delete state while it is running.
    let timer;
    try {await Promise.race([exit, new Promise((_, reject) => {timer = setTimeout(() => reject(new Error('The bot is still stopping. Wait before resetting or closing.')), 20000);})]);}
    finally {clearTimeout(timer); await this.exitCleanup; await this.history.flush();}
  }
  async centralSettings() {
    const url=this.settings.serverUrl;
    if(!url && !process.env.MORSBOT_HOST_CONFIG) throw Error('Choose a server in Preferences before starting Morsbot.');
    const route=url && !process.env.MORSBOT_HOST_CONFIG && await trustedRoute(this.routeCache,{},url);
    this.selectAccount(route?.origin || url);
    return botLaunchSettings({directory:this.account,config:process.env.MORSBOT_HOST_CONFIG,route,
      binary:process.env.PULCHRA_V2_BINARY || path.join(this.runtime,'bin',process.platform==='win32'?'pulchra-host-v2.exe':'pulchra-host-v2'),scopeIds:[],serverUrl:url});
  }
  async confirmedSettings() {
    const settings=await this.centralSettings();
    await confirmFirstConnection(settings,async (origin,fingerprint)=>{
      const {dialog}=await import('electron');
      const answer=await dialog.showMessageBox({
        type:'question',title:'First connection',message:'Trust this server?',
        detail:[origin,'SHA-256 fingerprint',fingerprint.toUpperCase().match(/.{4}/g).join(' '),
          'Compare this fingerprint with the server operator through another channel before allowing Morsbot to sign in.'].join('\n\n'),
        buttons:['Cancel','Trust server'],defaultId:0,cancelId:0,noLink:true
      });
      return answer.response===1;
    });
    return settings;
  }
  async removeCommunity(id) {
    if(this.busy) throw new Error('Wait for the current operation to finish.');
    if(!this.settings.communities.some(c => c.id === id)) throw new Error('Unknown community.');
    this.busy = true; this.update();
    let host;
    try {
      await this.stop();
      // Legacy P2P rows use a hex ID and have no central membership to leave.
      if (!/^[0-9a-f]{64}$/i.test(id)) {
        const settings = await this.confirmedSettings();
        host = await startBotHost(settings);
        await connectBotAccount(host.client,settings.account);
        try {
          for (let page=0;page<16;page++) {
            if (!(await host.client.message.sync(id)).hasMore) break;
            if (page===15) throw Error('Community is still synchronizing.');
          }
          const {revision} = await host.client.community.ownership(id);
          await host.client.community.leave({requestId:newRequestId(), scopeId:id, revision:Number(revision), successorIdentity:null});
        } catch(error) {
          // First sync reports deletion. Later attempts can hit the host's
          // local deletion marker before sync reaches the server.
          if (error.status===403) {
            const {communities}=await host.client.community.list();
            if (communities.some(row=>row.scopeId===id)) throw error;
          } else if (error.code!=='scope_deleted') throw error;
        }
      }
      this.settings.communities = this.settings.communities.filter(c => c.id !== id);
      await this.history.clear(id);
      await this.save(); this.log('Community removed. The bot is stopped.');
    } finally {await host?.stop(); this.busy = false; this.update();}
  }
  async reset(confirmation) {
    if(confirmation !== 'RESET') throw new Error('Type RESET to confirm.');
    if(this.child || this.busy) throw new Error('Stop Morsbot before resetting.');
    this.busy = true; this.update();
    try {
    await removeAllVaultCredentials(this.directory);
    for(const name of ['account', 'config','servers']) {
      const target = path.join(this.directory, name);
      const info = await lstat(target).catch(error => {if(error.code !== 'ENOENT') throw error;});
      if(info?.isSymbolicLink()) throw new Error('Reset refuses linked data folders.');
      await rm(target, {recursive:true, force:true});
    }
    await this.history.clear();
    this.logStore.clear();
    this.queueDepths.clear();this.queueEntries.clear();
    this.controls = {disabledModules:[],disabledCommands:[]}; this.settings = defaults(); this.logs = []; this.active.clear(); this.phase = 'Stopped';
    await this.save(); await this.init(); this.update();
    } finally {this.busy = false; this.update();}
  }
}
