// Test adapter for authored scripts. Desktop execution uses QuickJS/Wasm.
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {validateBotEmbed, validBotEmbedValue} from '../../node_modules/@pulchra/standard-library/src/generated/embed-runtime.mjs';

export const embedNodes = node => [node, ...node.children.flatMap(embedNodes)];
export function runLocalEmbedScript(tree, event) {
  const result = JSON.parse(runInNewContext(`JSON.stringify((${tree.script.source})(event))`, {event}, {timeout:1000}));
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 8192);
  assert.ok(result.patches.length <= 32);
  const next = structuredClone(tree), nodes = new Map(embedNodes(next).map(node => [node.id, node])), seen = new Set();
  for (const patch of result.patches) {
    assert.ok(!seen.has(patch.id)); seen.add(patch.id);
    const node = nodes.get(patch.id); assert.ok(node, `Unknown target ${patch.id}`);
    assert.ok(Object.keys(patch).every(key => ['id','text','styles','value'].includes(key)));
    if (patch.text !== undefined) {
      assert.equal(typeof patch.text, 'string');
      assert.ok(!node.field && node.children.every(child => child.tag === 'text'));
      node.children = [{tag:'text', text:patch.text, styles:{}, command:null, arguments:{}, children:[]}];
    }
    if (patch.styles) node.styles = {...node.styles, ...patch.styles};
    if (patch.value !== undefined) {
      assert.ok(validBotEmbedValue(node.tag, node.field, patch.value));
      node.field.value = patch.value;
      node.value_revision = node.value_revision === 'script-value-0' ? 'script-value-1' : 'script-value-0';
    }
  }
  return {tree:validateBotEmbed(next), submit:result.submit === true};
}
