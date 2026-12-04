import type {EmbedScript} from '@pulchra/standard-library/embeds';

// Reuse a bounded set of result buttons to stay within the script patch limit.
export const roleResultLimit = 24;
function picker(names: string[], limit: number, event: {type: string; id: string | null; values: Record<string, unknown>}) {
  const values = event.values;
  const query = String(values.query || '').trim().replace(/^@/, '').toLowerCase();
  const matches = names.map((name, index) => ({name, index})).filter(row => row.name.toLowerCase().includes(query));
  let choice = String(values.choice ?? '-1'), open = values.picker_open === 'true';
  if (event.type === 'click' && event.id === 'role-trigger') open = !open;
  if (event.type === 'click' && event.id?.startsWith('choose-')) {
    const row = matches[Number(event.id.slice(7))];
    if (row) {choice = String(row.index); open = false;}
  }
  const selected = choice === '' ? -1 : Number(choice);
  const patches: {id: string; text?: string; value?: string; styles?: Record<string, string>}[] = [
    {id: 'role-choice', value: choice},
    {id: 'picker-open', value: String(open)},
    {id: 'role-popup', styles: {display: open ? 'flex' : 'none'}},
    {id: 'role-results', text: !names.length ? 'No roles available.' : !matches.length ? 'No matching roles.' : matches.length > limit ? 'Type to narrow the list.' : ''},
  ];
  if (selected >= 0 && names[selected] !== undefined) patches.push({id: 'role-trigger', text: `@${names[selected]}`});
  for (let index = 0; index < limit; index++) {
    const row = matches[index];
    patches.push({id: `choose-${index}`, text: row ? `${row.index === selected ? '✓ ' : ''}@${row.name}` : 'Role',
      styles: {display: row ? 'block' : 'none'}});
  }
  return {patches};
}

export function rolePickerScript(names: string[]): EmbedScript {
  // Names have control characters removed before rendering. One string avoids
  // paying HTML-escaped JSON quotes for every role in the signed reply.
  const data = names.length ? `${JSON.stringify(names.join('\n'))}.split("\\n")` : '[]';
  return {version: 1,
    source: `event => (${picker.toString()})(${data}, ${roleResultLimit}, event)`,
    events: {'role-trigger': ['click'], 'role-query': ['input'],
      ...Object.fromEntries(Array.from({length: roleResultLimit}, (_, index) => [`choose-${index}`, ['click'] as ['click']]))},
  };
}
