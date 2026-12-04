import {terminalLog, withLogContext, errorDetails} from '@pulchra/standard-library/logging';
import type {CommandContext} from './command-context.js';

export async function measureCommand(module: string, command: string, context: CommandContext, work: () => unknown) {
  const attribution = {module, command, invocationId:context.id, communityId:context.client.communityId, userId:context.userId ?? null};
  return withLogContext(attribution, async () => {
    const started = performance.now();
    terminalLog('Command started', {source:'morsbot.command', fields:{event:'command_started'}});
    let failure: unknown, failed = false;
    try {return await work();}
    catch(error) {failure = error; failed = true; throw error;}
    finally {
      terminalLog('Command completed', {source:'morsbot.command', level:failed ? 'error' : 'info', fields:{event:'command_completed',
        durationMs:Math.max(0, performance.now()-started), outcome:failed ? 'error' : 'success', ...(failed ? {error:errorDetails(failure)} : {})}});
    }
  });
}
