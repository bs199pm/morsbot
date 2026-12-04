import {Actions, RequiresPermissions, SlashCommand} from '@pulchra/standard-library/commands';
import {controlProcess} from '@pulchra/standard-library/process';

type PrivateReply = {replyPrivate: (text:string) => Promise<unknown>};

export class ProcessCommands {
  @SlashCommand('morsbot kill', 'Stop Morsbot and its native host')
  @RequiresPermissions('administrator')
  @Actions('replyPrivate')
  async kill(context: PrivateReply) {
    await controlProcess('kill', context.replyPrivate, {displayName:'Morsbot'});
  }

  @SlashCommand('morsbot restart', 'Stop, rebuild and restart Morsbot')
  @RequiresPermissions('administrator')
  @Actions('replyPrivate')
  async restart(context: PrivateReply) {
    await controlProcess('restart', context.replyPrivate, {displayName:'Morsbot'});
  }
}
