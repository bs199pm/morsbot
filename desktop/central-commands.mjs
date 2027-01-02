import {prepareCard,openCard} from './central-cards.mjs';
import {prepareCommunityBanner} from './community-banner.mjs';
import {interactions} from './command-interactions.mjs';
import {newUser,starboard,levels,dailyStreak,stats,trials,morsReply,polls,welcomeLeave,cleanStreak,leaderboard} from '../.build/commands.js';
import {moduleEnabled} from '../.build/modules/global-controls.js';
import {isDeepStrictEqual} from 'node:util';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {readJson,writeJson} from '@pulchra/standard-library/storage';
import {setTimeout as delay} from 'node:timers/promises';
import {commandDefinitions} from '@pulchra/standard-library/commands';
import {terminalLog,withLogContext} from '@pulchra/standard-library/logging';
import {newRequestId} from '@pulchra/standard-library';

function encodedId(prefix, digest) {
  const bits = Array.from(digest, byte => byte.toString(2).padStart(8, '0')).join('');
  return prefix + bits.match(/.{1,5}/g).map(group =>
    'abcdefghijklmnopqrstuvwxyz234567'[Number.parseInt(group.padEnd(5, '0'), 2)]).join('');
}

// Business modules key their per-community files and member statistics by the 32 ID bytes.
function moduleId(id, prefix) {
  const value=id.slice(prefix.length);
  if (!id.startsWith(prefix) || !/^[a-z2-7]{51}[aq]$/.test(value)) throw Error('Invalid module identifier.');
  const alphabet='abcdefghijklmnopqrstuvwxyz234567';
  const bits=Array.from(value, c=>alphabet.indexOf(c).toString(2).padStart(5,'0')).join('');
  return Buffer.from(bits.slice(0,256).match(/.{8}/g).map(byte=>parseInt(byte,2))).toString('hex');
}

// The host projects our own writes at receipt time. A fresh server revision
// lets us use that verified projection without replaying the community log.
export async function readRoleDirectory(client,root,signal,capabilities){
  const options={signal};
  const [local,access]=await Promise.all([client.roles.list(root,options),capabilities()]);
  if(local.scopeId!==root || access.scopeId!==root)throw Error('Role catalog scope mismatch.');
  let page=local;
  if(BigInt(page.revision)<BigInt(access.communityRevision)){
    while((await client.message.sync(root,{catchUp:true,signal})).hasMore){}
    page=await client.roles.list(root,options);
  }
  if(page.scopeId!==root || page.revision!==access.communityRevision)throw Error('Role catalog is synchronizing.');
  return [page,access];
}

function memberDirectory(client, root, signal, readOnce, callerIdentity) {
  return async request=>{
    const {kind,filter,cursor}=request;
    const capabilities=()=>readOnce('capabilities',()=>client.channel.capabilities(root,{signal}));
    if(kind==='read_rules'){
      const r=await client.rules.read(root,{signal});
      return {kind:'rules',markdown:r.markdown,enabled:r.enabled,can_manage:r.canManage,policy_revision:r.communityRevision};
    }
    if(kind==='publish_rules'){
      await client.rules.change({scopeId:root,requestId:request.operation_id.slice(0,32),revision:Number(request.expected_policy_revision),
        change:{kind:'publish',enabled:request.enabled,markdown:request.markdown}},{signal});
      return {kind:'saved',operation_id:request.operation_id};
    }
    if(kind==='read_overwrites'||kind==='set_overwrite'){
      const read=kind==='read_overwrites';
      const category=(read?request.scope.kind:request.scope_kind)==='category';
      const channel=read?request.scope.id:request.scope_id,target=request.target;
      if(!/^[0-9a-f]{64}$/.test(channel))throw Error('Invalid channel target.');
      const scopeId=encodedId('scope_',Buffer.from(channel,'hex'));
      // The settings module obtains channel IDs from this community's authenticated directory.
      const everyone=target.kind==='role' && target.id==='protected:1';
      if(!everyone && !/^[0-9a-f]{64}$/.test(target.id))throw Error('Invalid permission subject.');
      const raw=everyone?Buffer.alloc(32):Buffer.from(target.id,'hex');
      const key=(everyone?'0':target.kind==='role'?'1':'2')+':'+raw.toString('base64');
      async function unchanged(prior,synced,scopeRevision,policyRevision,through){
        const expected=request.expected_value;
        if(expected===undefined||synced){
          return (request.expected_synced===undefined||request.expected_synced===synced)&&
            request.expected_scope_revision===scopeRevision&&request.expected_policy_revision===policyRevision&&
            request.expected_overwrite_revision===(prior?through:null);
        }
        if(request.expected_synced!==false||!(Number(request.expected_scope_revision)>0&&Number(request.expected_scope_revision)<=Number(scopeRevision))||
          !(Number(request.expected_policy_revision)>0&&Number(request.expected_policy_revision)<=Number(policyRevision)))return false;
        if(prior?expected?.allow!==String(prior.allow)||expected?.deny!==String(prior.deny):expected!==null)return false;
        if(!everyone&&target.kind==='role'&&request.expected_policy_revision!==policyRevision){
          const current=await client.roles.list(root,{signal});
          const role=current.roles[subject.roleId];
          return current.revision===policyRevision&&!!role&&String(role.revision)===target.revision;
        }
        return true;
      }
      const subject=everyone?{kind:'everyone'}:target.kind==='role'?{kind:'role',roleId:encodedId('role_',raw)}:{kind:'member',identityId:encodedId('pid_',raw)};
      if(category){
        if(!/^0{32}[0-9a-f]{32}$/.test(channel))throw Error('Invalid category target.');
        const groupId='cg_'+channel.slice(32);
        let after='',page;
        do {
          page=await readOnce('groups:'+after,()=>client.groups.read(root,after,{signal}));
          if(page.items.some(group=>group.id===groupId))break;
          if(!page.next)throw Error('Category no longer exists.');
          after=page.next;
        }while(after);
        const prior=page.policies[groupId]?.[key],revision=page.communityRevision;
        if(read){
          const access=await capabilities();
          return {kind:'overwrites',scope:request.scope,scope_revision:revision,policy_revision:revision,
            can_manage:!!(BigInt(access.permissions)&(1n<<21n)),synced:false,next_cursor:null,
            rows:prior?[{target,revision,value:{allow:String(prior.allow),deny:String(prior.deny)}}]:[]};
        }
        if(!await unchanged(prior,false,revision,revision,revision))throw Error('Category permissions changed. Refresh before retrying.');
        await client.groups.change({scopeId:root,requestId:request.operation_id.slice(0,32),revision:Number(revision),
          change:{kind:'overwrite',groupId,subject,allow:Number(request.value?.allow??0),deny:Number(request.value?.deny??0)}},{signal});
        return {kind:'saved',operation_id:request.operation_id};
      }
      const {policy,mode,caps}=await readOnce('overwrites:'+scopeId,async()=>{
        await client.message.sync(scopeId,{catchUp:true,signal});
        const policy=await client.channel.policy(scopeId,{signal});
        if(policy.parentScopeId!==root)throw Error("Channel belongs to a different community.");
        const mode=await client.channel.postingMode(scopeId,{signal});
        return {policy,mode,caps:await client.channel.capabilities(scopeId,{signal})};
      });
      const prior=policy.overwrites[key];
      if(read)return {kind:'overwrites',scope:request.scope,scope_revision:mode.scopeRevision,policy_revision:caps.communityRevision,
        can_manage:!!(BigInt(caps.permissions)&(1n<<21n)),viewer_id:moduleId((await client.server.session({signal})).identityId,'pid_'),
        synced:policy.categorySynced,category:null,next_cursor:null,rows:prior?[{target,revision:policy.confirmedThrough,value:{allow:String(prior.allow),deny:String(prior.deny)}}]:[]};
      if(!await unchanged(prior,policy.categorySynced,mode.scopeRevision,caps.communityRevision,policy.confirmedThrough))throw Error('Channel permissions changed. Refresh before retrying.');

      await client.channel.access({requestId:request.operation_id.slice(0,32),scopeId,revision:Number(mode.scopeRevision),communityRevision:Number(caps.communityRevision),subject,
        allow:Number(request.value?.allow??0),deny:Number(request.value?.deny??0)},{signal});
      return {kind:'saved',operation_id:request.operation_id};
    }
    if(kind==='capabilities'){
      const access=await capabilities();
      return {kind,policy_revision:access.communityRevision,effective_permissions:String(access.permissions)};
    }
    if(kind==='list_roles'){
      const [page,access]=await readOnce('roles',()=>readRoleDirectory(client,root,signal,capabilities));
      // Use the same revision for the choices and the authenticated caller's
      // assignments. The server checks membership and authority on each write.
      const caller=request.includeCaller ? {
        can_assign_roles:!!(BigInt(access.permissions)&(1n<<20n)),
        assignments:Object.entries(page.roles).filter(([key,r])=>key.startsWith('role_')&&r.members.includes(callerIdentity))
          .map(([key])=>({role_id:moduleId(key,'role_'),revision:String(page.revision)}))
      } : undefined;
      return {kind:'roles',...(caller?{caller}:{}),policy_revision:page.revision,highest_position:access.highestRolePosition,delegable_permissions:String(access.permissions),can_manage:!!(BigInt(access.permissions)&(1n<<19n)),
        rows:Object.entries(page.roles).filter(([key,role])=>!request.assignableOnly || (key.startsWith('role_') &&
          role.position<access.highestRolePosition && (BigInt(access.permissions)&(1n<<20n))!==0n &&
          (BigInt(role.permissions)&~BigInt(access.permissions))===0n)).map(([key,role])=>{
          const protectedRole=key==='protected:1'?'everyone':key==='protected:5'?'owner':key.startsWith('bot:')?'bot':null;
          return {id:protectedRole?key:moduleId(key,'role_'),kind:protectedRole??'custom',name:role.name,
            position:role.position,permissions:String(role.permissions),revision:String(role.revision),description:role.appearance.description,
            color:role.appearance.color,icon_image:role.appearance.iconImage,mentionable:role.appearance.mentionable,display_separately:role.appearance.displaySeparately,
            ...(request.includeMembers && key.startsWith('role_')?{members:role.members.map(id=>moduleId(id,'pid_'))}:{})};
        })};
    }
    if(kind==='reorder_roles'){
      const roles=request.roles.map(role=>({roleId:role.id==='protected:1'||role.id.startsWith('bot:')?role.id:encodedId('role_',Buffer.from(role.id,'hex')),roleRevision:Number(role.expected_revision)}));
      const saved=await client.roles.change({scopeId:root,requestId:request.operation_id.slice(0,32),
        revision:Number(request.expected_policy_revision),change:{kind:'reorder',roles}},{signal});
      return {kind:'saved',operation_id:request.operation_id,policy_revision:saved.revision};
    }
    if(['create_role','update_role','assign_role','unassign_role'].includes(kind)){
      const role=request.role;
      const custom=request.role_id??role?.id;
      if(!/^[a-f0-9]{64}$/.test(custom)&&!(kind==='update_role'&&['protected:1','protected:5'].includes(custom)))throw Error('A manageable role is required.');
      const roleId=custom==='protected:1'||custom==='protected:5'?custom:encodedId('role_',Buffer.from(custom,'hex'));
      let revision=Number(request.expected_policy_revision);
      let position=Number(role?.position);
      if(kind==='create_role'){
        const catalog=await client.roles.list(root,{signal});
        if(!Number.isSafeInteger(revision)||revision<1||Number(catalog.revision)<revision)throw Error('Role catalog changed.');
        revision=Number(catalog.revision);
        const used=new Set(Object.values(catalog.roles).map(row=>Number(row.position)));
        const access=await capabilities(),highest=Number(access.highestRolePosition);
        const ranks=[-1,...used].filter(rank=>rank<highest).sort((a,b)=>a-b);ranks.push(highest);
        let gap=0;for(let i=1;i<ranks.length;i++){if(ranks[i]-ranks[i-1]>gap){gap=ranks[i]-ranks[i-1];position=Math.floor((ranks[i]+ranks[i-1])/2);}}
        if(gap<2)throw Error('There is no room for a role below the bot.');
      }
      const change=role?{...(roleId.startsWith('protected:')?{kind:'protected',roleKind:Number(roleId.slice(10))}:{kind:'put',roleId}),roleRevision:kind==='create_role'?0:Number(request.expected_role_revision),
        position,permissions:Number(role.permissions),name:role.name,
        appearance:{description:role.description??'',color:role.color??null,iconImage:role.icon_image??null,mentionable:role.mentionable===true,displaySeparately:role.display_separately===true}}
        :{kind:kind==='assign_role'?'assign':'unassign',roleId,roleRevision:Number(request.expected_role_revision),identityId:encodedId('pid_',Buffer.from(request.member_id,'hex'))};
      const saved=await client.roles.change({scopeId:root,requestId:request.operation_id.slice(0,32),revision,change},{signal});
      return {kind:'saved',operation_id:request.operation_id,policy_revision:saved.revision};
    }
    if(kind!=='list_members'||filter?.state!=='active'||filter.role_id)throw Error('Unsupported member query.');
    const page=await client.community.members({scopeId:root,after:cursor??'',...(request.joinDates?{details:true}:{})},{signal});
    const roles=filter.search?await client.roles.list(root,{signal}):null,access=roles?await capabilities():null;
    return {kind:'members',rows:page.items.map(member=>({
      id:moduleId(member.identityId,'pid_'),state:member.state,isBot:member.isBot,
      display_name:member.profile?.displayName??member.identityId,...(request.joinDates?{joinedAtMs:member.joinedAtMs}:{}),
      ...(roles?{can_assign_roles:!!(BigInt(access.permissions)&(1n<<20n)),assignments:Object.entries(roles.roles)
        .filter(([key,r])=>key.startsWith('role_')&&r.members.includes(member.identityId))
        .map(([key,r])=>({role_id:moduleId(key,'role_'),revision:String(roles.revision)}))}:{})
    })).filter(member=>!filter.search||member.id===filter.search),next_cursor:page.hasMore?page.next:null};
  };
}

function commandId(name, permissions) {
  return encodedId('command_',createHash('sha256').update('morsbot/command/v1\0').update(name).update('\0').update(String(permissions)).digest());
}

export function installationPrekeyScope(root, installation) {
  return encodedId('scope_',createHash('sha256').update('pulchra:bot-installation-prekey:v1\0').update(root).update(installation).digest());
}

// Each addressed offer lasts five minutes. Reuse an issuance ID across
// restarts and retries in the same four-minute renewal window.
export function commandOfferWindow(){return Math.floor(Date.now()/240000);}

export function commandCatalog(commands) {
  return commandDefinitions(commands).map(({name, description, required_permissions, options}) => {
    const permissions = Number(required_permissions);
    if (!Number.isSafeInteger(permissions) || permissions < 0) throw Error('Invalid command permission mask.');
    return {commandId:commandId(name,permissions), name, description, permissions, ...(options.length ? {options} : {})};
  });
}

// A community menu survives device changes. A caller needs an addressed offer to start a private session.
const offerWindows = new WeakMap();
export async function publishInitialCatalog(client, scopeId, installation, commands, issuer) {
  const {botIdentity,installationId,revision,keyEpoch}=installation;
  const existing=await client.bot.openCatalog({scopeId,botIdentity}).catch(error=>{
    if(error.status!==403)throw error;
    return null;
  });
  const definitions=commandCatalog(commands);
  const scope=installationPrekeyScope(scopeId,installationId),window=commandOfferWindow();
  let cache=offerWindows.get(client);
  if(cache?.window!==window){cache={window,issued:new Set(),denied:new Map()};offerWindows.set(client,cache);}
  let deniedOffer;
  let after='';
  do {
    const page=await client.community.members({scopeId,after});
    for(const member of page.items){
      if(member.isBot || member.state!=='active')continue;
      const device=member.profile?.keyBindingVerified ? member.profile.deviceId
        : member.commandDevice ?? (member.identityId===issuer?.issuerIdentity ? issuer.issuerDevice : null);
      if(!device)continue;
      const requestId=createHash('sha256').update(JSON.stringify(['morsbot/resume-offer/v1',scope,device,window])).digest('hex').slice(0,32);
      if(cache.issued.has(requestId))continue;
      if(cache.denied.has(requestId)){deniedOffer=cache.denied.get(requestId);continue;}
      try {
        await client.prekey.publish({scopeId:scope,requestId,senderIdentity:member.identityId,senderDevice:device});
      } catch(error) {
        if(error.status!==403)throw error;
        cache.denied.set(requestId,error);
        deniedOffer=error;
        continue;
      }
      cache.issued.add(requestId);
    }
    if(page.hasMore && (!page.next || page.next===after))throw Error('Member roster did not advance.');
    after=page.hasMore?page.next:'';
  }while(after);
  // The composer can invoke a command as soon as the menu is published.
  // Finish issuing addressed offers first, even on a brand-new installation.
  if(existing?.communityKeyEpoch!==String(keyEpoch) || !isDeepStrictEqual(existing?.commands,definitions)){
    await client.bot.catalog({requestId:newRequestId(),scopeId,revision,keyEpoch,installationId,
      catalogRevision:Number(existing?.catalogRevision??0),commands:definitions,communityReadable:true,recipients:[]});
  }
  if(deniedOffer)return {deniedOffer};
  return 'available';
}

// Presence renews much more frequently than command offers. A rejected
// recipient must not invalidate a successful catalog or other recipients.
export function commandOfferRefresher(client,botIdentity,commands,issuers,signal,log=terminalLog) {
  const states=new Map();
  return async (scopeId,changed=false)=>{
    const window=commandOfferWindow();
    const previous=states.get(scopeId);
    if(signal.aborted || Date.now()<previous?.retryAt || (!changed && previous?.window===window))return;
    let stage='installation check',failure,delay=0;
    try {
      const installation=await client.bot.inspect({scopeId,botIdentity},{signal});
      if(!installation.active){states.delete(scopeId);return;}
      stage='command catalog';
      const result=await publishInitialCatalog(client,scopeId,installation,commands,issuers.get(scopeId));
      if(result.deniedOffer){
        stage='device offer';
        failure=result.deniedOffer;
      }
    } catch(error) {
      failure=error;
      delay=Math.min(240000,(previous?.delay || 15000)*2);
    }
    if(signal.aborted)return;
    const context={source:'morsbot.worker',communityId:scopeId};
    if(!failure){
      states.set(scopeId,{window});
      if(previous?.issue)log('Command offers are available again.',{...context,level:'info'});
      return;
    }
    const {status,diagnosticCode,code,correlation_id,operation}=failure;
    const reason=diagnosticCode || (status ? 'HTTP '+status : code || failure.name);
    const issue=stage+' '+reason;
    states.set(scopeId,{window:delay?undefined:window,retryAt:Date.now()+delay,delay,issue});
    if(previous?.issue===issue)return;
    const message=delay ? 'Command offers unavailable during '+stage : 'Command offer rejected for one or more devices';
    log(`${message} (${reason}). Retrying automatically.`,{...context,level:'warn',
      fields:{stage,code,status,diagnosticCode,operation,correlation_id}});
  };
}

/** Only describe calls that the bot's own unlocked host can currently open. */
export async function* pendingCommands(client, scopeId, {signal,skip=()=>false,concurrency=1} = {}) {
  // A simultaneous admission refresh can temporarily occupy local custody.
  // Retry only reads for the same page or invocation, before yielding any work.
  async function read(operation) {
    for (let attempt=0;;attempt++) {
      try { return await operation(); }
      catch (error) {
        if (error.status!==503 || attempt>=4) throw error;
        await delay(100 * 2**attempt,undefined,{signal:intake});
      }
    }
  }
  async function open(id) {
    try {
      const call=await read(()=>client.bot.openCall({scopeId:id},{signal:intake}));
      if(call.scopeId!==id)throw Error('Invalid private command scope.');
      return {call};
    }catch(error){
      if(error.status===403 || error.status===410)return {};
      return {error};
    }
  }
  // Read ahead across notification boundaries, with the same bound for
  // single-call hints and catch-up pages. Only hand off in arrival order.
  const stop=new AbortController();
  const intake=AbortSignal.any([signal,stop.signal]);
  async function* incoming(){
    for await(const ids of client.bot.invocationChanges(scopeId,{signal:intake})){
      if(ids!==null){yield* ids;continue;}
      let after='';
      do{
        let page;
        try{page=await read(()=>client.bot.pending({scopeId,after},{signal:intake}));}
        catch(error){if(error.status===403)break;throw error;}
        yield* page.items;
        after=page.next;
      }while(after);
    }
  }
  const source=incoming(),opening=new Map();
  let next,ended;
  try{
    while(!intake.aborted && (!ended||opening.size)){
      if(!ended && opening.size<concurrency){
        next??=source.next().catch(error=>({done:true,error}));
      }
      const first=opening.values().next().value;
      const result=next && first ? await Promise.race([first,next]) : await (first??next);
      if('done' in result){
        next=undefined;
        if(result.done){ended=result;continue;}
        const id=result.value;
        if(!opening.has(id)&&!skip(id))opening.set(id,open(id));
      }else{
        opening.delete(opening.keys().next().value);
        if(result.error)throw result.error;
        if(result.call)yield result.call;
      }
    }
    if(ended?.error)throw ended.error;
  }finally{
    stop.abort();
    await source.return();
  }
}

// An initial handshake consumes an addressed one-time prekey.
// Reopening the same invocation must replenish it at most once.
export async function replenishCommandPrekey(client, call, keyScope, signal) {
  const device=call.callerDevice;
  const requestId = createHash('sha256').update('morsbot/next-call-prekey/v1\0').update(call.scopeId).digest('hex').slice(0,32);
  await client.prekey.publish({scopeId:keyScope,requestId,senderIdentity:call.callerIdentity,senderDevice:device},{signal});
}

// Listing requests and installs MLS membership through the host.
export async function listCommunityChannels(client,root,signal,beforePage){
  const channels=new Map();
  let after=0;
  do{
    await beforePage?.();
    const page=await client.channel.list({parentScopeId:root,after},{signal});
    for(const channel of page.channels)channels.set(channel.scopeId,channel.keyStatus);
    if(!page.hasMore)return channels;
    if(page.next<=after)throw Error('Channel catalog did not advance.');
    after=page.next;
  }while(!signal.aborted);
}

async function writeCard(client,signal,request,card){
  const editing=!!request.operationId;
  const write=input=>editing ? client.message.edit(input,{signal}) : client.message.send(input,{signal});
  const input={...request,text:card.text};
  if(!card.controls.length)return write(input);
  try{
    return await write({...input,controls:card.controls});
  }catch(error){
    // SDK 0.2.340 rejects the new field locally, before sending any request.
    // Never retry a host rejection or a write with an uncertain outcome.
    if(error.code!=='invalid_request'||error.status!=null||error.uncertain)throw error;
    const result=await write(input);
    if(!editing && result.status!=='accepted')return result;
    const scopeId=request.scopeId;
    const operationId=editing ? request.operationId : encodedId('op_',Buffer.from(result.operationId,'base64'));
    const objectRevision=editing ? Number(result.objectRevision) : 1;
    const controlRequest=createHash('sha256').update(JSON.stringify(['card-controls',scopeId,operationId,objectRevision])).digest('hex').slice(0,32);
    await client.bot.replyAction({scopeId,operationId,requestId:controlRequest,change:{kind:'controls',objectRevision,actions:card.controls}},{signal});
    return result;
  }
}

function communityClient(client,root,call,signal,replyPrivate,assessing=false){
  // One read-only /community invocation. Never share snapshots with a Sync button.
  const reads=assessing ? new Map() : null;
  const readOnce=(key,load)=>{
    if(!reads)return load();
    if(!reads.has(key))reads.set(key,load());
    return reads.get(key);
  };
  const channelId=moduleId(call.sourceScopeId,'scope_'),started=performance.now();
  let synced=false;
  const channelScope=id=>{
    if(!/^channel05_[a-f0-9]{64}$/.test(id))throw Error('Invalid channel ID.');
    return encodedId('scope_',Buffer.from(id.slice(10),'hex'));
  };
  const channelPage=async(cursor,noticeChannel)=>{
    const list=()=>client.channel.list({parentScopeId:root,after:Number(cursor??0)},{signal});
    let page=await list(),refreshed=false;
    for(const row of page.channels){
      if(row.keyStatus==='available')continue;
      try{
        if(row.keyStatus==='pending_client_grant')continue;
        await client.message.sync(row.scopeId,{catchUp:true,signal});
        refreshed=true;
      }catch(error){
        // Access to this channel can change between listing and syncing it.
        if(error.status!==403)throw error;
      }
    }
    if(refreshed)page=await list();
    if(page.hasMore && page.next<=Number(cursor??0))throw Error('Channel directory did not advance.');
    // Keep the membership event queued until we can evaluate its destination's permissions.
    if(noticeChannel && page.channels.some(row=>row.keyStatus!=='available' && moduleId(row.scopeId,'scope_')===noticeChannel)){
      throw Error('Waiting for the member notice channel key.');
    }
    return {pending:page.channels.some(row=>row.keyStatus!=='available'),channels:page.channels.filter(row=>row.keyStatus==='available').map(row=>({
      ...row,id:moduleId(row.scopeId,'scope_')
    })),nextCursor:page.hasMore?String(page.next):null};
  };
  async function finishUpload(fileId){
    let previousChunks=-1;
    for(;;){
      const result=await client.file.upload(fileId,{signal,firstBatch:true});
      if(result.availableRemotely)return;
      if(result.status==='quota')throw Error('The server rejected the file because the storage quota is full.');
      if(result.status!=='uploading'||result.uploadedChunks<=previousChunks)throw Error('The host could not advance the file upload.');
      previousChunks=result.uploadedChunks;
    }
  }
  async function uploadImage(scopeId,kind,contentBase64,seed,stillFrame=false){
    const requestId=createHash('sha256').update(JSON.stringify([seed,kind,stillFrame,contentBase64])).digest('hex').slice(0,32);
    const asset=await client.asset.create({requestId,scopeId,kind,contentBase64,stillFrame},{signal});
    await finishUpload(asset.fileId);
    return asset;
  }
  async function branding(request){
    const read=()=>client.community.appearance(root,{signal});
    let row=await read();
    if(request.kind==='update'){
      if(row.brandingRevision!==request.expected_revision)throw Error('Community appearance changed.');
      const details={...row.details,name:request.name,description:request.description,themeColor:request.theme_color??row.details.themeColor};
      for(const [key,field,kind] of [['icon','avatar','avatar'],['banner','banner','community-banner']]){
        if(request[key].kind==='replace'){
          const content=key==='banner' ? await prepareCommunityBanner(request[key].content_base64,signal) : request[key].content_base64;
          const image=await uploadImage(root,kind,content,row.brandingRevision);
          details[field+'FileId']=image.fileId;
          details[field+'StillFileId']=image.frames>1?(await uploadImage(root,kind,content,row.brandingRevision,true)).fileId:null;
        }
      }
      await client.community.setAppearance({requestId:newRequestId(),scopeId:root,revision:Number(row.revision),details},{signal});
      await client.message.sync(root,{catchUp:true,signal});
      row=await read();
    }
    return {name:row.details.name,description:row.details.description,theme_color:row.details.themeColor,
      has_icon:!!row.details.avatarFileId,has_banner:!!row.details.bannerFileId,can_edit:row.canManage,revision:row.brandingRevision};
  }
  async function moderation(op){
    const kind=op.definition_kind??op.value?.details.kind;
    const templates=kind==='default',api=templates?client.punishmentTemplates:client.offences;
    const prefix=templates?'template_':'offence_';
    if(op.kind==='list'){
      const page=await api.read(root,{signal});
      const rows=page.items.map(row=>{
        const action=templates?{...row.action}:null;
        if(action?.channel)action.channel=moduleId(action.channel,'scope_');
        return {id:moduleId(row.id,prefix),name:row.name,description:row.description,enabled:row.enabled,version:String(row.version),
          details:templates?{kind,action,public_reason:row.publicReason,private_guidance:row.privateGuidance}:
            {kind,targets:row.targets,default:row.defaultTemplate?{id:moduleId(row.defaultTemplate.id,'template_'),version:String(row.defaultTemplate.version)}:null}};
      });
      return {kind:'page',definition_kind:kind,rows,policy_revision:page.revision,catalog_revision:page.revision,next_cursor:null};
    }
    if(op.kind!=='save'||!['offence','default'].includes(kind))throw Error('Unsupported moderation definition.');
    const {id,name,version,enabled,description,details}=op.value;
    const definition={id:encodedId(prefix,Buffer.from(id,'hex')),name,version:Number(version),enabled,description};
    if(templates){
      const action={...details.action};
      if(action.channel)action.channel=encodedId('scope_',Buffer.from(action.channel,'hex'));
      Object.assign(definition,{action,publicReason:details.public_reason,privateGuidance:details.private_guidance});
    }else{
      definition.targets=details.targets;
      if(details.default)definition.defaultTemplate={id:encodedId('template_',Buffer.from(details.default.id,'hex')),version:Number(details.default.version)};
    }
    const result=await api.change({requestId:op.operation_id.slice(0,32),scopeId:root,revision:Number(op.expected_policy_revision),definition},{signal});
    if(templates && result.status!=='saved')throw Error('Punishment template save was not confirmed.');
    const revision=templates?op.expected_policy_revision:result.revision;
    return {kind:'saved',version,catalog_revision:revision,policy_revision:revision,operation_id:op.operation_id};
  }
  const settingsRow=row=>({channel_id:'channel05_'+row.id,calling_enabled:row.callingEnabled,mention_color:row.mentionColor??null,
    history_days:row.historyDays??null,capture_protection:row.captureProtection??false,slowmode_seconds:row.slowmodeSeconds,
    nsfw_message:row.nsfwMessage,icon:row.iconFileId??null,icon_still:row.iconStillFileId??null});
  const groupId=value=>{
    if(value===null)return null;
    if(!/^channel_group05_0{32}[a-f0-9]{32}$/.test(value))throw Error('Invalid category ID.');
    return 'cg_'+value.slice(-32);
  };
  const settings=async request=>{
    const wanted=new Set(request.kind==='read'?request.channel_ids:[request.channel_id]),rows=[];
    let cursor=null;
    do{
      const page=await channelPage(cursor);
      for(const row of page.channels)if(wanted.has('channel05_'+row.id))rows.push(row);
      cursor=page.nextCursor;
    }while(cursor && rows.length<wanted.size);
    if(rows.length!==wanted.size)throw Error('Channel settings unavailable.');
    if(request.kind==='read')return {kind:'settings',rows:rows.map(settingsRow)};
    if(request.kind!=='save')throw Error('Unsupported channel settings.');
    const row=rows[0];
    await client.channel.setMetadata({requestId:request.operation_id.slice(5,37),scopeId:row.scopeId,revision:Number(request.expected_revision),
      details:{name:request.name,description:request.description??'',nsfw:request.nsfw,nsfwMessage:request.nsfw_message,mentionColor:request.mention_color,
        iconFileId:request.icon,iconStillFileId:request.icon_still,callingEnabled:request.calling_enabled,
        historyDays:request.history_days===undefined ? row.historyDays??null : request.history_days,
        captureProtection:request.capture_protection??row.captureProtection??false,slowmodeSeconds:request.slowmode_seconds??row.slowmodeSeconds}},{signal});
    return {kind:'saved'};
  };
  const command=async({kind,args})=>{
    const requestId=args.operation_id.slice(5,37),receipt={operation_id:args.operation_id};
    if(kind==='create_channel_group'||kind==='set_channel_group_position'){
      const id=groupId(args.channel_group_id);
      let after='',page,group;
      do{
        page=await client.groups.read(root,after,{signal});
        group=page.items.find(g=>g.id===id);
        after=page.next;
      }while(kind==='set_channel_group_position'&&!group&&after);
      if(kind==='set_channel_group_position'&&!group)throw Error('Category changed.');
      const revision=kind==='set_channel_group_position'?args.expected_revision:page.communityRevision;
      await client.groups.change({requestId,scopeId:root,revision:Number(revision),change:{kind:'put',
        group:{id,name:group?.name??args.name,description:group?.description??args.description,position:Number(args.position)}}},{signal});
    }else if(kind==='create_channel'){
      const parent=await client.community.ownership(root,{signal});
      const channel=await client.channel.create({requestId,parentScopeId:root,parentRevision:Number(parent.revision),name:args.name,
        description:args.description,nsfw:args.nsfw,private:false,groupId:groupId(args.channel_group_id),position:Number(args.position??0)},{signal});
      receipt.channel_id='channel05_'+moduleId(channel.scopeId,'scope_');
      receipt.revision='1';
    }else if(kind==='set_channel_placement'){
      const scopeId=encodedId('scope_',Buffer.from(args.channel_id.slice(10),'hex'));
      await client.channel.setPlacement({requestId,scopeId,revision:Number(args.expected_revision),groupId:groupId(args.channel_group_id),position:Number(args.position)},{signal});
    }else if(kind==='delete_channel'){
      if(!/^channel05_[a-f0-9]{64}$/.test(args.channel_id))throw Error('Invalid reset channel.');
      const scopeId=encodedId('scope_',Buffer.from(args.channel_id.slice(10),'hex'));
      if((await client.channel.policy(scopeId,{signal})).parentScopeId!==root)throw Error('Invalid reset community.');
      await client.channel.delete({requestId,scopeId,revision:Number(args.expected_revision)},{signal});
    }else if(kind==='delete_channel_group'){
      if(args.delete_child_channels!==false)throw Error('Reset may only delete individually confirmed channels.');
      const result=await client.groups.change({requestId,scopeId:root,revision:Number(args.expected_revision),
        change:{kind:'remove',groupId:groupId(args.channel_group_id),deleteChildren:false}},{signal});
      receipt.revision=result.revision;
    }else throw Error('Unsupported community operation.');
    return {kind:'committed',args:{receipt}};
  };
  const can=async(action,target)=>{
    if(action==='deleteMessage')return target.channelId===channelId;
    if(!['send','sendEmbed'].includes(action))return false;
    const targetChannel=target?.channelId??channelId;
    const required=action==='send'?3n:131n;
    let cursor=null;
    do{
      const page=await channelPage(cursor,call.kind==='member-event'?targetChannel:undefined),channel=page.channels.find(row=>row.id===targetChannel);
      if(channel)return (BigInt(channel.permissions)&required)===required;
      cursor=page.nextCursor;
    }while(cursor);
    return false;
  };
  return {communityId:moduleId(root,'scope_'),authorId:moduleId(call.botIdentity,'pid_'),channelId,
    musicChannel(id){
      if(!/^[0-9a-f]{64}$/.test(id))throw Error('Invalid music channel.');
      return {host:client,scopeId:encodedId('scope_',Buffer.from(id,'hex'))};
    },
    asset:{communitySoundbites:async({operation_id,name,content_base64,image_base64})=>{
      const id='sb_'+operation_id.slice(0,28);
      const audio=await client.file.create({requestId:operation_id.slice(32),scopeId:root,filename:name+'.wav',
        mimeType:'audio/wav',contentBase64:content_base64},{signal});
      // Drain both uploads before reporting a failure so a retry cannot
      // race an unfinished upload of the same file.
      const [sound,art]=await Promise.allSettled([
        finishUpload(audio.fileId),
        image_base64?uploadImage(root,'soundbite-image',image_base64,operation_id,true):null
      ]);
      if(sound.status==='rejected')throw sound.reason;
      if(art.status==='rejected')throw art.reason;
      const image=art.value;
      await client.soundbites.change({scopeId:root,requestId:operation_id.slice(0,32),revision:0,
        change:{kind:'put',soundbite:{id,name,audioId:audio.fileId,imageId:image?.fileId??null}}},{signal});
      return {id};
    },channelIconImages:async input=>{
      const scopeId=encodedId('scope_',Buffer.from(input.channel_id,'hex'));
      const upload=await uploadImage(scopeId,'channel-icon',input.content_base64,input.operation_id);
      const still=upload.frames>1?await uploadImage(scopeId,'channel-icon',input.content_base64,input.operation_id,true):null;
      await settings({...input.settings,icon:upload.fileId,icon_still:still?.fileId??null});
      return {attachment_id:input.operation_id,file_id:upload.fileId,still:null,settings_saved:true};
    },roleIconImages:async({content_base64,crop})=>{
      const icon=await client.asset.roleIcon({contentBase64:content_base64,crop},{signal});
      return {icon_image:icon.iconImage};
    },communityEmojis:async({operation_id,name,content_base64})=>{
      const id='ce_'+operation_id.slice(0,28);
      const seed='emoji-upload-v2:'+operation_id;
      const image=await uploadImage(root,'emoji',content_base64,seed);
      const still=image.frames>1?await uploadImage(root,'emoji',content_base64,seed,true):null;
      await client.emojis.change({requestId:operation_id.slice(0,32),scopeId:root,revision:0,
        change:{kind:'put',emoji:{id,name,aliases:[],imageId:image.fileId,stillId:still?.fileId??null}}},{signal});
      terminalLog(`Synced emoji :${name}:`,{source:'morsbot.community-builder',communityId:root,module:'community-builder',
        command:'community',invocationId:call.scopeId,fields:{event:'emoji_synced',name}});
      return {id};
    },get:async({kind,after})=>{
      if(kind!=='emojis' && kind!=='soundbites')throw Error('Unsupported community asset directory.');
      const page=await client[kind].read(root,after??'',{signal});
      return {rows:page.items,next:page.next??null};
    }},
    channel:{listCommunity:channelPage,settings,
      retention:async id=>{
        const scopeId=channelScope(id);
        // The host syncs through the last page before reading the policy.
        const policy=await client.channel.retention(scopeId,{signal});
        if(policy.days===undefined)throw Error('Incomplete channel retention policy.');
        return policy;
      },
      setRetention:(id,revision,days)=>client.channel.setRetention({scopeId:channelScope(id),requestId:newRequestId(),revision,days},{signal}),
      anonymousChannels:async request=>{
      const mode=async id=>{
        const scopeId=channelScope(id);
        const current=await client.channel.postingMode(scopeId,{signal});
        return {scopeId,current};
      };
      if(request.kind==='read'){
        const rows=[];
        for(const channel_id of request.channel_ids)rows.push({channel_id,enabled:(await mode(channel_id)).current.anonymousOnly});
        return {rows};
      }
      if(request.kind!=='enable')throw Error('Unsupported channel posting mode.');
      const {scopeId,current}=await mode(request.channel_id);
      const revision=current.anonymousOnly?current.scopeRevision:(await client.channel.enableAnonymous({requestId:newRequestId(),scopeId,revision:Number(current.scopeRevision)},{signal})).revision;
      return {saved:true,revision};
    }},permission:{admin:memberDirectory(client,root,signal,readOnce,call.callerIdentity),can},
    member:{moderation,membership:async op=>{
      if(op.kind!=='apply_punishment'||op.report_id!==null||!['warning','restriction'].includes(op.action?.kind)||
        ![op.subject,op.operation_id,op.action_id].every(value=>/^[a-f0-9]{64}$/.test(value)))throw Error('Invalid trial action.');
      const identity=encodedId('pid_',Buffer.from(op.subject,'hex'));
      const captureRequestId=op.action_id.slice(0,32);
      const {reportId}=await client.report.capture({requestId:captureRequestId,rootScopeId:root,directAction:true,
        sources:[{kind:'member',scopeId:root,targetId:identity,includeText:false}],reason:'Direct moderation action'},{signal});
      const sent=await client.report.send({requestId:op.action_id.slice(32),captureRequestId,imageCount:0},{signal});
      if(sent.reportId!==reportId||sent.status!=='submitted')throw Error('Waiting for the encrypted moderation case.');
      const access=await client.report.status({reportId},{signal});
      // Capture binds the subject. The server checks the actor and hierarchy on each action.
      if(access.reportId!==reportId||access.rootScopeId!==root||!access.directAction||!access.canReview||access.ownSubject)throw Error('The bot cannot review this case.');
      const note=await client.report.action({requestId:op.operation_id.slice(32),reportId,revision:1,kind:'note',text:op.private_note},{signal});
      if(note.status!=='submitted')throw Error('Waiting for the private moderation note.');
      const warning=op.action.kind==='warning';
      const receipt=await client.report.action({requestId:op.operation_id.slice(0,32),reportId,revision:Number(note.revision),
        kind:warning?'warning':'restrict',text:JSON.stringify({format:'pulchra-notice-v1',reason:op.reason,note:Number(note.revision)}),
        ...(warning?{}:{rule:op.action})},{signal});
      if(receipt.status!=='submitted')throw Error('Waiting for the moderation receipt.');
      return {kind:'action_saved',action_id:op.action_id,operation_id:op.operation_id};
    },get:async id=>{
      const identityId=encodedId('pid_',Buffer.from(id,'hex'));
      let after='';
      do{
        const page=await client.community.members({scopeId:root,after},{signal});
        const member=page.items.find(m=>m.identityId===identityId);
        if(member)return {id,state:member.state,display_name:member.profile?.displayName??'',username:member.profile?.username??'',
          roles:member.isBot?[{kind:'bot'}]:[]};
        if(!page.hasMore)break;
        if(!page.next||page.next===after)throw Error('Member continuation did not advance.');
        after=page.next;
      }while(after);
      throw Error('Member is unavailable.');
    },getName:async id=>{
      try{return (await client.identity.get(encodedId('pid_',Buffer.from(id,'hex')),{signal})).displayName;}
      catch(error){if(error.status!==403)throw error;return id;}
    },
      getAdmissionTime:async()=>null},
    community:{command,branding,getName:async()=>(await client.community.get(root,{signal})).name,
      getMemberCount:async()=>(await client.community.summary(root,{signal})).memberCount,
      query:async({kind,args})=>{
      if(kind==='channels'){
        const page=await channelPage(args.page.cursor);
        if(page.pending)throw Error('Wait for channel access before syncing the channel directory.');
        return {kind,args:{value:{rows:page.channels.map(row=>({channel_id:'channel05_'+row.id,settings:settingsRow(row),retention_days:row.retentionDays,
          channel_group_id:row.groupId?'channel_group05_'+row.groupId.slice(3).padStart(64,'0'):null,name:row.name,description:row.description,
          revision:row.revision,position:String(row.position),nsfw:row.nsfw,minimum_role:'member'})),next_cursor:page.nextCursor}}};
      }
      if(kind==='channel_groups'){
        const cursor=args.page.cursor??'';
        const page=await readOnce('groups:'+cursor,()=>client.groups.read(root,cursor,{signal}));
        return {kind,args:{value:{rows:page.items.map(group=>{
          if(!/^cg_[a-f0-9]{32}$/.test(group.id))throw Error('Invalid channel group.');
          return {channel_group_id:'channel_group05_'+group.id.slice(3).padStart(64,'0'),name:group.name,description:group.description,position:String(group.position),revision:page.communityRevision};
        }),next_cursor:page.next}}};
      }
      if(args.post_id && ['posts','reactions'].includes(kind)){
        const object=args.post_id.replace(/^post05_/,''),channel=args.channel_id.replace(/^channel05_/,'');
        if(!/^[a-f0-9]{64}$/.test(object)||!/^[a-f0-9]{64}$/.test(channel))throw Error('Invalid message target.');
        const scopeId=encodedId('scope_',Buffer.from(channel,'hex')),operationId=encodedId('op_',Buffer.from(object,'hex'));
        let rows=[],next_cursor=null;
        if(kind==='posts'){
          const {message}=await client.message.get(scopeId,operationId,{signal});
          if(message && !message.anonymous)rows=[{post_id:args.post_id,channel_id:args.channel_id,
            author_profile_id:'profile05_'+moduleId(message.authorIdentity,'pid_'),body:message.text,revision:message.objectRevision}];
        }else{
          const page=await client.message.reactions({scopeId,operationId,after:args.page.cursor??''},{signal});
          if('anonymous' in page)throw Error('Named reactions are unavailable for this post.');
          rows=page.items.map(item=>({post_id:args.post_id,profile_id:'profile05_'+moduleId(item.actor,'pid_'),emoji:item.reaction,created_at_ms:item.acceptedAtMs}));next_cursor=page.next;
        }
        return {kind,args:{value:{rows,next_cursor}}};
      }
      if(kind!=='posts' || args.channel_id!=='channel05_'+channelId)throw Error('Invalid moderation history target.');
      while(!synced){
        const page=await client.message.sync(call.sourceScopeId,{signal,catchUp:true});
        if(page.status || typeof page.hasMore!=='boolean')throw Error('Channel history is unavailable.');
        synced=!page.hasMore;
        if(performance.now()-started>50000)throw Error('Channel history is still synchronizing. Try again.');
      }
      const page=await client.message.history({scopeId:call.sourceScopeId,...(args.page.cursor?{before:args.page.cursor}:{})},{signal}).catch(error=>{throw Error('Channel history read failed ('+error.status+').');});
      return {kind:'posts',args:{value:{next_cursor:page.nextBefore,rows:page.messages.filter(message=>!message.anonymous).map(message=>({
        post_id:'post05_'+moduleId(message.operationId,'op_'),channel_id:args.channel_id,
        author_profile_id:'profile05_'+moduleId(message.authorIdentity,'pid_'),created_at_ms:String(message.acceptedAtMs),
        revision:message.objectRevision,body:message.text,reply_to_post_id:message.replyTo?'post05_'+moduleId(message.replyTo,'op_'):null,
        deleted:false
      }))}}};
    }},
    message:{setTyping:async(active,{channelId:target=channelId}={})=>{
      if(target!==channelId)throw Error('Invalid typing channel.');
      await client.signals.publish({scopeId:call.sourceScopeId,kind:'typing',active},{signal});
      return {actor_id:moduleId(call.botIdentity,'pid_'),channel_id:channelId,active};
    },sendEmbed:async(rendered,options)=>{
      if(!await can('sendEmbed',options))throw Error('The bot cannot post embeds in the selected channel.');
      const scopeId=encodedId('scope_',Buffer.from(options.channelId??channelId,'hex'));
      const card=prepareCard(JSON.parse(rendered),'',encodedId);
      const sent=await writeCard(client,signal,{requestId:options.operationId.slice(0,32),scopeId},card);
      if(sent.status!=='accepted')throw Error('The bot post is pending host acceptance.');
      const bytes=Buffer.from(sent.operationId,'base64');
      return {id:bytes.toString('hex')};
    },dismissPrivateReply:async(id,options)=>{
      if(!/^[a-f0-9]{64}$/.test(options.originalCallId)||!/^[a-f0-9]{64}$/.test(id))throw Error('Invalid poll setup.');
      const scopeId=encodedId('scope_',Buffer.from(options.originalCallId,'hex'));
      const operationId=encodedId('op_',Buffer.from(id,'hex'));
      if(call.kind==='interaction'){
        if(scopeId!==call.source?.scopeId||scopeId===call.sourceScopeId||options.channelId!==channelId||
          operationId!==call.source.operationId)throw Error('Invalid private reply target.');
        await replyPrivate('Published.');
      }else if(call.kind!=='scheduled')throw Error('Invalid poll setup.');
      return client.bot.replyAction({scopeId,operationId,
        requestId:options.operationId.slice(0,32),change:{kind:'dismiss'}},{signal});
    },edit:async(id,objectRevision,content,options)=>{
      const scopeId=encodedId('scope_',Buffer.from(options.channelId,'hex')),operationId=encodedId('op_',Buffer.from(id,'hex'));
      if((await client.channel.policy(scopeId,{signal})).parentScopeId!==root ||
        (await client.message.get(scopeId,operationId,{signal})).message?.authorIdentity!==call.botIdentity)throw Error('Invalid bot message.');
      const card=prepareCard(JSON.parse(content.embedHtml),content.text??'',encodedId);
      await writeCard(client,signal,{requestId:options.operationId.slice(0,32),scopeId,operationId,objectRevision},card);
      return {id};
    },delete:async(id,objectRevision,options)=>{
      const scopeId=encodedId('scope_',Buffer.from(options.channelId,'hex'));
      if(options.channelId!==channelId){
        const operationId=encodedId('op_',Buffer.from(id,'hex'));
        if((await client.channel.policy(scopeId,{signal})).parentScopeId!==root ||
          (await client.message.get(scopeId,operationId,{signal})).message?.authorIdentity!==call.botIdentity)throw Error('Invalid moderation target.');
      }
      return client.message.remove({requestId:options.operationId.slice(0,32),scopeId,
        operationId:encodedId('op_',Buffer.from(id,'hex')),objectRevision},{signal}).catch(error=>{if(error.status===403)throw Error('The host denied deletion of the selected message.');throw error;});
    },editPrivateReply:async(id,original,content,options)=>{
      if(id!==original || options.channelId!==channelId)throw Error('Invalid private reply target.');
      const card=content.embedHtml && prepareCard(JSON.parse(content.embedHtml),content.text??'',encodedId);
      const edit={requestId:options.operationId.slice(0,32),scopeId:call.scopeId,operationId:id,objectRevision:1};
      return card ? writeCard(client,signal,edit,card) : client.message.edit({...edit,text:content.text},{signal});
    }}};
}

// Only a complete roster can drive join and leave notices.
export async function consumeMemberChanges(client,root,botIdentity,signal){
  // The role module schedules its own work independently of welcome notice delivery.
  newUser.communityChanged(moduleId(root,'scope_'));
  if(!moduleEnabled('welcome-leave'))return;
  const file=pathToFileURL(path.join(process.env.MORSBOT_DATA_ROOT,'member-events',root+'.json'));
  const previous=await readJson(file);
  const adapter=communityClient(client,root,{kind:'member-event',sourceScopeId:root,botIdentity},signal);
  async function deliver(snapshot){
    while(snapshot.pending.length){
      const member = snapshot.pending[0];
      await welcomeLeave.onMemberChange(member,adapter);
      terminalLog(member.type === 'member.joined' ? 'Member joined the community' : 'Member left the community',
        {source:'morsbot.worker',communityId:root,fields:{event:member.type,memberId:member.entityId}});
      snapshot.pending.shift();
      await writeJson(file,snapshot);
    }
  }
  if(previous?.pending.length)await deliver(previous);
  async function roster(checkPrevious){
    let after='',revision,total,drift=false;
    const members=new Set();
    do{
      signal.throwIfAborted();
      const page=await client.community.members({scopeId:root,after},{signal});
      if(!after&&checkPrevious&&previous?.revision===page.communityRevision)return;
      revision??=page.communityRevision;
      total??=page.totalMatches;
      drift||=revision!==page.communityRevision;
      if(total!==page.totalMatches)throw Error('Member count changed while reading.');
      for(const member of page.items){
        if(members.has(member.identityId))throw Error('Duplicate member in directory.');
        members.add(member.identityId);
      }
      if(!page.hasMore)break;
      if(!page.next||page.next===after)throw Error('Member directory did not advance.');
      after=page.next;
    }while(true);
    signal.throwIfAborted();
    if(members.size!==total)throw Error('Incomplete member directory.');
    return {revision,members,drift};
  }
  const current=await roster(true);
  if(!current)return;
  const {revision,members,drift}=current;
  const snapshot={revision,members:[...members],pending:[]};
  if(previous){
    const prior=new Set(previous.members);
    for(const [source,other,type] of [[members,prior,'member.joined'],[prior,members,'member.left']]){
      for(const identity of source)if(!other.has(identity))snapshot.pending.push({type,entityId:moduleId(identity,'pid_'),
        id:createHash('sha256').update(JSON.stringify(['morsbot/member-notice/v1',root,revision,type,identity])).digest('hex')});
    }
  }
  // A join and a leave can cancel out in the total. Verify identities before sending notices.
  if(drift&&(!previous||snapshot.pending.length)){
    const verified=await roster(false);
    if(verified.members.size!==members.size||[...members].some(id=>!verified.members.has(id)))throw Error('Member directory changed while reading.');
  }
  await writeJson(file,snapshot);
  await deliver(snapshot);
}

export async function startCommunitySchedules(client,root,botIdentity,signal,log){
  const adapter=communityClient(client,root,{kind:'scheduled',sourceScopeId:root,botIdentity},signal);
  await newUser.start(adapter,{signal,log});
  for(const [name,module] of [['polls',polls],['daily-streak',dailyStreak],['clean-streak',cleanStreak],['leaderboard',leaderboard],['stats',stats],['trials',trials]]){
    if(moduleEnabled(name))await module.start(adapter,{signal,log});
  }
}

export async function dispatchPrivateCommand(client, call, commands, {signal,root,receivedAt=performance.now(),watchDisplay} = {}) {
  const command = commands.find(candidate => commandId(candidate.name,candidate.requiredPermissions ?? '0') === call.commandId);
  // Each private invocation scope belongs to exactly one caller. A duplicate
  // delivery retries the same reply operation and cannot widen its audience.
  const requestId = createHash('sha256').update('morsbot/private-reply/v1\0').update(call.scopeId).digest('hex').slice(0,32);
  const started=performance.now();
  const attribution={communityId:root,invocationId:call.scopeId,module:command?.module,command:command?.name};
  let displayed;
  const replyPrivate = async content => {
    const card=content?.embedHtml && !content.embedTree ? prepareCard(JSON.parse(content.embedHtml),content.text??'',encodedId) : undefined;
    const text=card ? card.text : content?.embedTree && typeof content.text==='string'
      ? 'pulchra.bot-card.v1\n'+JSON.stringify({text:content.text,tree:content.embedTree}) : content;
    if (typeof text !== 'string') throw Error('A text reply is required.');
    const receipt=card ? await writeCard(client,signal,{requestId,scopeId:call.scopeId},card)
      : await client.message.send({requestId, scopeId:call.scopeId, text}, {signal});
    if(watchDisplay && receipt.status==='accepted'){
      const operationId=encodedId('op_',Buffer.from(receipt.operationId,'base64'));
      watchDisplay(call.scopeId,operationId,displayed,root,attribution);
    }
    return {...receipt,id:encodedId('op_',Buffer.from(receipt.operationId,'base64'))};
  };
  if (call.kind==='command' && !command) return replyPrivate('This command is no longer available.');
  let options, requestToReceivedMs = null;
  try {
    const values = JSON.parse(call.arguments);
    if (call.kind === 'command' && command.name === 'morsbot ping' && values && Object.hasOwn(values,'requestedAtMs')) {
      const timestamp = values.requestedAtMs;
      delete values.requestedAtMs;
      const transit = performance.timeOrigin + receivedAt - timestamp;
      if (Number.isSafeInteger(timestamp) && timestamp > 0 && transit >= 0 && transit <= 86400000) requestToReceivedMs = transit;
    }
    options = call.kind === 'interaction' ? values : parseArguments(values,command.options??[]);
  }
  catch { return replyPrivate('Invalid command arguments.'); }
  for (const option of command?.options ?? []) {
    if (option.type==='user' && Object.hasOwn(options,option.name)) options[option.name]=moduleId(options[option.name],'pid_');
  }
  const channelId=moduleId(call.sourceScopeId,'scope_');
  // Moderation authority for an invocation is checked in its source channel.
  // Never interpret an arbitrary channel argument as authority in that channel.
  if(command?.name==='morsbot clear' && Object.hasOwn(options,'channel')){
    if(options.channel!==call.sourceScopeId)return replyPrivate('Run this command in the channel you want to clear.');
    options.channel=channelId;
  }
  const moduleClient=communityClient(client,root,call,signal,replyPrivate,call.kind==='command' && command?.name==='community');
  if(call.kind==='interaction'){
    const source=call.source;
    await client.message.sync(source.scopeId,{catchUp:true,signal});
    const {message}=await client.message.get(source.scopeId,source.operationId,{signal});
    if(!message || message.authorIdentity!==call.botIdentity || Number(message.objectRevision)!==Number(source.objectRevision))
      return replyPrivate('This card has changed. Open it again.');
    const {tree,buttons}=openCard(message.text);
    const button=buttons[options.card_button];
    if(!Number.isInteger(options.card_button)||!button||button.actionId!==call.actionId||
      !Object.hasOwn(interactions,button.id))
      return replyPrivate('This action is unavailable.');
    const buttonIndex=options.card_button;
    delete options.card_button;
    const update=async rendered=>{
      // A viewer-only change (such as role membership) leaves the shared
      // message and controls intact. Acknowledge it in the caller's own scope.
      if(Array.isArray(rendered) && !rendered.length && source.scopeId===call.sourceScopeId){
        await replyPrivate('pulchra.bot-public-reply.v1\n'+JSON.stringify({
          scopeId:source.scopeId,operationId:source.operationId
        }));
        return {id:source.operationId};
      }
      let next;
      if(typeof rendered==='string')next=JSON.parse(rendered);
      else{
        const nodes=new Map();
        function restore(node){
          if(node.id)nodes.set(node.id,node);
          if(node.action){const original=buttons[node.arguments.card_button];node.action.id=original.id;node.arguments=original.arguments;}
          node.children.forEach(restore);
        }
        restore(tree);
        for(const change of rendered){
          const target=nodes.get(change.target);
          if(!target || typeof change.text!=='string'||Object.keys(change).length!==2)throw Error('Unsupported card update.');
          target.children=[{tag:'text',text:change.text,styles:{},command:null,arguments:{},children:[]}];
        }
        next=tree;
      }
      const card=prepareCard(next,JSON.parse(message.text).title,encodedId);
      await writeCard(client,signal,{requestId,scopeId:source.scopeId,operationId:source.operationId,
        objectRevision:Number(source.objectRevision),interactionScopeId:call.scopeId},card);
      return {id:source.operationId};
    };
    return withLogContext(attribution,()=>interactions[button.id]({id:moduleId(call.scopeId,'scope_'),userId:moduleId(call.callerIdentity,'pid_'),
      channelId,actionId:button.id,expiresAt:performance.timeOrigin+receivedAt+900_000,
      source:{post_id:moduleId(source.operationId,'op_'),button:buttonIndex,revision:String(source.objectRevision)},
      client:moduleClient,options:{...options,...button.arguments},update,replyPrivate}));
  }
  await withLogContext(attribution,()=>command.execute({id:moduleId(call.scopeId,'scope_'),name:command.name,options,userId:moduleId(call.callerIdentity,'pid_'),channelId,client:moduleClient,replyPrivate,
    reply:async(content,options)=>{
      if(options?.ephemeral)return replyPrivate(content);
      if(typeof content?.embedHtml!=='string')throw Error('Unsupported public reply.');
      const publicRequest=createHash('sha256').update('morsbot/channel-reply/v1').update(call.scopeId).digest('hex');
      const sent=await moduleClient.message.sendEmbed(content.embedHtml,{channelId,operationId:publicRequest});
      await replyPrivate('pulchra.bot-public-reply.v1\n'+JSON.stringify({scopeId:call.sourceScopeId,
        operationId:encodedId('op_',Buffer.from(sent.id,'hex'))}));
      return sent;
    },
    expiresAt:Date.now()+60000,timing:{requestToReceivedMs,queueMs:started-receivedAt,get processingMs(){return performance.now()-started;}},
    onDisplayed:listener=>{if(!watchDisplay)throw Error('Display receipts are unavailable.');displayed=listener;}}));
}

function parseArguments(values, definitions) {
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw Error('Invalid command arguments.');
  if (Object.keys(values).some(key => !definitions.some(option=>option.name===key))) throw Error('Unknown command option.');
  for (const option of definitions) {
    if (!Object.hasOwn(values,option.name)) {
      if (option.required) throw Error('Missing required command option.');
      continue;
    }
    const value = values[option.name];
    const kind = option.type ?? 'string';
    const valid = kind === 'integer' ? Number.isSafeInteger(value) : kind === 'boolean' ? typeof value === 'boolean'
      : typeof value === 'string' && (kind==='string' || (kind==='user' ? /^pid_[a-z2-7]{51}[aq]$/ :
        kind==='role' ? /^role_[a-z2-7]{51}[aq]$/ : kind==='category' ? /^cg_[a-f0-9]{32}$/ : /^scope_[a-z2-7]{51}[aq]$/).test(value));
    if (!valid || option.choices && !option.choices.some(choice=>choice.value===value)) throw Error('Invalid command option.');
  }
  return values;
}

export async function consumeChannelChanges(client,root,scopeId,botIdentity,issuer,signal){
  const file=pathToFileURL(path.join(process.env.MORSBOT_DATA_ROOT,'channel-events',root,scopeId+'.json'));
  const checkpoint=await readJson(file);
  await client.message.sync(scopeId,{catchUp:true,signal});
  if(!checkpoint){
    const {localThrough}=await client.message.history({scopeId},{signal});
    await writeJson(file,{through:localThrough});
    return;
  }
  const adapter=communityClient(client,root,{kind:'channel-event',sourceScopeId:scopeId,botIdentity,callerIdentity:issuer?.issuerIdentity},signal);
  const channelId=adapter.channelId;
  let after=checkpoint.through,page;
  let received=0;
  do{
    page=await client.message.page({scopeId,after},{signal});
    for(const row of page.messages){
      if(row.anonymous||row.authorIdentity===botIdentity)continue;
      received++;
      const id=moduleId(row.operationId,'op_'),authorId=moduleId(row.authorIdentity,'pid_');
      const message={id,authorId,channelId,text:row.text.replaceAll('<@'+botIdentity+'>','<@profile05_'+adapter.authorId+'>'),createdAt:row.acceptedAtMs,
        replyTo:row.replyTo?moduleId(row.replyTo,'op_'):null,
        reply:text=>client.message.send({scopeId,replyTo:row.operationId,text,
          requestId:createHash('sha256').update('morsbot/automatic-reply/v1').update(row.operationId).digest('hex').slice(0,32)},{signal})};
      for(const [name,mod] of [['levels',levels],['daily-streak',dailyStreak],['stats',stats],['morsreply',morsReply]]){
        if(moduleEnabled(name))await mod.onMessage(message,adapter);
      }
    }
    if(page.hasMoreCached && page.nextAfter===after)throw Error('Message cursor did not advance.');
    after=page.nextAfter;
  }while(page.hasMoreCached);
  if(after===checkpoint.through)return;
  const reactionHandlers=[];
  for(const [name,mod] of [['stats',stats],['levels',levels],['daily-streak',dailyStreak]]){
    if(moduleEnabled(name) && await mod.tracksReactions(adapter))reactionHandlers.push(mod);
  }
  if(moduleEnabled('starboard') && (await starboard.settings(adapter)).enabled)reactionHandlers.push(starboard);
  if(reactionHandlers.length){
    let before=null;
    do{
      const history=await client.message.history({scopeId,before},{signal});
      for(const row of history.messages){
        if(row.anonymous||BigInt(row.lastReactionSequence??0)<=BigInt(checkpoint.through)||
          BigInt(row.lastReactionSequence)>BigInt(after))continue;
        for(const handler of reactionHandlers)await handler.onReaction({channelId,messageId:moduleId(row.operationId,'op_'),id:row.lastReactionSequence},adapter);
      }
      if(history.nextBefore && before===history.nextBefore)throw Error('Channel history did not advance.');
      before=history.nextBefore;
    }while(before);
  }
  await writeJson(file,{through:after});
  return received;
}
