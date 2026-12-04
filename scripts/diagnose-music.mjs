// Run through scripts/start.ps1 -BotPath scripts/diagnose-music.mjs.
// Record durations only; never log message bodies, arguments, or credentials.
import bot from '../bot.mjs';
import {music} from '../.build/commands.js';
import {channelClient} from '@pulchra/standard-library';
import {readJson} from '@pulchra/standard-library/storage';
import {setTimeout as delay} from 'node:timers/promises';

const log = (stage, fields = {}) => console.error('[MUSIC TIMING]', JSON.stringify({at:new Date().toISOString(),stage,...fields}));
async function timed(stage, work) {
  const start = performance.now();
  log(stage + ':start');
  try {return await work();}
  finally {log(stage + ':end',{ms:Math.round(performance.now()-start)});}
}
const traced = new WeakMap();
const tracedCalls = new WeakMap();
function traceClient(client) {
  if (traced.has(client)) return traced.get(client);
  if (!tracedCalls.has(client.call)) tracedCalls.set(client.call,
    {...client.call,request:body=>timed('call:'+body.message.kind,()=>client.call.request(body))});
  const value = {...client,
    call:tracedCalls.get(client.call),
    community:{...client.community,updatePresence:body=>timed('presence',()=>client.community.updatePresence(body))},
  };
  traced.set(client,value);
  return value;
}
const hooks = Object.fromEntries(Object.entries(bot).filter(([name,value])=>name.startsWith('on') && typeof value==='function')
  .map(([name,hook])=>[name,(...args)=>timed(name,()=>hook.apply(bot,args))]));
export default {...bot,...hooks,
  async onReady(client,options) {
    const stream = client.event.stream;
    client.event.stream = async function* (subscriptions, signal) {
      const actions = subscriptions.some(sub => sub.topic === 'bot_actions');
      log('stream:open', {actions, subscriptions:subscriptions.length});
      let first = true;
      for await (const event of stream(subscriptions, signal)) {
        if (first || event.topic === 'bot_actions') log('stream:page', {
          actions, topic:event.topic, rows:event.page?.rows?.length, first,
        });
        first = false;
        yield event;
      }
    };
    const can = client.permission.can;
    client.permission.can = (...args) => timed('permission:can', () => can(...args));
    await hooks.onReady(traceClient(client),options);
    if (process.env.MUSIC_DIAGNOSTIC_JOIN !== '1') return;
    await delay(20000,undefined,{signal:options.signal});
    const settings=await readJson(new URL(`../.morsbot/modules/music/${client.communityId}/settings.json`,import.meta.url));
    if (!settings?.enabled || !settings.channelId) {log('music-disabled'); return;}
    const context={client:traceClient(channelClient(client,settings.channelId)),channelId:settings.channelId,
      replyPrivate:async value=>log('reply',{text:typeof value==='string'?value:'embed'})};
    try {await timed('configured-music-join',()=>music.join(context));}
    finally {
      await timed('configured-music-leave',()=>music.leave(context));
      process.emit('pulchra-bot:kill');
    }
  },commands:bot.commands.map(command=>({...command,
  execute:(context,...args)=>timed('command:'+command.name,()=>command.execute({...context,client:traceClient(context.client)},...args)),
}))};
