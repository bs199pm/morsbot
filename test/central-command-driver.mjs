import assert from 'node:assert/strict';
import {newRequestId} from '@pulchra/standard-library';
import {untilRead} from './central-desktop-fixture.mjs';
import {openCard} from '../desktop/central-cards.mjs';

export function cardDriver(client,scopeId,review,catalog){
  async function call(invocation){
    const requestId=newRequestId();
    await client.bot.call({requestId,sourceScopeId:scopeId,botIdentity:review.identityId,entities:[],invocation});
    return requestId;
  }
  async function command(name,args={}){
    const request=await call({kind:'command',commandId:catalog.commands.find(c=>c.name===name).commandId,arguments:JSON.stringify(args)});
    return untilRead(async()=>{const s=await client.bot.status(request);return s.messages?.messages[0] && s;});
  }
  async function beginPress(cardScope,operationId,step,values={}){
    await client.message.sync(cardScope,{catchUp:true});
    const {message}=await client.message.get(cardScope,operationId);
    const buttons=openCard(message.text).buttons,index=buttons.findIndex(typeof step==='function'?step:b=>b.arguments.step===step || b.arguments.section===step);
    assert.notEqual(index,-1,step);
    await untilRead(async()=>(await client.bot.replyState({scopeId:cardScope,operationId})).controls?.some(c=>c.actionId===buttons[index].actionId));
    const request=await call({kind:'interaction',scopeId:cardScope,operationId,actionId:buttons[index].actionId,objectRevision:Number(message.objectRevision),
      values:{...JSON.parse(message.text).values,...values,card_button:index}});
    return async(attempts)=>{
      let status;
      try {await untilRead(async()=>{status=await client.bot.status(request);return status.updatedSource;},attempts);}
      catch(error){throw Error('Card interaction did not update its source: '+JSON.stringify({updatedSource:status?.updatedSource,historyPending:status?.historyPending,replyCount:status?.messages?.messages?.length}),{cause:error});}
      await client.message.sync(cardScope,{catchUp:true});
      return JSON.stringify(openCard((await client.message.get(cardScope,operationId)).message.text).tree);
    };
  }
  async function press(...args){const readUpdate=await beginPress(...args);return readUpdate();}
  return {command,press,beginPress};
}
