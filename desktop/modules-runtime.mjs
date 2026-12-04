import {moduleEnabled, reloadControls} from '../.build/modules/global-controls.js';

// Each connected community owns a separate lifetime for each module's timers.
export class ModulesRuntime {
  constructor(modules, commands, run) {Object.assign(this,{modules,commands,run}); this.communities=new Map(); this.pending=Promise.resolve();}
  ready(client, options) {
    const entry={client,options,modules:new Map()};
    this.communities.set(client.communityId,entry);
    options.signal?.addEventListener('abort',()=>{
      for(const stop of entry.modules.values()) stop.abort();
      if(this.communities.get(client.communityId)===entry) this.communities.delete(client.communityId);
    },{once:true});
    return this.queue(()=>this.sync(entry,true));
  }
  queue(work) {const pending=this.pending.catch(()=>{}).then(work); this.pending=pending; return pending;}
  async sync(entry, publish) {
    if(entry.options.signal?.aborted) return;
    for(const [name,stop] of entry.modules) if(!moduleEnabled(name)) {stop.abort(); entry.modules.delete(name);}
    if(publish) await entry.options.updateCommands(this.commands());
    for(const [name,instance] of Object.entries(this.modules)) {
      if(!moduleEnabled(name) || entry.modules.has(name) || entry.options.signal?.aborted) continue;
      const stop=new AbortController(); entry.modules.set(name,stop);
      try {await this.run({module:name,communityId:entry.client.communityId},()=>instance.start(entry.client,{...entry.options,signal:stop.signal}));}
      catch(error) {stop.abort(); entry.modules.delete(name); throw error;}
    }
  }
  refresh() {return this.queue(async()=>{
    reloadControls();
    const results=await Promise.allSettled([...this.communities.values()].map(entry=>this.sync(entry,true)));
    const failed=results.filter(result=>result.status==='rejected');
    if(failed.length) throw new Error(`Could not apply module controls to ${failed.length} communities: ${failed[0].reason.message}`);
  });}
}
