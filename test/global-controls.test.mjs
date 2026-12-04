import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';

test('global module controls gate the production catalog, startup, events and old controls',async()=>{
  const directory=await mkdtemp(path.join(tmpdir(),'morsbot-controls-'));
  try {
    await writeFile(path.join(directory,'global-controls.json'),JSON.stringify({disabledModules:['music','stats','levels','morsreply','daily-streak'],disabledCommands:['games','clean_streaks manage']}));
    const output=execFileSync(process.execPath,['--input-type=module','-e',`
      import bot, {modulesRuntime} from './bot.mjs';
      import {writeFileSync} from 'node:fs';
      import path from 'node:path';
      import {music,stats,levels,morsReply,dailyStreak,polls,trials,cleanStreak,leaderboard} from './.build/commands.js';
      const called=[];
      for(const [name,instance] of Object.entries({music,stats,levels,morsReply,dailyStreak})) {
        for(const method of ['start','onMessage','invalidateChannels']) if(typeof instance[method]==='function') instance[method]=()=>called.push(name+'.'+method);
      }
      await bot.onMessage({}, {communityId:'test'});
      let blocked=false;
      await bot.interactions['games.chess']({client:{communityId:'test'},replyPrivate:async()=>{blocked=true;}});
      const names=bot.commands.map(c=>c.name);
      const started=[], stopped=[], published=[];
      for(const [name,instance] of Object.entries({music,stats,levels,dailyStreak,polls,trials,cleanStreak,leaderboard})) instance.start=async(client,{signal})=>{started.push(name+client.communityId);signal.addEventListener('abort',()=>stopped.push(name+client.communityId));};
      const abort=new AbortController();
      for(const id of ['one','two']) await bot.onReady({communityId:id},{signal:abort.signal,updateCommands:async commands=>published.push(commands.map(c=>c.name))});
      if(started.some(name=>name.startsWith('music'))) throw new Error('Disabled music started');
      writeFileSync(path.join(process.env.MORSBOT_CONFIG_ROOT,'global-controls.json'),JSON.stringify({disabledModules:[],disabledCommands:[]}));
      await modulesRuntime.refresh();
      if(!started.includes('musicone') || !started.includes('musictwo')) throw new Error('Music did not start live in both communities');
      writeFileSync(path.join(process.env.MORSBOT_CONFIG_ROOT,'global-controls.json'),JSON.stringify({disabledModules:['music'],disabledCommands:['games']}));
      await modulesRuntime.refresh();
      if(!stopped.includes('musicone') || !stopped.includes('musictwo')) throw new Error('Music did not stop live in both communities');
      if(published.slice(-2).some(names=>names.includes('music') || names.includes('games'))) throw new Error('Live catalog did not update for both communities');
      abort.abort();
      console.log(JSON.stringify({names,called,blocked}));
    `],{cwd:process.cwd(),env:{...process.env,MORSBOT_CONFIG_ROOT:directory},encoding:'utf8',windowsHide:true});
    const result=JSON.parse(output.trim().split('\n').at(-1));
    assert.ok(!result.names.some(name=>name==='music'||name.startsWith('music ')), 'Disabled module remains registered');
    assert.ok(!result.names.includes('games'));
    assert.ok(!result.names.includes('clean_streaks manage'));
    assert.ok(result.names.includes('clean_streaks'));
    assert.deepEqual(result.called,[]);
    assert.equal(result.blocked,true);
  } finally {await rm(directory,{recursive:true,force:true});}
});
