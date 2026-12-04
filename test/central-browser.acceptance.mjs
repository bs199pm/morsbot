import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {once} from 'node:events';
import {createHmac,randomBytes} from 'node:crypto';
import {createServer} from 'node:net';
import {readFile,writeFile} from 'node:fs/promises';
import {promisify,stripVTControlCharacters} from 'node:util';
import path from 'node:path';
import {publishSavedProfile} from '../desktop/profile.mjs';
import {joinedDesktop,startOwner} from './central-desktop-fixture.mjs';

const endurance=process.env.MORSBOT_PING_ENDURANCE;
const sampleCount=Number(process.env.MORSBOT_PING_COUNT ?? 1200);
const soak=endurance==='baseline'||endurance==='mixed';
test('the retained channel composer runs Morsbot and renders its private XP card',{timeout:soak?3900000:240000},async t=>{
  if(soak)assert.ok(Number.isSafeInteger(sampleCount) && sampleCount>=10 && sampleCount<=1200);
  const socket=createServer();socket.listen(0,'127.0.0.1');await once(socket,'listening');
  const browserPort=socket.address().port;await new Promise(resolve=>socket.close(resolve));
  const appends=[], replies=[], windowSetup=[], eventReads=[], scopeHints=[], streamEvents=[];
  const observerKey=randomBytes(32);
  const failedRequests=[];
  function observeRequest(method,url,request){
    const session=createHmac('sha256',observerKey).update(request.headers.authorization??'').digest('hex');
    if(method==='GET' && url.split('?')[0]==='/v1/changes'){
      return (status,response)=>{
        if(status!==200)return;
        response.once('close',()=>streamEvents.push({session,event:'close',at:Date.now()}));
        let partial='';
        response.on('data',chunk=>{
          const lines=(partial+chunk.toString('utf8')).split('\n');
          partial=lines.pop();
          for(const line of lines){
            if(line.trimEnd()==='data: ready')streamEvents.push({session,event:'ready',at:Date.now()});
            const match=/^data: (scope_[a-z2-7]{52})\r?$/.exec(line);
            if(match)scopeHints.push({session,scope:match[1],at:Date.now()});
          }
        });
      };
    }
    if(method==='GET' && /^\/v1\/scopes\/scope_[a-z2-7]+\/events\?/.test(url)){
      const start=Date.now();
      return status=>{if(status===200)eventReads.push({url,session,start,end:Date.now()});};
    }
    if(url.endsWith('/command-window')){
      return status=>windowSetup.push({method,status,at:Date.now()});
    }
    if(method!=='POST'||url!=='/v1/operations'){
      const operation=url.startsWith('/v1/prekeys/')?'prekey':url.includes('/bot-catalogs')?'catalog':null;
      return operation ? status=>{
        if(status>=400 && failedRequests.length<32)failedRequests.push({method,operation,status,at:Date.now()});
      } : undefined;
    }
    const start=Date.now();
    const chunks=[];
    request.on('data',chunk=>chunks.push(chunk));
    let command=false,message=false,scope;
    request.once('end',()=>{
      const envelope=JSON.parse(Buffer.concat(chunks));
      const record=Buffer.from(envelope.record,'base64');
      command=record.includes(Buffer.from('command.invoke'));
      message=record.includes(Buffer.from('message.append'));
      // The signed envelope contains the raw 32-byte scope immediately after
      // its operation kind (CBOR byte-string header 0x58 0x20).
      if(command){
        const offset=record.indexOf(Buffer.from('command.invoke'))+'command.invoke'.length;
        if(record[offset]===0x58 && record[offset+1]===32){
          const alphabet='abcdefghijklmnopqrstuvwxyz234567';
          const bits=[...record.subarray(offset+2,offset+34)].map(b=>b.toString(2).padStart(8,'0')).join('').padEnd(260,'0');
          scope='scope_'+bits.match(/.{5}/g).map(group=>alphabet[parseInt(group,2)]).join('');
        }
      }
      chunks.length=0;
    });
    return status=>{if(status===201 && (command||message))(command?appends:replies).push({start,accepted:Date.now(),scope,session});};
  }
  const {owner,ownerCredentials,scopeId,channel,review,directory,page}=await joinedDesktop(t,{startOwner,observeRequest:!soak && process.env.MORSBOT_PING_BENCHMARK==='1'?observeRequest:undefined,
    setupOwner:async(client,credentials,directory)=>{
      const own=await client.server.session();
      await writeFile(path.join(directory,'profile.json'),JSON.stringify({
        displayName:'XP owner',description:'Browser acceptance',styleCode:'',
        avatarData:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZaUAAAAASUVORK5CYII='
      }));
      await publishSavedProfile(client,directory,own.identityId,credentials.username);
    },
    browserOrigins:['http://127.0.0.1:'+browserPort,'http://localhost:'+browserPort]});
  const trafficChannels=[channel.scopeId];
  if(endurance==='mixed'){
    const {newRequestId}=await import('@pulchra/standard-library');
    for(let i=1;i<=2;i++){
      const revision=Number((await owner.client.community.ownership(scopeId)).revision);
      const added=await owner.client.channel.create({requestId:newRequestId(),parentScopeId:scopeId,parentRevision:revision,name:'traffic-'+i,description:'Benchmark',private:false,nsfw:false,anonymous:false});
      trafficChannels.push(added.scopeId);
    }
  }
  await owner.client.account.lock();
  const fixture=path.join(directory,'browser.json');
  await writeFile(fixture,JSON.stringify({hostOrigin:owner.endpoint,token:owner.token,password:ownerCredentials.passphrase,
    username:ownerCredentials.username,browserPort,botCatalog:{scopeId,channelId:channel.scopeId,botIdentity:review.identityId},morsbot:true,publicLeaderboard:process.env.MORSBOT_PUBLIC_LEADERBOARD==='1',endurance,sampleCount,trafficChannels,pingBenchmark:process.env.MORSBOT_PING_BENCHMARK==='1'}));
  const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
  try{
    const result=await promisify(execFile)(process.execPath,[npm,'run','test:angular','--','--include=src/acceptance/bot-catalog.spec.ts','--runner-config=acceptance/frontend-browser.config.mjs'],{
      cwd:path.dirname(process.env.PULCHRA_ACCEPTANCE_FIXTURES),windowsHide:true,timeout:soak?3800000:180000,maxBuffer:4*1024*1024,env:{...process.env,PULCHRA_FE_FIXTURE:fixture}});
    if(!soak && process.env.MORSBOT_PING_BENCHMARK==='1'){
      const output=stripVTControlCharacters(result.stdout+'\n'+result.stderr);
      for(const line of output.match(/PING_HOST_REQUESTS [^\r\n]+/g)??[])t.diagnostic(line);
      const samples=(await readFile(fixture+'.ping-ms','utf8')).trim().split(/\n/).map(line=>JSON.parse(line));
      assert.equal(samples.length,6);
      t.diagnostic('Command key setup relative to first click (ms): '+JSON.stringify(
        windowSetup.map(({method,status,at})=>({method,status,ms:at-samples[0].clickAt}))));
      assert.ok(samples.every(({ms})=>Number.isSafeInteger(ms)&&ms>0));
      t.diagnostic('Rendered ping times in milliseconds: '+samples.map(row=>row.ms).join(', '));
      t.diagnostic('Click to Morsbot receipt (approximate milliseconds): '+samples.map(row=>row.receivedMs??'unknown').join(', '));
      const returns=samples.map(row=>row.ms-row.receivedMs);
      t.diagnostic('Morsbot receipt to visible reply (approximate milliseconds): '+returns.map(ms=>ms.toFixed(1)).join(', '));
      assert.ok(samples.every(({receivedMs})=>Number.isFinite(receivedMs) && receivedMs>=0 && receivedMs<250),
        'Every local ping must reach Morsbot in under 250 ms: '+samples.map(row=>row.receivedMs??'missing').join(', '));
      assert.ok(returns.every(ms=>ms>=0 && ms<250) && samples.every(row=>row.ms<500),'Every local reply must be visible within 250 ms of receipt and 500 ms of click');
    }
    assert.match(result.stdout,/1 passed|1 successful/i);
    if(soak){
      const samples=(await readFile(process.env.MORSBOT_PING_OUTPUT,'utf8')).trim().split(/\r?\n/).map(line=>JSON.parse(line));
      assert.equal(samples.length,sampleCount);
      assert.ok(samples.every(row=>row.ms>0),'Every submitted command must have a rendered reply');
      const state=await page.evaluate(()=>window.morsbot.state());
      assert.ok(state.metrics.events>=samples.length,'Desktop must count received commands');
      const pingLog=state.logs.find(entry=>entry.text==='Ping response prepared');
      assert.equal(pingLog?.command,'morsbot ping');
      assert.ok(pingLog.module,'Command log must identify the module');
      t.diagnostic(`Desktop counted ${state.metrics.events} events. Ping log identifies module ${pingLog.module} and command ${pingLog.command}.`);
    }
  }catch(error){for(const line of String(error.stdout??'').match(/PING_HOST_REQUESTS [^\r\n]+/g)??[])t.diagnostic(line);for(const sample of String(error.stdout??'').match(/PING_SAMPLE [0-9]+ [0-9]+/g)??[])t.diagnostic(sample);if(error.code==='ERR_ASSERTION')t.diagnostic(error.message);t.diagnostic(String(error.stdout??'').slice(-2000));t.diagnostic(String(error.stderr??'').slice(-4000));throw Error('Rendered Morsbot acceptance failed.',{cause:error.code ?? error.signal});}
  finally {
    if(!soak && process.env.MORSBOT_PING_BENCHMARK==='1'){
      const raw=await readFile(fixture+'.ping-ms','utf8').catch(error=>{if(error.code==='ENOENT')return '';throw error;});
      if(!raw.trim())t.diagnostic(JSON.stringify({windowSetup,failedRequests,commandAppends:appends.length}));
      for(const line of raw.trim().split(/\n/).filter(Boolean)){
        const {ms,receivedMs,clickAt,submitAt,overlap}=JSON.parse(line);
        t.diagnostic(JSON.stringify({clickAt,overlap}));
        const matches=appends.filter(a=>a.start>=clickAt&&a.accepted<=clickAt+ms);
        if(matches.length!==1){t.diagnostic('No unique append for this sample');continue;}
        const {start,accepted}=matches[0];
        const reads=eventReads.filter(row=>row.url.startsWith('/v1/scopes/'+matches[0].scope+'/events?') && row.start<=clickAt+ms);
        const caller=matches[0].session;
        t.diagnostic(JSON.stringify({callerStream:streamEvents.filter(row=>row.session===caller && row.at>=clickAt-1000 && row.at<=clickAt+ms).map(row=>[row.event,row.at-clickAt])}));
        t.diagnostic(JSON.stringify({callerHints:scopeHints.filter(row=>row.session===caller && row.scope===matches[0].scope && row.at<=clickAt+ms).map(row=>row.at-clickAt),
          commandScopeReads:reads.map(row=>({caller:row.session===caller,after:new URL(row.url,'http://localhost').searchParams.get('after'),start:row.start-clickAt,end:row.end-clickAt}))}));
        const reply=replies.filter(row=>row.start>=accepted && row.accepted<=clickAt+ms);
        if(reply.length===1)t.diagnostic(JSON.stringify({receiptToReplyAppend:reply[0].start-clickAt-receivedMs,replyAppend:reply[0].accepted-reply[0].start,replyCommitToVisible:clickAt+ms-reply[0].accepted}));
        t.diagnostic(JSON.stringify({clickAt,clickToHost:submitAt-clickAt,hostToAppend:start-submitAt,clickToAppend:start-clickAt,append:accepted-start,acceptedToOpenedApprox:receivedMs===null?null:Math.round(receivedMs-(accepted-clickAt)),receipt:receivedMs}));
      }
    }
  }
});
