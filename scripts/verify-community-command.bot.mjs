// Run with npm start -- -BotPath scripts/verify-community-command.bot.mjs.
// MORSBOT_COMMAND_CHANNEL selects the existing desktop channel to probe.
import bot from '../bot.mjs';
import {readFile, mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {randomBytes} from 'node:crypto';

const channel = process.env.MORSBOT_COMMAND_CHANNEL;
if (!/^[a-f0-9]{64}$/.test(channel ?? '')) throw Error('Set MORSBOT_COMMAND_CHANNEL to the desktop channel ID.');
const result = {passed:false, received:false, responded:false};
export default {...bot,
  commands:bot.commands.map(command => command.name !== 'community' ? command : {...command,
    async execute(context) {
      result.received = true;
      console.log('COMMUNITY_PROBE handler received invocation');
      await command.execute(context);
      result.responded = true;
      console.log('COMMUNITY_PROBE handler sent response');
    }}),
  async onReady(client, options) {
    await bot.onReady?.(client, options);
    setTimeout(() => {void probe(client);}, 1000);
  },
};

async function probe(client) {
  try {
    if (process.env.MORSBOT_PROBE_SYNC_WAIT) await delay(Number(process.env.MORSBOT_PROBE_SYNC_WAIT));
    const setup = JSON.parse(await readFile(new URL('../modules/community-builder/setup.json', import.meta.url), 'utf8'));
    const emojiNames = new Set();
    let after = '';
    do {
      const page = await client.asset.get({kind:'emojis', after});
      for (const row of page.rows) emojiNames.add(row.name);
      after = page.next ?? '';
    } while (after);
    result.emojis = {matched:setup.emojis.filter(row => emojiNames.has(row.name)).length,
      configured:setup.emojis.length, catalog:emojiNames.size};
    if (result.emojis.matched !== result.emojis.configured) throw Error('Configured emoji history did not survive restart');
    let cursor = null, channels = [], page;
    do {
      page = await client.event.replay('access', cursor);
      channels.push(...(page.snapshot?.channels ?? [])); cursor = page.cursor;
    } while (page.snapshot && !page.snapshot.complete);
    result.accessibleChannels = channels.length;
    result.communityPermissions = page.snapshot?.community_permissions;
    const directory = await client.channel.list();
    result.directoryChannels = directory.channels.length;
    result.inspection = await client.permission.admin({kind:'inspect_access', channel_id:channel, target:null});
    result.targetAccess = channels.find(item => item.id === channel) ?? null;
    console.log('COMMUNITY_PROBE access ' + JSON.stringify({count:channels.length, target:result.targetAccess}));
    if (!result.targetAccess) throw Error('The bot cannot access the channel where the desktop accepted the command');
    const {origin} = JSON.parse(await readFile(path.join(process.env.APPDATA, 'pulchra-desktop/runtime.json'), 'utf8'));
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw Error('Invalid desktop runtime origin');
    const request = async body => {
      const response = await fetch(origin + '/api/invoke', {method:'POST', signal:AbortSignal.timeout(10000),
        headers:{Origin:origin, 'X-Pulchra-UI':'1', 'Content-Type':'application/json'},
        body:JSON.stringify({command:'command.request', request:body})});
      if (!response.ok) throw Error(`Desktop bridge returned ${response.status}`);
      return (await response.json()).value;
    };
    const catalog = await request({kind:'catalog', channel_id:channel});
    const record = catalog.rows.find(row => row.actor === client.authorId && row.action.commands.some(command => command.name === 'community'));
    if (!record) throw Error('The current bot catalog is absent from the desktop');
    const id = randomBytes(32).toString('hex'), started = Date.now();
    await request({kind:'write', operation_id:id, channel_id:channel, action:{kind:'invoke',
      bot:client.authorId, catalog_revision:record.id, name:'community', arguments:{}, expires_at_ms:started + 30000}});
    console.log('COMMUNITY_PROBE desktop accepted invocation');
    while (Date.now() - started < 20000) {
      const status = await request({kind:'status', invocation_id:id});
      result.desktopState = status.state;
      if (status.state === 'completed') {
        result.passed = Boolean(status.response_embed) && result.received && result.responded;
        result.durationMs = Date.now() - started;
        break;
      }
      await delay(500);
    }
    const pending = await client.command.request({kind:'pending', channel_id:channel});
    result.visibleInBotPending = pending.rows.some(row => row.id === id);
  } catch (error) { result.error = error.message; }
  finally {
    await mkdir(new URL('../test-results/', import.meta.url), {recursive:true});
    await writeFile(new URL('../test-results/community-command-live.json', import.meta.url), JSON.stringify(result, null, 2));
    console.log('COMMUNITY_PROBE ' + JSON.stringify(result));
    if (!result.passed) process.exitCode = 1;
    process.emit('SIGINT');
  }
}
