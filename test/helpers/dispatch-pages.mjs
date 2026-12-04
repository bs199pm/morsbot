// Handler regression fixtures supply explicit pages independently of transport.
// The event-stream tests exercise the real HTTP subscription and reconnect path.
import {createCommandsHandler} from '@pulchra/standard-library/commands';
import {createInteractionsHandler} from '../../node_modules/@pulchra/standard-library/src/internal/interactions.mjs';

async function dispatch(client,handle,kind,signal) {
  let after='0';
  while(!signal?.aborted) {
    const page=await client.command.request({kind,channel_id:client.channelId,after});
    await handle(page); after=page.next;
  }
}
export const watchCommands=(client,commands,revision,options={}) => dispatch(client,createCommandsHandler(client,commands,revision,options),'pending',options.signal);
export const watchInteractions=(client,handlers,options={}) => dispatch(client,createInteractionsHandler(client,handlers,options),'pending_interactions',options.signal);
