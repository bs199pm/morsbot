import type {EmbedScript} from '@pulchra/standard-library/embeds';

// Reuse a bounded set of result buttons to stay within the script patch limit.
export const userResultLimit = 24;
function picker(names: string[], limit: number, event: {type: string; id: string | null; values: Record<string, unknown>}) {
  const values = event.values;
  const query = String(values.query || '').trim().replace(/^@/, '').toLowerCase();
  const matches = names.map((name, index) => ({name, index})).filter(row => row.name.toLowerCase().includes(query));
  let choice = String(values.choice ?? '-1'), open = values.picker_open === 'true';
  if (event.type === 'click' && event.id === 'user-trigger') open = !open;
  if (event.type === 'click' && event.id?.startsWith('choose-')) {
    const row = matches[Number(event.id.slice(7))];
    if (row) {choice = String(row.index); open = false;}
  }
  const selected = choice === '' ? -1 : Number(choice);
  const patches: {id: string; text?: string; value?: string; styles?: Record<string, string>}[] = [
    {id: 'user-choice', value: choice},
    {id: 'picker-open', value: String(open)},
    {id: 'user-popup', styles: {display: open ? 'flex' : 'none'}},
    {id: 'user-results', text: !names.length ? 'No users available.' : !matches.length ? 'No matching users.' : matches.length > limit ? 'Type to narrow the list.' : ''},
  ];
  if (selected >= 0 && names[selected] !== undefined) patches.push({id: 'user-trigger', text: `@${names[selected]}`});
  for (let index = 0; index < limit; index++) {
    const row = matches[index];
    patches.push({id: `choose-${index}`, text: row ? `${row.index === selected ? '✓ ' : ''}@${row.name}` : 'User',
      styles: {display: row ? 'block' : 'none'}});
  }
  return {patches};
}

export function userPickerScript(names: string[]): EmbedScript {
  // Names have control characters removed before rendering. One string avoids
  // paying HTML-escaped JSON quotes for every user in the signed reply.
  const data = names.length ? `${JSON.stringify(names.join('\n'))}.split("\\n")` : '[]';
  return {version: 1,
    source: `event => (${picker.toString()})(${data}, ${userResultLimit}, event)`,
    events: {'user-trigger': ['click'], 'user-query': ['input'],
      ...Object.fromEntries(Array.from({length: userResultLimit}, (_, index) => [`choose-${index}`, ['click'] as ['click']]))},
  };
}
