import {setTimeout as delay} from 'node:timers/promises';
import {pendingCommands} from './central-commands.mjs';

const executionSlots=4,queueLimit=64;

// Keep completed invocations across reconnects: an initial scan can overlap
// buffered hints, and retrying a reader must not execute completed work twice.
export async function readCommandStream(client,scope,{signal,dispatch,consumed,onRetry,onQueue=()=>{},commandNames}) {
  const processed=new Set();
  const pending=new Set(),running=new Set(),cards=new Set(),waiting=[];
  onQueue({depth:0,reset:true});
  let failures=0;
  while(!signal.aborted){
    const stopReading=new AbortController();
    const intake=AbortSignal.any([signal,stopReading.signal]);
    function pump(){
      while(!signal.aborted && running.size<executionSlots){
        const index=waiting.findIndex(item=>!cards.has(item.card));
        if(index<0)return;
        const [{call,receivedAt,card}]=waiting.splice(index,1);
        if(card)cards.add(card);
        onQueue({depth:waiting.length,removed:call.scopeId,waitMs:performance.now()-receivedAt});
        const task=Promise.resolve().then(()=>dispatch(call,receivedAt)).then(()=>{
          processed.add(call.scopeId);
          if(processed.size>256)processed.delete(processed.values().next().value);
        }).catch(error=>{
          if(error.status!==403)stopReading.abort(error);
        }).finally(()=>{
          running.delete(task);
          pending.delete(call.scopeId);
          if(card)cards.delete(card);
          if(call.consumedPrekey && !signal.aborted)consumed(call);
          pump();
        });
        running.add(task);
      }
    }
    try {
      for await(const ids of client.bot.invocationChanges(scope,{signal:intake})){
        try {
          for await(const call of pendingCommands(client,scope,{signal:intake,ids,concurrency:executionSlots,
            skip:id=>processed.has(id)||pending.has(id)})){
            if(intake.aborted)break;
            if(processed.has(call.scopeId)||pending.has(call.scopeId))continue;
            pending.add(call.scopeId);
            const receivedAt=performance.now();
            const card=call.source && call.source.scopeId+'/'+call.source.operationId;
            waiting.push({call,receivedAt,card});
            if(running.size>=executionSlots || cards.has(card)){
              // The host supplies no request/expiry timestamps. Don't invent
              // them or forward private command arguments to the dashboard.
              onQueue({depth:waiting.length,queued:[{id:call.scopeId,
                command:commandNames?.get(call.commandId)??'interaction',requestedAt:null,expiresAt:null}]});
            }
            pump();
            // Backpressure limits retained calls without dropping stream hints.
            while(waiting.length>=queueLimit && !intake.aborted)await Promise.race(running);
          }
          failures=0;
        }catch(error){if(error.status!==403)throw error;}
      }
      if(!signal.aborted)throw Object.assign(Error('Command stream ended'),{code:'unavailable'});
    }catch(error){
      while(running.size)await Promise.all(running);
      if(signal.aborted)return;
      if(stopReading.signal.aborted)error=stopReading.signal.reason;
      if(!['unavailable','transport','timeout'].includes(error.code)
        && error.status!==429 && !(error.status>=500 && error.status<=599))throw error;
      const retryMs=Math.min(1000*2**Math.min(failures++,4),10000);
      onRetry(error,retryMs);
      try {await delay(retryMs,undefined,{signal});}catch(error){if(!signal.aborted)throw error;}
    }finally{
      if(signal.aborted){
        await Promise.all(running);
        onQueue({depth:0,reset:true});
      }
    }
  }
}
