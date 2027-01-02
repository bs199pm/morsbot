import {slashCommands} from '@pulchra/standard-library/commands';
import {enableCentralCards} from '../.build/modules/shared/render-card.js';
import {MorsbotModule} from '../.build/modules/morsbot.js';
import {newUser,communityBuilder,dailyStreak, levels, trials, cleanStreak, morsReply, starboard, welcomeLeave, stats, polls, games, roles, leaderboard,music} from '../.build/commands.js';
import {reloadControls, commandEnabled} from '../.build/modules/global-controls.js';
import {terminalLog,withLogContext} from '@pulchra/standard-library/logging';
import {startBotHost, connectBotAccount} from './central-account.mjs';
import {commandCatalog,commandOfferRefresher,listCommunityChannels,startCommunitySchedules,consumeMemberChanges,consumeChannelChanges, dispatchPrivateCommand, replenishCommandPrekey, installationPrekeyScope} from './central-commands.mjs';
import {newRequestId} from '@pulchra/standard-library';
import {publishSavedProfile} from './profile.mjs';
import {requestBotAdmission, checkBotAdmission} from './central-invitation.mjs';
import path from 'node:path';
import {readCommandStream} from './command-reader.mjs';

// The parent supplies credentials on stdin. They never appear in process arguments.
async function readSettings() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 65536) throw Error('Worker configuration exceeds limit.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
const lifetime = new AbortController();
const stop = () => lifetime.abort();
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
process.on('disconnect', stop);
process.on('message', message => {
  if (message?.type === 'stop') stop();
  if (message?.type === 'apply-modules') {
    try {
      reloadControls();
      newUser.controlsChanged();
      process.send?.({type:'modules-applied',requestId:message.requestId});
    } catch {
      process.send?.({type:'modules-applied',requestId:message.requestId,error:'Could not load saved module controls.'});
    }
  }
});
process.on('pulchra-bot:kill', stop);
process.on('pulchra-bot:restart', () => { process.exitCode = 75; stop(); });
let host;
try {
  const settings = await readSettings();
  host = await startBotHost(settings);
  const identity = await connectBotAccount(host.client, settings.account,
    {dataDirectory:process.env.MORSBOT_DATA_ROOT && path.dirname(process.env.MORSBOT_DATA_ROOT)});
  const publishProfile=()=>publishSavedProfile(host.client,process.env.MORSBOT_CONFIG_ROOT,identity.identityId,settings.account.username,lifetime.signal);
  let profileScope=process.env.MORSBOT_CONFIG_ROOT && await publishProfile();
  let profileDirty=false;
  let profileRetry, profileAttempts=0;
  lifetime.signal.addEventListener('abort',()=>clearTimeout(profileRetry),{once:true});
  process.on('message',async message=>{
    if(message?.type!=='apply-profile') return;
    try { profileScope=await publishProfile(); process.send?.({type:'profile-applied',requestId:message.requestId}); }
    catch { process.send?.({type:'profile-applied',requestId:message.requestId,error:'Could not publish the saved profile to the directory.'}); }
  });
  const restored = new Set(settings.scopeIds);
  const pending = [];
  if (settings.invite) {
    if (!profileScope) await host.client.identity.publish({username:settings.account.username, displayName:'Morsbot', listed:true});
    await requestBotAdmission(host.client, settings.invite, newRequestId());
  }
  const issuers = new Map();
  let after;
  do {
    const page = await host.client.invite.outgoing({limit:32, ...(after ? {after} : {})});
    for (const request of page.items) {
      if (request.observedStatus === 'rejected') continue;
      if (request.preview?.scopeId === request.scopeId) issuers.set(request.scopeId,request.preview);
      // Completed invitations survive deletion. Restore current memberships
      // from community.list() below, which excludes deleted communities.
      if (request.keyStatus === 'ready') continue;
      pending.push({...request});
    }
    after = page.next;
  } while (after);
  process.send?.({type:'host-pending',communities:pending.map(r=>({scopeId:r.scopeId,name:r.preview?.preview?.name ?? 'New community'}))});
  let discoverCommunities=true;
  enableCentralCards();
  const commands = [...slashCommands(new MorsbotModule(), {module:'morsbot'}),
    ...slashCommands(music,{module:'music'}),
    ...slashCommands(communityBuilder,{module:'community-builder'}),
    ...slashCommands(newUser,{module:'new-user'}),...slashCommands(welcomeLeave,{module:'welcome-leave'}),...slashCommands(stats,{module:'stats'}),
    ...slashCommands(polls,{module:'polls'}),...slashCommands(games,{module:'games'}),...slashCommands(roles,{module:'roles'}),
    ...slashCommands(leaderboard,{module:'leaderboard'}),
    ...slashCommands(starboard,{module:'starboard'}),
    ...slashCommands(morsReply,{module:'morsreply'}),
    ...slashCommands(cleanStreak,{module:'clean-streak'}),
    ...slashCommands(trials,{module:'trials'}),
    ...slashCommands(dailyStreak,{module:'daily-streak'}),
    ...slashCommands(levels,{module:'levels'})];
  const scopes = new Map();
  const refreshOffers=commandOfferRefresher(host.client,identity.identityId,commands,issuers,lifetime.signal);
  const avatarIds = new Map();
  const previousAppearance = new Map();
  const appearanceChanges = new Set();
  const channelChanges = new Set();
  const connecting = new Map();
  const channelRoots=new Map(),dirtyChannels=new Set(),pendingNotices=new Map(),dirtyNotices=new Set();
  async function refreshAvatar(scopeId) {
    const {details} = await host.client.community.appearance(scopeId);
    const appearance = {name:details.name, description:details.description, 'theme color':details.themeColor,
      icon:details.avatarFileId, banner:details.bannerFileId};
    const previous = previousAppearance.get(scopeId);
    previousAppearance.set(scopeId,appearance);
    if (previous) {
      const changed = Object.keys(appearance).filter(field=>appearance[field] !== previous[field]);
      if (changed.length) terminalLog('Community profile changed: '+changed.join(', '),
        {source:'morsbot.worker',communityId:scopeId,fields:{event:'community_profile_changed',changed}});
    }
    const fileId = details.avatarStillFileId ?? details.avatarFileId;
    if (avatarIds.get(scopeId) === fileId) return;
    let avatar = null;
    if (fileId) {
      for (let step=0;step<70;step++) {
        if ((await host.client.file.download(fileId)).availableLocally) break;
        if (step===69) return;
      }
      const content = await host.client.file.content(fileId);
      if (content.mimeType !== 'image/webp' || content.contentBase64.length+23 > 3*1024*1024) return;
      avatar = 'data:image/webp;base64,'+content.contentBase64;
    }
    process.send?.({type:'community-avatar',id:scopeId,avatar});
    avatarIds.set(scopeId,fileId);
  }
  let nextPass = Promise.withResolvers();
  const wake = () => nextPass.resolve();
  // The server grants 30 seconds. Renew midway, independently of channel
  // scans and command catalog work, and keep only one publish in flight.
  let presenceTimer,publishing,offersDue=false,retryMs=1000;
  // Periodic renewal can wait briefly for foreground work. Do not hold the
  // worker loop, roster changes or consumed offers behind a long command.
  let activeCommands=0,offerTimer;
  const scheduleOffers=()=>{
    if(offersDue || offerTimer)return;
    if(!activeCommands){offersDue=true;wake();return;}
    offerTimer=setTimeout(()=>{
      offerTimer=undefined;
      offersDue=true;
      wake();
    },3000);
  };
  const publishPresence=()=>{
    if(lifetime.signal.aborted || publishing)return publishing;
    clearTimeout(presenceTimer);
    const busy=music.inCall;
    const started=performance.now();
    publishing=(async()=>{
      let next;
      try{
        const signal=AbortSignal.any([lifetime.signal,AbortSignal.timeout(10000)]);
        await host.client.signals.publish({scopeId:identity.identityId,kind:'presence',active:true,presence:busy?'busy':'online'},{signal});
        retryMs=1000;
        next=Math.max(0,15000-(performance.now()-started));
        scheduleOffers();
      }catch(error){
        if(lifetime.signal.aborted)return;
        terminalLog('Account presence renewal failed',{source:'morsbot.worker',level:'warn',fields:{code:error.code ?? error.name}});
        next=retryMs;
        retryMs=Math.min(10000,retryMs*2);
      }
      if(!lifetime.signal.aborted)presenceTimer=setTimeout(publishPresence,busy===music.inCall?next:0);
    })().finally(()=>{publishing=undefined;});
    return publishing;
  };
  music.onCallChanged=publishPresence;
  await publishPresence();
  const displayReceipts=new Map();
  // A channel scan may take seconds. Read display receipts independently
  // and retain hints that arrive while the preceding read is in flight.
  const displayChanges=new Set();
  const displayTasks=new Map();
  function checkDisplay(scopeId){
    const pending=displayReceipts.get(scopeId);
    if(!pending || signal.aborted)return;
    clearTimeout(pending.catchUp);
    displayChanges.add(scopeId);
    pumpDisplays();
  }
  function pumpDisplays(){
    if(signal.aborted)return;
    for(const id of displayChanges){
      if(displayTasks.size>=4)return;
      if(displayTasks.has(id))continue;
      displayChanges.delete(id);
      const task=readDisplay(id).finally(()=>{
        displayTasks.delete(id);
        pumpDisplays();
      });
      displayTasks.set(id,task);
    }
  }
  async function readDisplay(scopeId){
    const pending=displayReceipts.get(scopeId);
    if(!pending)return;
    if(Date.now()>=pending.expires){displayReceipts.delete(scopeId);return;}
    try{
      const state=await host.client.bot.replyState({scopeId,operationId:pending.operationId},{signal});
      if(state.dismissed){displayReceipts.delete(scopeId);return;}
      if(!state.displayed)return;
      const acknowledgedAt=Date.now();
      terminalLog('Command displayed',{source:'sdk.command_display',...pending.attribution,communityId:pending.communityId,invocationId:scopeId,
        fields:{event:'command_displayed',elapsedMs:state.clientReportedElapsedMilliseconds,acknowledgedAt}});
      await withLogContext(pending.attribution,()=>pending.listener?.({id:pending.operationId,responseId:pending.operationId,
        elapsedMs:state.clientReportedElapsedMilliseconds,acknowledgedAt}));
      displayReceipts.delete(scopeId);
    }catch(error){
      if(signal.aborted)return;
      if(error.status===403)displayReceipts.delete(scopeId);
      terminalLog('Private display receipt unavailable',{source:'morsbot.worker',level:'warn',fields:{code:error.code??error.name}});
    }
  }
  function watchDisplay(scopeId,operationId,listener,communityId,attribution){
    // A scope hint or reconnect starts the read immediately. Avoid occupying
    // a reader with our own write before the caller can acknowledge display.
    // One catch-up covers a receipt that raced registration.
    if(displayReceipts.size>=1024){
      const oldest=displayReceipts.keys().next().value;
      clearTimeout(displayReceipts.get(oldest).catchUp);
      displayReceipts.delete(oldest);
    }
    clearTimeout(displayReceipts.get(scopeId)?.catchUp);
    const catchUp=setTimeout(checkDisplay,150,scopeId);
    catchUp.unref();
    displayReceipts.set(scopeId,{operationId,listener,communityId,attribution,catchUp,expires:Date.now()+86400000});
  }
  // Only background scans should yield. Interactive directory reads must
  // never wait for another command's reply or display receipt.
  let latestReply;
  const yieldToReply=()=>latestReply?.promise;
  const commandReaders=new Map();
  const commandNames=new Map(commandCatalog(commands).map(c=>[c.commandId,c.name]));
  const consumedOffers=new Map();
  async function watchCommands(scope,keyScope,signal){
    await readCommandStream(host.client,scope,{signal,commandNames,
      onQueue:fields=>terminalLog('Command queue sample',{source:'sdk.command_queue',communityId:scope,fields}),
      dispatch:async (call,receivedAt)=>{
        process.send?.({type:'metrics',events:1});
        const startedAt=Date.now();
        const reply=latestReply=Promise.withResolvers();
        const timer=setTimeout(reply.resolve,1000);
        timer.unref();
        const finish=()=>{clearTimeout(timer);reply.resolve();};
        activeCommands++;
        try{
          await dispatchPrivateCommand(host.client, call, commands.filter(c=>commandEnabled(c.module,c.name)), {
            signal,root:scope,receivedAt,
            watchDisplay:(id,operation,listener,...rest)=>watchDisplay(id,operation,listener && (async event=>{
              try{return await listener(event);}finally{finish();}
            }),...rest)
          });
        }finally{
          activeCommands--;
          if(!activeCommands && offerTimer){
            clearTimeout(offerTimer);
            offerTimer=undefined;
            scheduleOffers();
          }
          if(!displayReceipts.get(call.scopeId)?.listener)finish();
        }
        if(process.env.PULCHRA_COMMAND_TRACE==='1')terminalLog('Command completed',{source:'morsbot.command',command:commandNames.get(call.commandId),
          fields:{event:'command_completed',startedAt,atMs:Date.now()}});
      },consumed:call=>{
        const {scopeId,callerIdentity,callerDevice}=call;
        consumedOffers.set(scopeId,{keyScope,scopeId,callerIdentity,callerDevice});
        wake();
      },onRetry:(error,retryMs)=>terminalLog('Command stream interrupted; reconnecting automatically',
        {source:'morsbot.worker',level:'warn',communityId:scope,fields:{code:error.code??error.name,retryMs}})});
  }
  async function activate(scopeId) {
    const installation = await host.client.bot.inspect({scopeId, botIdentity:identity.identityId});
    if (!installation?.active) return;
    const community = await host.client.community.get(scopeId);
    if(!scopes.has(scopeId))await startCommunitySchedules(host.client,scopeId,identity.identityId,lifetime.signal,
      message=>terminalLog(message,{source:'morsbot.worker',level:'warn',communityId:scopeId}));
    scopes.set(scopeId,installationPrekeyScope(scopeId,installation.installationId));
    if(!commandReaders.has(scopeId)){
      const reader=watchCommands(scopeId,scopes.get(scopeId),lifetime.signal).catch(error=>{
        if(!lifetime.signal.aborted){terminalLog('Command stream failed',{source:'morsbot.worker',level:'error',fields:{code:error.code??error.name,status:error.status,frames:String(error.stack??'').split('\n').slice(1,9).map(line=>line.trim().match(/^at (?:async )?([\w.$]+) \(/)?.[1]).filter(Boolean)}});stop();}
      });
      commandReaders.set(scopeId,reader);
    }
    connecting.set(scopeId,community.name);
    appearanceChanges.add(scopeId);
    channelChanges.add(scopeId);
    wake();
  }
  const {signal} = lifetime;
  let admissionTimer, checkAdmissions=true;
  let activationDelay=1000;
  signal.addEventListener('abort',wake,{once:true});
  const monitor = (async()=>{
    try { for await (const hint of host.client.notification.scopeChanges({signal,excludeUploads:true})) {
      for(const id of hint??channelRoots.keys()){
        const channel=channelRoots.get(id);
        if(channel?.pending)channelChanges.add(channel.root);
        else if(channel)dirtyChannels.add(id);
      }
      for(const scopeId of hint ?? displayReceipts.keys())checkDisplay(scopeId);
      for(const scope of scopes.keys())if(hint===null || hint.includes(scope))channelChanges.add(scope);
      for (const scopeId of hint ?? []) {
        if (!scopes.has(scopeId)) continue;
        appearanceChanges.add(scopeId);
      }
      if(profileScope && (hint===null || hint.includes(profileScope))) profileDirty=true;
      wake();
    } }
    finally { if (!signal.aborted) terminalLog('The local host change stream ended',{source:'morsbot.worker',level:'warn'}); stop();wake(); }
  })();
  monitor.catch(()=>{});
  wake();
  try {
    while (!signal.aborted) {
      await nextPass.promise;
      nextPass = Promise.withResolvers();
      if (signal.aborted) break;
      for(const [id,offer] of consumedOffers){
        consumedOffers.delete(id);
        try { await replenishCommandPrekey(host.client,offer,offer.keyScope,signal); }
        catch(error){
          if(signal.aborted)break;
          terminalLog('Could not prepare the next private command',{source:'morsbot.worker',level:'warn',fields:{code:error.code ?? error.name}});
        }
      }
      if(checkAdmissions){
        checkAdmissions=false;
        for(const request of [...pending]){
          try {
            const state=await checkBotAdmission(host.client,request,identity.identityId,signal);
            if(state==='pending')continue;
            if(state==='active')restored.add(request.scopeId);
            else process.send?.({type:'host-rejected',scopeId:request.scopeId});
          }catch(error){
            if(signal.aborted)break;
            if(error.status===503)continue;
            terminalLog('Community admission could not finish; retrying automatically',{source:'morsbot.worker',level:'warn',communityId:request.scopeId,fields:{code:error.code??error.name,status:error.status}});
            continue;
          }
          pending.splice(pending.indexOf(request),1);
        }
        // Finish approved invitations before catalog discovery attempts device enrollment.
        if(discoverCommunities){
          for(const community of (await host.client.community.list()).communities){
            if(community.kind==='community' && !pending.some(r=>r.scopeId===community.scopeId))restored.add(community.scopeId);
          }
          discoverCommunities=false;
        }
        for(const scopeId of restored){
          try {
            await activate(scopeId);
            restored.delete(scopeId);
          } catch(error) {
            if(signal.aborted)break;
            terminalLog('Could not reconnect to community; retrying automatically',{source:'morsbot.worker',level:'warn',communityId:scopeId,fields:{code:error.code??error.name,status:error.status}});
          }
        }
        if(restored.size || pending.length){
          admissionTimer=setTimeout(()=>{checkAdmissions=true;wake();},pending.length?2000:activationDelay);
        }
        activationDelay=restored.size?Math.min(30000,activationDelay*2):1000;
      }
      for(const root of [...channelChanges]){
        channelChanges.delete(root);
        try{
          const channels=await listCommunityChannels(host.client,root,signal,yieldToReply);
          if(!channels)break;
          for(const [id,channel] of channelRoots)if(channel.root===root && !channels.has(id)){channelRoots.delete(id);dirtyChannels.delete(id);}
          for(const [id,status] of channels){
            const pending=status==='pending_client_grant';
            if(pending)dirtyChannels.delete(id);
            else if(!channelRoots.has(id)||channelRoots.get(id).pending)dirtyChannels.add(id);
            channelRoots.set(id,{root,pending});
          }
        }
        catch(error){if(!signal.aborted)terminalLog('Channel key delivery pending',{source:'morsbot.worker',level:'warn',communityId:root,fields:{code:error.code ?? error.name}});}
        await yieldToReply();
        await refreshOffers(root,true);
        // Opening the composer on connection triggers a catalog read.
        if(connecting.has(root) && !signal.aborted){
          process.send?.({type:'community',id:root,name:connecting.get(root)});
          connecting.delete(root);
          terminalLog('Connected to community',{source:'morsbot.worker',communityId:root,fields:{event:'connected'}});
        }
        dirtyNotices.add(root);
      }
      for (const scopeId of [...appearanceChanges]) {
        appearanceChanges.delete(scopeId);
        try { await refreshAvatar(scopeId); }
        catch(error) {
          if (signal.aborted) break;
          terminalLog('Community image unavailable',{source:'morsbot.worker',communityId:scopeId,level:'warn',fields:{code:error.code ?? error.name}});
        }
      }
      if(profileDirty){
        profileDirty=false;
        let retry=false;
        try {
          const work=await host.client.history.refresh({scopeId:profileScope,produce:true},{signal});
          retry=work.status==='pending_client_prekeys';
        } catch(error) {
          if(signal.aborted)break;
          terminalLog('Bot profile key refresh failed',{source:'morsbot.worker',level:'warn',fields:{code:error.code??error.name,status:error.status}});
          retry=error.status===503 || error.code==='transport';
        }
        if(retry && !profileRetry && profileAttempts<6){
          // The join event can precede the reader's addressed offer.
          profileRetry=setTimeout(()=>{profileRetry=undefined;profileDirty=true;wake();},250*2**profileAttempts++);
        }else if(!retry){
          clearTimeout(profileRetry);profileRetry=undefined;profileAttempts=0;
        }
      }
      if(offersDue){
        offersDue=false;
        for(const scopeId of scopes.keys())await refreshOffers(scopeId);
      }
      for(const id of [...dirtyChannels]){
        await yieldToReply();
        dirtyChannels.delete(id);
        const root=channelRoots.get(id)?.root;
        if(!root)continue;
        try{
          const received=await consumeChannelChanges(host.client,root,id,identity.identityId,issuers.get(root),signal);
          if(received){
            process.send?.({type:'metrics',events:received});
            terminalLog(`Received ${received} channel message${received===1?'':'s'}`,
              {source:'morsbot.worker',communityId:root,fields:{event:'channel_messages_received',channelId:id,count:received}});
          }
          if(pendingNotices.has(root))dirtyNotices.add(root);
        }
        catch(error){if(!signal.aborted && error.status!==403)terminalLog('Channel activity pending',{source:'morsbot.worker',level:'warn',communityId:root,fields:{code:error.code??error.name}});}
      }

      // A removal can leave the notice queued after the final channel event.
      // Retry the persisted event on the worker loop, never concurrently.
      for(const root of [...dirtyNotices]){
        dirtyNotices.delete(root);
        const retry=pendingNotices.get(root)??{attempts:0};
        try{
          await consumeMemberChanges(host.client,root,identity.identityId,signal);
          clearTimeout(retry.timer);
          pendingNotices.delete(root);
        }catch(error){
          if(signal.aborted)break;
          pendingNotices.set(root,retry);
          if(!retry.timer && retry.attempts<4){
            retry.timer=setTimeout(()=>{
              retry.timer=undefined;
              dirtyNotices.add(root);
              wake();
            },1000*2**retry.attempts++);
          }
          terminalLog('Member notices pending',{source:'morsbot.worker',level:'warn',communityId:root,
            fields:{code:error.code??error.name,diagnosticCode:error.diagnosticCode,operation:error.operation,reference:error.correlation_id}});
        }
      }
    }
  } finally {
    stop();
    for(const retry of pendingNotices.values())clearTimeout(retry.timer);
    await music.shutdown();
    clearTimeout(admissionTimer);
    clearTimeout(presenceTimer);
    await publishing;
    clearTimeout(offerTimer);
    try { await host.client.signals.publish({scopeId:identity.identityId,kind:'presence',active:false},{signal:AbortSignal.timeout(3500)}); }
    catch(error) { terminalLog('Presence will expire on the server',{source:'morsbot.worker',level:'warn',fields:{code:error.code ?? error.name}}); }
    await Promise.all(commandReaders.values());
    await Promise.all(displayTasks.values());
    await monitor.catch(error=>{if(error.name!=='AbortError') throw error;});
  }
} catch (error) {
  if (error.name !== 'AbortError') {
    const frames=String(error.stack ?? '').split('\n').slice(1,9).map(line=>line.trim().match(/^at (?:async )?([\w.$]+) \(/)?.[1]).filter(Boolean);
    terminalLog('Morsbot worker failed', {source:'morsbot.worker',level:'error',fields:{code:error.code ?? error.name,frames,
      ...(error.diagnosticCode?{diagnosticCode:error.diagnosticCode,operation:error.operation,reference:error.correlation_id}:{}),
      ...(error.accountStage?{accountStage:error.accountStage}:{}),...(Number.isInteger(error.status)?{status:error.status}:{})}});
    process.exitCode = 1;
  }
} finally {
  await host?.stop();
  process.disconnect?.();
}
