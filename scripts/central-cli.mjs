import {fork} from 'node:child_process';
import {once} from 'node:events';
import path from 'node:path';
import {createInterface} from 'node:readline/promises';
import {fileURLToPath} from 'node:url';
import {botLaunchSettings} from '../desktop/central-launch.mjs';
import {startBotHost} from '../desktop/central-account.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const settings=await botLaunchSettings({directory:process.env.MORSBOT_DATA_ROOT ?? path.join(root,'.morsbot'),
  binary:process.env.PULCHRA_V2_BINARY ?? path.join(root,'bin','pulchra-host-v2.exe'),config:process.env.MORSBOT_HOST_CONFIG,scopeIds:[]});
if (process.argv.includes('--check')) {
  const host=await startBotHost(settings);
  try { await host.client.server.verify(); console.log('Configured central server verified.'); }
  finally { await host.stop(); }
} else {
  let invite='';
  if (process.argv.includes('--join')) {
    const terminal=createInterface({input:process.stdin,output:process.stdout});
    try { invite=await terminal.question('Community invite: '); } finally { terminal.close(); }
  }
  let code;
  do {
    const worker=fork(new URL('../desktop/central-worker.mjs',import.meta.url),[],{cwd:root,stdio:['pipe','inherit','inherit','ipc'],windowsHide:true,
      env:{...process.env,MORSBOT_CONFIG_ROOT:process.env.MORSBOT_CONFIG_ROOT ?? path.join(root,'modules')}});
    const stop=()=>{if(worker.connected)worker.send({type:'stop'});};
    process.once('SIGINT',stop);
    process.once('SIGTERM',stop);
    try {
      const exited=once(worker,'exit');
      worker.stdin.end(JSON.stringify({...settings,invite}));
      worker.on('message',message=>{
        if(message?.type==='host-pending' && message.communities.length)console.log('Awaiting community approval.');
        if(message?.type==='community')console.log('Connected to community '+message.id);
      });
      [code]=await exited;
    } finally { process.off('SIGINT',stop);process.off('SIGTERM',stop); }
    invite='';
  } while(code===75);
  process.exitCode=code ?? 1;
}
