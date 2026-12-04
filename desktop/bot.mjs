import bot, {modulesRuntime} from '../bot.mjs';
import {observeClient} from './telemetry.mjs';
import {startupProfile} from './profile.mjs';
import {fileURLToPath} from 'node:url';

const profile = await startupProfile(process.env.MORSBOT_CONFIG_ROOT ?? fileURLToPath(new URL('../modules/', import.meta.url)));
let updateProfile;

process.on('message', message => {
  if(message?.type === 'apply-profile') {
    void (async () => {
      if(!updateProfile) throw new Error('Wait for the bot to connect before applying the profile.');
      await updateProfile(await startupProfile(process.env.MORSBOT_CONFIG_ROOT));
    })().then(()=>process.send?.({type:'profile-applied',requestId:message.requestId}),
      error=>process.send?.({type:'profile-applied',requestId:message.requestId,error:error.message}));
    return;
  }
  if(message?.type !== 'apply-modules') return;
  void modulesRuntime.refresh().then(()=>process.send?.({type:'modules-applied',requestId:message.requestId}),error=>process.send?.({type:'modules-applied',requestId:message.requestId,error:error.message}));
});

export default {...bot,
  profile,
  get commands() {return bot.commands;},
  // Desktop accepts invites via the private launch pipe, never ambient .env state.
  auth: {},
  async onReady(client, options) {
    updateProfile = options.updateProfile;
    observeClient(client, {signal:options.signal, report:sample => process.send?.({type:'metrics', ...sample})});
    await bot.onReady?.(client, options);
    const name = await client.community.getName().catch(() => '');
    process.send?.({type:'community', id:client.communityId, name});
    let timer, revision;
    const refresh = async () => {
      try {
        const reference = await client.asset.get({kind:'describe', asset:{kind:'community_icon'}});
        if((reference?.revision ?? null) !== revision) {
          const icon = reference ? await client.asset.get({kind:'read', asset:{kind:'community_icon'}}) : null;
          const avatar = icon ? `data:${icon.media_type};base64,${icon.content_base64}` : null;
          if(!options.signal?.aborted) process.send?.({type:'community-avatar', id:client.communityId, avatar});
          revision = icon?.revision ?? null;
        }
      } catch { /* Retain the cached picture and retry after profile synchronization. */ }
      finally {if(!options.signal?.aborted) {timer = setTimeout(refresh, 5000); timer.unref();}}
    };
    options.signal?.addEventListener('abort', () => clearTimeout(timer), {once:true});
    void refresh();
  },
};
