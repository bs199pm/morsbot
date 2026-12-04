import assert from 'node:assert/strict';
import test from 'node:test';
import {commands} from '../.build/commands.js';
import {registerCommands} from '@pulchra/standard-library/commands';

test('all member-targeting slash arguments register native user pickers', async () => {
  let catalog;
  await registerCommands({command: {
request: async request => {
    if (request.kind === 'own_catalog') return {record: null};
    catalog = request.action.commands;
    return {id: request.operation_id};
  }
}}, commands);
  for (const [name, argument, required] of [
    ['levels view', 'user', false], ['levels set', 'user', true], ['levels give', 'user', true],
    ['daily_streak set', 'user', true], ['daily_streak pause', 'user', true], ['daily_streak unpause', 'user', true],
    ['trial complain', 'accused', true],
  ]) {
    const option = catalog.find(command => command.name === name)?.options.find(option => option.name === argument);
    assert.ok(option, `Missing /${name} ${argument}`);
    assert.equal(option.kind, 'user', `/${name} ${argument} must use the native member picker`);
    assert.equal(option.required, required);
    assert.equal(Object.hasOwn(option, 'choices'), false, 'Member choices come from the community directory');
  }
});
