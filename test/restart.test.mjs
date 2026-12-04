import assert from 'node:assert/strict';
import test from 'node:test';
import morsbot from '../bot.mjs';
import {commandDefinitions, createCommandsHandler} from '@pulchra/standard-library/commands';

const id = n => n.toString(16).padStart(64, '0');
test('/morsbot restart is administrator-only and acknowledges privately before requesting shutdown', async t => {
  const definition = commandDefinitions(morsbot.commands).find(command => command.name === 'morsbot restart');
  assert.ok(definition, '/morsbot restart must be registered');
  assert.equal(definition.required_permissions, '549755813888');
  const events = [];
  const restart = () => events.push('restart');
  process.once('pulchra-bot:restart', restart);
  t.after(() => process.removeListener('pulchra-bot:restart', restart));
  const client = {authorId:id(1),
    channelId:id(2),
    permission: {
      can:async()=>true
    },
    command: {
      request:async body => {
        assert.equal(body.action.ephemeral,true);
        assert.match(body.action.body,/Restarting Morsbot/);
        assert.deepEqual(events,[]);
        events.push('reply');
        return {id:body.operation_id};
      }
    }};
  const handle = createCommandsHandler(client,morsbot.commands,id(3));
  const page = {next:'1',rows:[{id:id(4),actor:id(5),channel:id(2),action:{kind:'invoke',name:'morsbot restart',bot:id(1),catalog_revision:id(3),expires_at_ms:Date.now()+60000,arguments:{}}}]};
  await handle(page);
  await handle(page);
  assert.deepEqual(events,['reply','restart']);
});

test('/morsbot kill is administrator-only and stops only after its private reply', async t => {
  const definition = commandDefinitions(morsbot.commands).find(command => command.name === 'morsbot kill');
  assert.equal(definition?.required_permissions, '549755813888');
  assert.ok(!morsbot.commands.some(command => command.name === 'restart'));
  const events = [];
  const stop = () => events.push('kill');
  process.once('pulchra-bot:kill',stop);
  t.after(() => process.removeListener('pulchra-bot:kill',stop));
  await morsbot.commands.find(command => command.name === 'morsbot kill').execute({replyPrivate:async text => {
    assert.match(text,/Stopping Morsbot/); events.push('reply');
  }});
  assert.deepEqual(events,['reply','kill']);
});

test('/morsbot restart does not stop the bot if the response fails or the launcher cannot restart it', async t => {
  const command = morsbot.commands.find(command => command.name === 'morsbot restart');
  assert.ok(command);
  let restarted = false;
  const restart = () => {restarted = true;};
  process.once('pulchra-bot:restart', restart);
  t.after(() => process.removeListener('pulchra-bot:restart', restart));
  await assert.rejects(command.execute({replyPrivate:async()=>{throw new Error('response denied');}}), /response denied/);
  assert.equal(restarted,false);
  process.removeListener('pulchra-bot:restart',restart);
  let reply;
  await command.execute({replyPrivate:async text=>{reply=text;}});
  assert.match(reply,/npm start/);
  assert.equal(restarted,false);
});
