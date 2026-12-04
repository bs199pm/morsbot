import test from 'node:test';
import assert from 'node:assert/strict';
import {joinedDesktop,until} from './central-desktop-fixture.mjs';

test('Start recovers after a joined community rejects a catalog roster read', async t=>{
  let interrupt=false, interrupted=false;
  const {scopeId,click,check}=await joinedDesktop(t,{observeRequest(method,url,request){
    if(interrupt && method==='GET' && url.includes('/members?')){
      interrupt=false;
      interrupted=true;
      // The real server rejects this read. Subsequent requests retain their normal credentials.
      delete request.headers.authorization;
    }
  }});
  await click('Stop bot');
  await until(async()=>(await check()).phase==='Stopped');
  interrupt=true;
  await click('Start bot');
  await until(async()=>{
    const state=await check();
    return interrupted && state.communities.some(c=>c.id===scopeId && c.online);
  });
});

test('Stop withdraws Morsbot account presence and Start restores it', {timeout:120000},async t=>{
  const {owner,scopeId,review,click,check}=await joinedDesktop(t);
  const input={scopeId:review.identityId,kind:'presence'};
  const present=page=>page.items.some(row=>row.identityId===review.identityId && row.presence==='online');
  const lease=async()=> (await owner.client.signals.list(input)).items.find(item=>item.identityId===review.identityId);
  const first=await lease();
  assert.equal(first?.presence,'online');
  const expires=Number(first.expiresAt)*1000;
  // The worker renews five seconds early to avoid an offline gap. Observe the
  // real lease rollover instead of requiring it to remain unchanged until expiry.
  await until(async()=>{
    const current=await lease();
    assert.equal(current?.presence,'online','The running bot must stay online through lease renewal');
    assert.ok(Date.now()<expires,'Presence must renew before the previous lease expires');
    return Number(current.expiresAt)>Number(first.expiresAt);
  },160);
  for(let cycle=0;cycle<2;cycle++){
    assert.equal(present(await owner.client.signals.list(input)),true,'The owner sees the running bot online');
    const online=AbortSignal.timeout(5000);
    const changes=owner.client.signals.watch(input,{signal:online});
    try{
      assert.ok(present((await changes.next()).value));
      const changed=changes.next();
      changed.catch(()=>{});
      const started=Date.now();
      await click('Stop bot');
      let page=await changed;
      while(!page.done && present(page.value))page=await changes.next();
      assert.ok(!page.done && !present(page.value));
      await until(async()=>(await check()).phase==='Stopped');
      t.diagnostic('Owner observed presence withdrawal in '+(Date.now()-started)+' ms including desktop stop.');
    }finally{await changes.return();}
    assert.equal(present(await owner.client.signals.list(input)),false);
    if(cycle===0){
      await click('Start bot');
      await until(async()=>(await check()).communities.some(c=>c.id===scopeId && c.online));
    }
  }
});
