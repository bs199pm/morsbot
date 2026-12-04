// Test adapter for bot-produced markup; production parsing remains in the native host.
import {HtmlParser} from '@angular/compiler';
import {createHash} from 'node:crypto';
import {validateBotEmbed} from '../../node_modules/@pulchra/standard-library/src/generated/embed-runtime.mjs';

export function embedTree(html) {
  // Generated markup contains literal text such as {user}, not Angular expressions.
  const parsed = new HtmlParser().parse(html.replace(/<select\b([^>]*?)\/>/g, '<select$1></select>'), 'test.embed.html', {tokenizeExpansionForms:false, tokenizeBlocks:false});
  if (parsed.errors?.length) throw new Error(parsed.errors.join('\n'));
  const node = n => {
    if (n.constructor.name === 'Text') return {tag: 'text', text: n.value, styles: {}, command: null, arguments: {}, children: []};
    const attrs = Object.fromEntries(n.attrs.map(a => [a.name, a.value]));
    const result = {tag: n.name.startsWith(':svg:') ? n.name.slice(5) : n.name, text: '', command: attrs['data-command'] ?? null, arguments: JSON.parse(attrs['data-args'] ?? '{}'),
      styles: Object.fromEntries((attrs.style ?? '').split(';').filter(Boolean).map(s => {const i = s.indexOf(':'); return [s.slice(0, i), s.slice(i + 1)];})), children: n.children.map(node)};
    for (const [attribute, key] of Object.entries({'data-field':'field','data-action':'action','data-events':'events','data-presentation':'presentation','data-image':'image','data-script':'script','data-visible-when':'visibility'})) {
      if (attrs[attribute]) result[key] = JSON.parse(attrs[attribute]);
    }
    if (attrs['data-id']) result.id = attrs['data-id'];
    // Custom data attributes drive scoped presentation states in production.
    // Only protocol metadata is consumed rather than passed to the renderer.
    const metadata = new Set(['style','data-command','data-args','data-field','data-action','data-events','data-presentation','data-id','data-value-revision','data-image','data-motion','data-script','data-visible-when']);
    const attributes = Object.fromEntries(Object.entries(attrs).filter(([key]) => !metadata.has(key)));
    if (Object.keys(attributes).length) result.attributes = attributes;
    return result;
  };
  const root = node(parsed.rootNodes[0]);
  return validateBotEmbed({...root, revision: createHash('sha256').update(html).digest('hex')});
}

export function updateTree(tree, response) {
  if (typeof response === 'string') return embedTree(response);
  const result = structuredClone(tree);
  const revision = createHash('sha256').update(JSON.stringify([tree.revision, response])).digest('hex');
  const find = (node, id) => node.id === id ? node : node.children.map(child => find(child, id)).find(Boolean);
  for (const patch of response) {
    const target = find(result, patch.target);
    if (!target) throw new Error(`Missing patch target ${patch.target}`);
    if (patch.field) {
      target.field = {...target.field, ...patch.field};
      if (Object.hasOwn(patch.field, 'value')) target.value_revision = revision;
    }
    if (patch.attributes) {
      target.attributes ??= {};
      for (const [key, value] of Object.entries(patch.attributes)) {
        if (value === null) delete target.attributes[key]; else target.attributes[key] = value;
        if (key === 'open') target.value_revision = revision;
      }
    }
    if (patch.text !== undefined) target.children = [{tag:'text', text:patch.text, styles:{}, command:null, arguments:{}, children:[]}];
    if (patch.content !== undefined) target.children = embedTree(`<div>${patch.content}</div>`).children;
  }
  result.revision = createHash('sha256').update(JSON.stringify(result)).digest('hex');
  return validateBotEmbed(result);
}
