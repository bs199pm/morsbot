import {setTimeout as delay} from 'node:timers/promises';
import {pendingCommands} from './central-commands.mjs';

// Keep completed invocations across reconnects: an initial scan can overlap
// buffered hints, and retrying a reader must not execute completed work twice.
export async function readCommandStream(client,scope,{signal,dispatch,consumed,onRetry}) {
  const processed=new Set();
  let failures=0;
  while(!signal.aborted){
    try {
      for await(const ids of client.bot.invocationChanges(scope,{signal})){
        try {
          for await(const call of pendingCommands(client,scope,{signal,ids})){
            if(processed.has(call.scopeId))continue;
            try {await dispatch(call);}
            finally {if(call.consumedPrekey && !signal.aborted)consumed(call);}
            processed.add(call.scopeId);
            if(processed.size>256)processed.delete(processed.values().next().value);
          }
          failures=0;
        }catch(error){if(error.status!==403)throw error;}
      }
      if(!signal.aborted)throw Object.assign(Error('Command stream ended'),{code:'unavailable'});
    }catch(error){
      if(signal.aborted)return;
      if(!['unavailable','transport','timeout'].includes(error.code)
        && error.status!==429 && !(error.status>=500 && error.status<=599))throw error;
      const retryMs=Math.min(1000*2**Math.min(failures++,4),10000);
      onRetry(error,retryMs);
      try {await delay(retryMs,undefined,{signal});}catch(error){if(!signal.aborted)throw error;}
    }
  }
}
