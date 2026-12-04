import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdir, mkdtemp, writeFile, rm} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {channelClient, newOperationId} from '@pulchra/standard-library';
import {permissionMask, registerCommands, slashCommands, createCommandsHandler} from '@pulchra/standard-library/commands';
import {createInteractionsHandler} from '../../node_modules/@pulchra/standard-library/src/internal/interactions.mjs';
import {embedVisible} from '../../node_modules/@pulchra/standard-library/src/generated/embed-runtime.mjs';
import {CommunityBuilderModule} from '../../.build/modules/community-builder.js';
import {createFixture} from './fixture.mjs';
const nodes = tree => [tree, ...tree.children.flatMap(nodes)];
async function until(read, accept, label) {
  const deadline = Date.now() + 30000;
  for (;;) {
    const value = await read();
    if (accept(value)) return value;
    assert.ok(Date.now() < deadline, label);
    await delay(200);
  }
}

test('private community card receives signed live progress before its single final response', {timeout: 240000}, async t => {
  const {owner, bot, channelId} = await createFixture(t, {grantUserRole: false,
    botPermissions: permissionMask(['viewChannels', 'sendMessages', 'shareMedia', 'viewRoles', 'manageRoles'])});
  const base = path.resolve('test-results/community-progress');
  await mkdir(base, {recursive: true});
  const directory = await mkdtemp(path.join(base, 'run-'));
  t.after(async () => {
    assert.ok(path.resolve(directory).startsWith(base + path.sep));
    await rm(directory, {recursive: true, force: true});
  });
  const file = pathToFileURL(path.join(directory, 'setup.json'));
  await writeFile(file, JSON.stringify({roles: [{name: 'First'}, {name: 'Second'}]}));
  const module = new CommunityBuilderModule(file, new URL('./uploads/', file));
  const client = channelClient(bot.client, channelId), commands = slashCommands(module);
  const revision = await registerCommands(client, commands);
  await until(() => owner.client.command.request({kind: 'catalog', channel_id: channelId}),
    page => page.rows.some(row => row.id === revision), 'catalog replication');
  const invocation = newOperationId();
  await owner.client.command.request({kind: 'write', operation_id: invocation, channel_id: channelId,
    action: {kind: 'invoke', bot: client.authorId, catalog_revision: revision, name: 'community', arguments: {}, expires_at_ms: Date.now() + 45000}});
  const pending = await until(() => client.command.request({kind: 'pending', channel_id: channelId}),
    page => page.rows.some(row => row.id === invocation), 'command delivery');
  await createCommandsHandler(client, commands, revision)(pending);
  const read = () => owner.client.command.request({kind: 'status', invocation_id: invocation});
  const initial = await until(read, value => value.state === 'completed', 'private card');
  const control = nodes(initial.response_embed).find(node => node.id === 'sync-roles');
  assert.ok(control);
  const interaction = newOperationId();
  await owner.client.command.request({kind: 'write', operation_id: interaction, channel_id: channelId,
    action: {kind: 'interact', bot: client.authorId, action_id: control.action.id,
      source: {post_id: initial.response_id, revision: initial.response_embed.revision,
        button: nodes(initial.response_embed).filter(node => node.tag === 'button').indexOf(control)},
      arguments: control.arguments, expires_at_ms: Date.now() + 60000}});
  const page = await until(() => client.command.request({kind: 'pending_interactions', channel_id: channelId}),
    value => value.rows.some(row => row.id === interaction), 'interaction delivery');
  let release;
  const gate = new Promise(resolve => {release = resolve;});
  const admin = client.permission.admin;
  client.permission.admin = async body => {
    if (body.kind === 'create_role' && body.role.name === 'First') await delay(800);
    if (body.kind === 'create_role' && body.role.name === 'Second') await gate;
    return admin(body);
  };
  const warnings = [];
  const running = createInteractionsHandler(client, {'community.sync': context => module.sync(context)},
    {log: message => warnings.push(message)})({...page, rows: page.rows.filter(row => row.id === interaction)});
  try {
    const live = await until(read, value => value.response_embed?.viewer_state?.values?.roles_32
      && value.response_embed.viewer_state.values.roles_16 && value.response_embed.viewer_state.values.roles_2, 'signed 50% state');
    const tree = live.response_embed;
    const viewer = {member_id: owner.client.authorId, role_ids: [], permissions: '0'};
    const visibleNodes = node => embedVisible(node.visibility, viewer, tree.viewer_state)
      ? [node, ...node.children.flatMap(visibleNodes)] : [];
    assert.deepEqual(visibleNodes(tree).map(node => node.attributes?.['aria-label'])
      .filter(label => label?.endsWith(' live sync progress')), ['Roles live sync progress']);
    const widths = nodes(tree).filter(node => node.visibility?.condition?.key?.startsWith('roles_')
      && embedVisible(node.visibility, viewer, tree.viewer_state)).reduce((sum, node) => sum + Number(node.attributes?.class?.match(/\bb(\d+)\b/)?.[1] ?? 0), 0);
    assert.equal(widths, 50);
    assert.equal(tree.revision, initial.response_embed.revision, 'progress must not replace the card or consume the response');
    await writeFile(path.join(base, 'verified-live-card.json'), JSON.stringify(tree));
  } finally {release(); await running;}
  assert.deepEqual(warnings, []);
  const final = await until(read, value => value.response_embed?.revision !== initial.response_embed.revision, 'final card');
  assert.doesNotMatch(JSON.stringify(final.response_embed), /Stopped|Working|fully matched|items processed/);
  assert.match(JSON.stringify(final.response_embed), /100% synced/);
});
